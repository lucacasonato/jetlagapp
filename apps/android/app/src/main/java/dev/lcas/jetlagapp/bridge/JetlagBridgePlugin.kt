package dev.lcas.jetlagapp.bridge

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import dev.lcas.jetlagapp.bridge.courier.Courier
import dev.lcas.jetlagapp.bridge.courier.CourierStatuses
import dev.lcas.jetlagapp.bridge.courier.CourierStore
import dev.lcas.jetlagapp.bridge.media.AudioCapture
import dev.lcas.jetlagapp.bridge.media.CaptureActivity
import dev.lcas.jetlagapp.bridge.media.MediaException
import dev.lcas.jetlagapp.bridge.media.MediaLibrary
import dev.lcas.jetlagapp.bridge.media.MediaStripper
import dev.lcas.jetlagapp.bridge.media.MediaUploads
import dev.lcas.jetlagapp.bridge.media.UploadStore
import dev.lcas.jetlagapp.bridge.media.isoDuration
import dev.lcas.jetlagapp.bridge.media.parseIsoSeconds
import dev.lcas.jetlagapp.bridge.media.sha256
import dev.lcas.jetlagapp.bridge.packs.PackDownloads
import dev.lcas.jetlagapp.bridge.packs.PackStore
import dev.lcas.jetlagapp.bridge.packs.PackWebViewClient
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** JSON as the web layer's schemas expect it: optional keys left out, required nulls written. */
val bridgeJson = Json {
    encodeDefaults = false
    explicitNulls = true
}

/**
 * The bridge's entry point for the web layer (05 §1.7). `hello` tells the
 * bundle which bridge version and capabilities this binary has. Later tasks
 * add one plugin per capability next to this one.
 */
// The name matches `NATIVE_PLUGIN_NAME` in `@jetlag/bridge`.
@CapacitorPlugin(
    name = "JetlagBridge",
    permissions = [
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera"),
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
    ],
)
class JetlagBridgePlugin : Plugin() {
    private val input = Json { ignoreUnknownKeys = true }
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var library: MediaLibrary
    private lateinit var uploads: MediaUploads
    private lateinit var packs: PackDownloads
    private lateinit var courier: Courier
    private var audio: AudioCapture? = null

    override fun load() {
        library = MediaLibrary(context)
        uploads = MediaUploads(context)
        UploadStore.onChange = { status ->
            notifyListeners("mediaUploadChanged", JSObject(bridgeJson.encodeToString(status)))
        }
        packs = PackDownloads(context)
        packs.resumeAll()
        courier = Courier(context)
        CourierStore.onDelivered = { id, receivedAt ->
            notifyListeners("courierDelivered", JSObject().put("id", id).put("receivedAt", receivedAt))
        }
        CourierStore.onFailed = { id, problemCode ->
            notifyListeners("courierFailed", JSObject().put("id", id).put("problemCode", problemCode))
        }
    }

    @PluginMethod
    fun hello(call: PluginCall) {
        try {
            call.resolve(JSObject(bridgeJson.encodeToString(BridgeHello.current(context))))
        } catch (e: Exception) {
            call.reject("hello failed", e)
        }
    }

    // --- Capture -----------------------------------------------------------

    @PluginMethod
    fun capturePhoto(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            return requestPermissionForAlias("camera", call, "photoPermission")
        }
        launchCamera(call, CaptureActivity.MODE_PHOTO, "photoResult")
    }

    @PermissionCallback
    private fun photoPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchCamera(call, CaptureActivity.MODE_PHOTO, "photoResult")
        } else {
            call.reject(MediaException.permissionDenied("camera"))
        }
    }

    @PluginMethod
    fun captureVideo(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED ||
            getPermissionState("microphone") != PermissionState.GRANTED
        ) {
            return requestPermissionForAliases(arrayOf("camera", "microphone"), call, "videoPermission")
        }
        launchCamera(call, CaptureActivity.MODE_VIDEO, "videoResult")
    }

    @PermissionCallback
    private fun videoPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED &&
            getPermissionState("microphone") == PermissionState.GRANTED
        ) {
            launchCamera(call, CaptureActivity.MODE_VIDEO, "videoResult")
        } else {
            call.reject(MediaException.permissionDenied("camera and microphone"))
        }
    }

    private fun launchCamera(call: PluginCall, mode: String, callback: String) {
        try {
            val intent = Intent(context, CaptureActivity::class.java).putExtra(CaptureActivity.EXTRA_MODE, mode)
            if (mode == CaptureActivity.MODE_VIDEO) {
                val options = input.decodeFromString<CaptureVideoOptions>(call.data.toString())
                val seconds = parseIsoSeconds(options.maxDuration) ?: throw MediaException.failed("bad duration")
                intent.putExtra(CaptureActivity.EXTRA_MAX_SECONDS, seconds)
                    .putExtra(CaptureActivity.EXTRA_MAX_EDGE, options.maxEdge.toInt())
            } else {
                input.decodeFromString<CapturePhotoOptions>(call.data.toString())
            }
            startActivityForResult(call, intent, callback)
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @ActivityCallback
    private fun photoResult(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val raw = rawFile(result) ?: return call.reject(cameraError(result))
        worker.execute {
            try {
                val options = input.decodeFromString<CapturePhotoOptions>(call.data.toString())
                val id = MediaLibrary.newFileId()
                try {
                    val dir = library.makeDirectory(id)
                    val main = File(dir, "main.jpg")
                    val size = MediaStripper.writeStrippedJpeg(raw, options.maxEdge.toInt(), options.quality, main)
                    val thumb = library.thumbFile(id)
                    MediaStripper.writeThumbnail(main, thumb)
                    val file = MediaFile(
                        id = id,
                        kind = MediaKind.Image,
                        mime = "image/jpeg",
                        bytes = main.length(),
                        sha256 = main.sha256(),
                        thumbSha256 = thumb.sha256(),
                        width = size.width.toLong(),
                        height = size.height.toLong(),
                    )
                    call.resolve(JSObject(bridgeJson.encodeToString(file)))
                } catch (e: Exception) {
                    library.remove(id)
                    throw e
                }
            } catch (e: Exception) {
                call.reject(e)
            } finally {
                // The raw camera file has metadata: it never outlives the strip.
                raw.delete()
            }
        }
    }

    @ActivityCallback
    private fun videoResult(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val raw = rawFile(result) ?: return call.reject(cameraError(result))
        worker.execute {
            try {
                val id = MediaLibrary.newFileId()
                try {
                    val dir = library.makeDirectory(id)
                    val main = File(dir, "main.mp4")
                    val info = MediaStripper.writeStrippedVideo(raw, main)
                    val thumb = library.thumbFile(id)
                    MediaStripper.writeVideoPoster(main, thumb)
                    val file = MediaFile(
                        id = id,
                        kind = MediaKind.Video,
                        mime = "video/mp4",
                        bytes = main.length(),
                        sha256 = main.sha256(),
                        thumbSha256 = thumb.sha256(),
                        width = info.width.toLong(),
                        height = info.height.toLong(),
                        duration = isoDuration(info.seconds),
                    )
                    call.resolve(JSObject(bridgeJson.encodeToString(file)))
                } catch (e: Exception) {
                    library.remove(id)
                    throw e
                }
            } catch (e: Exception) {
                call.reject(e)
            } finally {
                raw.delete()
            }
        }
    }

    private fun rawFile(result: ActivityResult): File? =
        result.data?.getStringExtra(CaptureActivity.EXTRA_OUTPUT)?.let { File(it) }?.takeIf { it.exists() }

    private fun cameraError(result: ActivityResult): MediaException {
        val error = result.data?.getStringExtra(CaptureActivity.EXTRA_ERROR)
        return if (error == null || error == "cancelled") MediaException.cancelled() else MediaException.failed(error)
    }

    // --- Voice -------------------------------------------------------------

    @PluginMethod
    fun recordAudio(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            return requestPermissionForAlias("microphone", call, "audioPermission")
        }
        startAudio(call)
    }

    @PermissionCallback
    private fun audioPermission(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startAudio(call)
        } else {
            call.reject(MediaException.permissionDenied("microphone"))
        }
    }

    private fun startAudio(call: PluginCall) {
        try {
            if (audio != null) throw MediaException.busy("already recording")
            val options = input.decodeFromString<RecordAudioOptions>(call.data.toString())
            val seconds = parseIsoSeconds(options.maxDuration) ?: throw MediaException.failed("bad duration")
            bridge.saveCall(call)
            bridge.executeOnMainThread {
                val capture = AudioCapture(
                    context,
                    library,
                    seconds,
                    onLevel = { level -> notifyListeners("mediaAudioLevel", JSObject().put("level", level)) },
                    onDone = { result ->
                        audio = null
                        result.onSuccess { call.resolve(JSObject(bridgeJson.encodeToString(it))) }
                            .onFailure { call.reject(it) }
                        bridge.releaseCall(call)
                    },
                )
                audio = capture
                capture.start()
            }
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @PluginMethod
    fun stopAudio(call: PluginCall) {
        bridge.executeOnMainThread { audio?.stop() }
        call.resolve()
    }

    @PluginMethod
    fun cancelAudio(call: PluginCall) {
        bridge.executeOnMainThread { audio?.cancel() }
        call.resolve()
    }

    // --- Uploads -----------------------------------------------------------

    @PluginMethod
    fun uploadMedia(call: PluginCall) {
        try {
            val file = input.decodeFromString<MediaFile>(call.getObject("file").toString())
            val plan = input.decodeFromString<MultipartPlan>(call.getObject("plan").toString())
            uploads.upload(file, plan)
            call.resolve()
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @PluginMethod
    fun mediaUploadStatus(call: PluginCall) {
        val mediaId = call.getString("mediaId") ?: return call.reject("mediaId missing", "failed")
        call.resolve(JSObject(bridgeJson.encodeToString(uploads.status(mediaId))))
    }

    @PluginMethod
    fun discardMedia(call: PluginCall) {
        val fileId = call.getString("fileId") ?: return call.reject("fileId missing", "failed")
        uploads.discard(fileId)
        call.resolve()
    }

    // --- Offline packs (05 §4.6.6) -------------------------------------------

    @PluginMethod
    fun downloadPack(call: PluginCall) {
        try {
            val manifest = input.decodeFromString<PackManifest>(call.getObject("manifest").toString())
            worker.execute {
                try {
                    packs.download(manifest)
                    call.resolve()
                } catch (e: Exception) {
                    call.reject(e)
                }
            }
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @PluginMethod
    fun packStatus(call: PluginCall) {
        val id = call.getString("mapVersionId")?.takeIf { PackStore.isSafeName(it) }
            ?: return call.reject("bad map version id", "notFound")
        call.resolve(JSObject(bridgeJson.encodeToString(packs.status(id))))
    }

    @PluginMethod
    fun removePack(call: PluginCall) {
        val id = call.getString("mapVersionId")?.takeIf { PackStore.isSafeName(it) }
            ?: return call.reject("bad map version id", "notFound")
        worker.execute {
            packs.remove(id)
            call.resolve()
        }
    }

    @PluginMethod
    fun packBaseUrl(call: PluginCall) {
        val id = call.getString("mapVersionId")?.takeIf { PackStore.isSafeName(it) }
            ?: return call.reject("bad map version id", "notFound")
        call.resolve(JSObject().put("url", PackWebViewClient.baseUrl(bridge.scheme, bridge.host, id)))
    }

    @PluginMethod
    fun packStorage(call: PluginCall) {
        worker.execute { call.resolve(JSObject(bridgeJson.encodeToString(packs.storage()))) }
    }

    // --- Deadline courier (05 §4.6.4) ----------------------------------------

    @PluginMethod
    fun courierEnqueue(call: PluginCall) {
        try {
            val request = input.decodeFromString<CourierRequest>(call.getObject("request").toString())
            courier.enqueue(request)
            call.resolve()
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @PluginMethod
    fun courierStatus(call: PluginCall) {
        val ids = call.getArray("ids")?.toList<String>() ?: return call.reject("ids missing", "failed")
        call.resolve(JSObject(bridgeJson.encodeToString(CourierStatuses(courier.statuses(ids)))))
    }
}

/** Rejects a call with the bridge error code carried by a `MediaException`. */
private fun PluginCall.reject(e: Throwable) {
    if (e is MediaException) reject(e.message, e.code) else reject(e.message ?: "failed", "failed")
}

/**
 * Capabilities compiled into this binary. Each is an id the generated
 * `BridgeProtocol.ALL_CAPABILITIES` defines.
 */
object NativeCapabilities {
    val SUPPORTED: List<String> = listOf(
        // The live-update plugin is linked into the shell. The TypeScript side
        // implements the `liveUpdate` group on top of it.
        "liveUpdate.v1",
        // The `JetlagPush` plugin. The TypeScript side implements the `push` group on top of it.
        "push.events.v1",
        "push.local.v1",
        "push.permission.v1",
        "push.register.v1",
        // Capture and background uploads (05 §3.4). No library picker yet.
        "media.photo.v1",
        "media.video.v1",
        "media.audio.v1",
        "media.audioLevel.v1",
        "media.upload.v1",
        "media.uploadEvents.v1",
        // Offline map packs (05 §4.6.6) and the deadline courier (05 §4.6.4).
        "packs.v1",
        "courier.v1",
        // Implemented in TypeScript from page visibility.
        "app.stateChange.v1",
    )
}

/**
 * The hello for this binary. `nativeBuild` is the version code, the build
 * number both platforms share (05 §10.6.2).
 */
fun BridgeHello.Companion.current(context: Context): BridgeHello {
    val capabilities = NativeCapabilities.SUPPORTED.sorted()
    check(BridgeProtocol.ALL_CAPABILITIES.containsAll(capabilities)) { "unknown capability" }
    @Suppress("DEPRECATION")
    val build = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode
    return BridgeHello(
        bridgeVersion = BridgeProtocol.VERSION,
        nativeBuild = build.toString(),
        platform = Platform.Android,
        osVersion = Build.VERSION.RELEASE,
        locale = Locale.getDefault().toLanguageTag(),
        capabilities = capabilities,
    )
}
