package dev.lcas.jetlagapp.bridge

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.result.ActivityResult
import android.provider.MediaStore
import com.getcapacitor.FileUtils
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import dev.lcas.jetlagapp.MainActivity
import dev.lcas.jetlagapp.bridge.auth.AuthConfig
import dev.lcas.jetlagapp.bridge.auth.AuthException
import dev.lcas.jetlagapp.bridge.auth.DevSignIn
import dev.lcas.jetlagapp.bridge.auth.PlatformSignIn
import dev.lcas.jetlagapp.bridge.courier.Courier
import dev.lcas.jetlagapp.bridge.courier.CourierStatuses
import dev.lcas.jetlagapp.bridge.courier.CourierStore
import dev.lcas.jetlagapp.bridge.device.Appearance
import dev.lcas.jetlagapp.bridge.device.Haptics
import dev.lcas.jetlagapp.bridge.location.ForegroundLocation
import dev.lcas.jetlagapp.bridge.location.LocationControl
import dev.lcas.jetlagapp.bridge.location.LocationEvents
import dev.lcas.jetlagapp.bridge.location.LocationKit
import dev.lcas.jetlagapp.bridge.location.PermissionMapper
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
import dev.lcas.jetlagapp.bridge.secure.SecureStore
import dev.lcas.jetlagapp.bridge.ui.NativeDialogs
import dev.lcas.jetlagapp.diagnostics.SessionEnds
import dev.lcas.jetlagapp.diagnostics.WebViewCrashLog
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.json.JSONObject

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
        // While in use only (05 §8.1). There is no background location permission.
        Permission(
            strings = [Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION],
            alias = "location",
        ),
    ],
)
class JetlagBridgePlugin : Plugin() {
    private val input = Json { ignoreUnknownKeys = true }
    private val worker = Executors.newSingleThreadExecutor()

    /** Its own thread, so boot never waits behind media work. One at a time keeps writes in order. */
    private val secureWorker = Executors.newSingleThreadExecutor()
    private lateinit var library: MediaLibrary
    private lateinit var uploads: MediaUploads
    private lateinit var packs: PackDownloads
    private lateinit var courier: Courier
    private lateinit var locationControl: LocationControl
    private lateinit var foregroundLocation: ForegroundLocation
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
        locationControl = LocationControl(context)
        foregroundLocation = ForegroundLocation(context)
        LocationEvents.onFix = { fix -> notifyListeners("locationFix", JSObject(bridgeJson.encodeToString(fix))) }
        LocationEvents.onStatus = { status -> notifyListeners("locationStatus", JSObject(bridgeJson.encodeToString(status))) }
    }

    @PluginMethod
    fun hello(call: PluginCall) {
        try {
            call.resolve(JSObject(bridgeJson.encodeToString(BridgeHello.current(context))))
        } catch (e: Exception) {
            call.reject("hello failed", e)
        }
    }

    // --- Secure store (05 §4.6.2) ------------------------------------------

    /** Runs a secure store call off the main thread: the Keystore blocks. */
    private fun secure(call: PluginCall, body: (SecureStore, String) -> Unit) {
        val key = call.getString("key")
        if (key == null || !SecureStore.isKey(key)) return call.reject("invalid key", "failed")
        secureWorker.execute {
            try {
                body(SecureStore.shared(context), key)
            } catch (e: Exception) {
                call.reject(e.message ?: "secure store failed", "failed", e)
            }
        }
    }

    @PluginMethod
    fun secureStoreGet(call: PluginCall) = secure(call) { store, key ->
        call.resolve(JSObject().put("value", store.get(key) ?: JSONObject.NULL))
    }

    @PluginMethod
    fun secureStoreSet(call: PluginCall) {
        val value = call.getString("value") ?: return call.reject("value missing", "failed")
        secure(call) { store, key ->
            store.set(key, value)
            call.resolve()
        }
    }

    @PluginMethod
    fun secureStoreDelete(call: PluginCall) = secure(call) { store, key ->
        store.delete(key)
        call.resolve()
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
                val file = storePhoto(raw, options.maxEdge.toInt(), options.quality)
                call.resolve(JSObject(bridgeJson.encodeToString(file)))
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
                val file = storeVideo(raw)
                call.resolve(JSObject(bridgeJson.encodeToString(file)))
            } catch (e: Exception) {
                call.reject(e)
            } finally {
                raw.delete()
            }
        }
    }

    /** Strips a picture into the library: JPEG, no metadata, with its preview. */
    private fun storePhoto(raw: File, maxEdge: Int, quality: Double): MediaFile {
        val id = MediaLibrary.newFileId()
        try {
            val dir = library.makeDirectory(id)
            val main = File(dir, "main.jpg")
            val size = MediaStripper.writeStrippedJpeg(raw, maxEdge, quality, main)
            val thumb = library.thumbFile(id)
            MediaStripper.writeThumbnail(main, thumb)
            return MediaFile(
                id = id,
                kind = MediaKind.Image,
                mime = "image/jpeg",
                bytes = main.length(),
                sha256 = main.sha256(),
                thumbSha256 = thumb.sha256(),
                width = size.width.toLong(),
                height = size.height.toLong(),
            )
        } catch (e: Exception) {
            library.remove(id)
            throw e
        }
    }

    /** Strips a video into the library: MP4, no metadata, with a poster. */
    private fun storeVideo(raw: File): MediaFile {
        val id = MediaLibrary.newFileId()
        try {
            val dir = library.makeDirectory(id)
            val main = File(dir, "main.mp4")
            val info = MediaStripper.writeStrippedVideo(raw, main)
            val thumb = library.thumbFile(id)
            MediaStripper.writeVideoPoster(main, thumb)
            return MediaFile(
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
        } catch (e: Exception) {
            library.remove(id)
            throw e
        }
    }

    // --- Library -----------------------------------------------------------

    /**
     * The system photo picker (no storage permission). Each picked file is
     * copied out, stripped like a capture, and the copy deleted.
     */
    @PluginMethod
    fun pickMediaFromLibrary(call: PluginCall) {
        try {
            val options = input.decodeFromString<PickFromLibraryOptions>(call.data.toString())
            val images = PickFromLibraryOptionsKindsItem.Image in options.kinds
            val videos = PickFromLibraryOptionsKindsItem.Video in options.kinds
            val type = when {
                images && videos -> "*/*"
                videos -> "video/*"
                else -> "image/*"
            }
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                    if (type != "*/*") setType(type)
                    if (options.multiple) putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 10)
                }
            } else {
                Intent(Intent.ACTION_GET_CONTENT).apply {
                    setType(type)
                    putExtra(Intent.EXTRA_MIME_TYPES, listOfNotNull(
                        if (images) "image/*" else null,
                        if (videos) "video/*" else null,
                    ).toTypedArray())
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, options.multiple)
                    addCategory(Intent.CATEGORY_OPENABLE)
                }
            }
            startActivityForResult(call, intent, "libraryResult")
        } catch (e: Exception) {
            call.reject(e)
        }
    }

    @ActivityCallback
    private fun libraryResult(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val data = result.data
        val uris = buildList {
            data?.clipData?.let { clip -> for (i in 0 until clip.itemCount) add(clip.getItemAt(i).uri) }
            if (isEmpty()) data?.data?.let { add(it) }
        }
        if (uris.isEmpty()) return call.reject(MediaException.cancelled())
        worker.execute {
            try {
                val options = input.decodeFromString<PickFromLibraryOptions>(call.data.toString())
                val files = uris.take(10).mapNotNull { uri ->
                    val mime = context.contentResolver.getType(uri) ?: ""
                    val video = mime.startsWith("video/")
                    if (!video && !mime.startsWith("image/")) return@mapNotNull null
                    val raw = library.newRawFile(if (video) "mp4" else "img")
                    try {
                        context.contentResolver.openInputStream(uri)?.use { from ->
                            raw.outputStream().use { to -> from.copyTo(to) }
                        } ?: throw MediaException.notFound("picked file unreadable")
                        if (video) storeVideo(raw) else storePhoto(raw, options.maxEdge.toInt(), options.quality)
                    } finally {
                        // The copy still has the file's metadata.
                        raw.delete()
                    }
                }
                if (files.isEmpty()) throw MediaException.failed("unsupported file")
                call.resolve(JSObject().put("files", JSArray(files.map { JSObject(bridgeJson.encodeToString(it)) })))
            } catch (e: Exception) {
                call.reject(e)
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
    fun pauseAudio(call: PluginCall) {
        bridge.executeOnMainThread { audio?.pause() }
        call.resolve()
    }

    @PluginMethod
    fun resumeAudio(call: PluginCall) {
        bridge.executeOnMainThread { audio?.resume() }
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

    /**
     * The web view's address of a local file, so the sender sees and hears their
     * own message before it is uploaded. Capacitor serves it from
     * `https://localhost/_capacitor_file_/…`, the page's own origin.
     */
    @PluginMethod
    fun mediaLocalUrl(call: PluginCall) {
        val fileId = call.getString("fileId") ?: return call.reject("fileId missing", "failed")
        try {
            val file = library.existingMainFile(fileId)
            val url = FileUtils.getPortablePath(context, bridge.localUrl, Uri.fromFile(file))
                ?: return call.reject("no web view", "failed")
            call.resolve(JSObject().put("url", url))
        } catch (e: Exception) {
            call.reject(e)
        }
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

    // --- Location sharing (05 §8.1) ------------------------------------------

    private fun locationPermission(): LocationPermission {
        val fine = getPermissionState("location") == PermissionState.GRANTED ||
            context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
        val coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED
        val asked = context.getSharedPreferences("jetlag-location-permission", Context.MODE_PRIVATE).getBoolean("asked", false)
        val canAskAgain = activity != null && androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(
            activity,
            Manifest.permission.ACCESS_FINE_LOCATION,
        )
        return PermissionMapper.map(fine, coarse, asked, canAskAgain)
    }

    @PluginMethod
    fun locationPermissionStatus(call: PluginCall) {
        call.resolve(JSObject(bridgeJson.encodeToString(locationPermission())))
    }

    @PluginMethod
    fun locationRequestPermission(call: PluginCall) {
        if (locationControl.hasPermission()) return call.resolve(JSObject(bridgeJson.encodeToString(locationPermission())))
        context.getSharedPreferences("jetlag-location-permission", Context.MODE_PRIVATE).edit().putBoolean("asked", true).apply()
        requestPermissionForAlias("location", call, "locationPermissionResult")
    }

    @PermissionCallback
    private fun locationPermissionResult(call: PluginCall) {
        call.resolve(JSObject(bridgeJson.encodeToString(locationPermission())))
    }

    // The page's own position (05 §8.1): the shell's location service, not the web view's.
    @PluginMethod
    fun locationGetCurrent(call: PluginCall) {
        if (!locationControl.hasPermission()) return call.reject(MediaException.permissionDenied("location"))
        val maxAgeMs = (call.getInt("maxAgeMs") ?: 0).toLong()
        try {
            foregroundLocation.current(maxAgeMs) { fix ->
                if (fix == null) call.reject(MediaException.failed("no position found"))
                else call.resolve(JSObject(bridgeJson.encodeToString(fix)))
            }
        } catch (e: SecurityException) {
            call.reject(MediaException.permissionDenied("location"))
        }
    }

    @PluginMethod
    fun locationStartWatch(call: PluginCall) {
        if (!locationControl.hasPermission()) return call.reject(MediaException.permissionDenied("location"))
        try {
            foregroundLocation.startWatch()
            call.resolve()
        } catch (e: SecurityException) {
            call.reject(MediaException.permissionDenied("location"))
        }
    }

    @PluginMethod
    fun locationStopWatch(call: PluginCall) {
        foregroundLocation.stopWatch()
        call.resolve()
    }

    @PluginMethod
    fun locationStartSession(call: PluginCall) {
        val config = decode<LocationSessionConfig>(call, "config") ?: return
        onUi(call) {
            try {
                locationControl.start(config)
                call.resolve()
            } catch (e: MediaException) {
                call.reject(e)
            }
        }
    }

    @PluginMethod
    fun locationUpdateSession(call: PluginCall) {
        val patch = decode<LocationSessionConfigPatch>(call, "patch") ?: return
        onUi(call) {
            try {
                locationControl.update(patch)
                call.resolve()
            } catch (e: MediaException) {
                call.reject(e)
            }
        }
    }

    @PluginMethod
    fun locationStopSession(call: PluginCall) {
        locationControl.stop()
        call.resolve()
    }

    @PluginMethod
    fun locationGetStatus(call: PluginCall) {
        worker.execute { call.resolve(JSObject(bridgeJson.encodeToString(LocationKit.of(context).status()))) }
    }

    // --- Navigation chrome, dialogs and share (05 §1.4) ----------------------
    // Tabs are drawn by the web layer on Android; the shell sends back events.

    /** True when the page listens for back events, so `MainActivity`'s callback may take them. */
    fun hasBackListener(): Boolean = hasListeners("navBack")

    fun emitBack() = notifyListeners("navBack", JSObject())

    fun emitBackProgress(progress: Float, edge: String) =
        notifyListeners("navBackProgress", JSObject().put("progress", progress.toDouble()).put("edge", edge))

    fun emitBackCommit() = notifyListeners("navBackCommit", JSObject())

    fun emitBackCancel() = notifyListeners("navBackCancel", JSObject())

    @PluginMethod
    fun navSetBackHandled(call: PluginCall) {
        val handled = call.getBoolean("handled")
        if (handled == null) return call.reject("missing handled", "failed")
        onUi(call) {
            (activity as? MainActivity)?.setWebBackHandled(handled)
            call.resolve()
        }
    }

    @PluginMethod
    fun navExitApp(call: PluginCall) {
        onUi(call) {
            activity.moveTaskToBack(true)
            call.resolve()
        }
    }

    @PluginMethod
    fun uiAlert(call: PluginCall) {
        val alert = decode<NativeAlert>(call, "alert") ?: return
        onUi(call) {
            NativeDialogs.alert(activity, alert) { id -> call.resolve(JSObject().put("id", id ?: JSONObject.NULL)) }
        }
    }

    @PluginMethod
    fun uiActionSheet(call: PluginCall) {
        val options = decode<ActionSheetOptions>(call, "options") ?: return
        onUi(call) {
            NativeDialogs.actionSheet(activity, options) { index -> call.resolve(JSObject().put("index", index ?: JSONObject.NULL)) }
        }
    }

    @PluginMethod
    fun uiMenu(call: PluginCall) {
        val options = decode<MenuOptions>(call, "options") ?: return
        onUi(call) {
            NativeDialogs.menu(activity, bridge.webView, options) { id -> call.resolve(JSObject().put("id", id ?: JSONObject.NULL)) }
        }
    }

    @PluginMethod
    fun uiPickDateTime(call: PluginCall) {
        val options = decode<PickDateTimeOptions>(call, "options") ?: return
        onUi(call) {
            NativeDialogs.pickDateTime(activity, options) { value -> call.resolve(JSObject().put("value", value ?: JSONObject.NULL)) }
        }
    }

    @PluginMethod
    fun uiOpenSettings(call: PluginCall) {
        val kind = decode<SettingsKind>(call, "kind") ?: return
        onUi(call) {
            NativeDialogs.openSettings(activity, kind)
            call.resolve()
        }
    }

    private var shareReturn: (() -> Unit)? = null

    override fun handleOnResume() {
        // The share sheet closed: let its target's broadcast arrive first.
        shareReturn?.let { done ->
            shareReturn = null
            activity.window.decorView.postDelayed(done, 200)
        }
        // Back from the dev issuer's chooser without its redirect: the user gave up.
        // A redirect arrives in `handleOnNewIntent`, before this.
        devSignIn?.let { pending ->
            if (pending.leftApp) {
                devSignIn = null
                pending.call.reject(AuthException.cancelled())
            }
        }
    }

    override fun handleOnPause() {
        devSignIn?.leftApp = true
    }

    // --- Sign-in (05 §5.3) --------------------------------------------------

    private class DevSignInPending(val call: PluginCall, val provider: String, val state: String) {
        var leftApp = false
    }

    private var devSignIn: DevSignInPending? = null

    private fun signer() = PlatformSignIn(activity, activity.mainExecutor)

    /** Resolves the call with the platform's WebAuthn JSON, or rejects it with the bridge error code. */
    private fun finishPasskey(call: PluginCall, result: Result<String>) {
        result.fold({ call.resolve(JSObject(it)) }, { call.reject(it) })
    }

    @PluginMethod
    fun authPasskeyCreate(call: PluginCall) {
        val options = call.getObject("options") ?: return call.reject("missing options", "failed")
        onUi(call) { signer().createPasskey(options.toString()) { finishPasskey(call, it) } }
    }

    @PluginMethod
    fun authPasskeyGet(call: PluginCall) {
        val options = call.getObject("options") ?: return call.reject("missing options", "failed")
        // The autofill-assisted flow needs a text field of the page's own.
        if (call.getString("mode") != "modal") return call.reject("autofill passkeys are web only", "unsupported")
        onUi(call) { signer().getPasskey(options.toString()) { finishPasskey(call, it) } }
    }

    /** Sign in with Apple is the page's own flow on Android. Only a debug build's dev issuer answers here. */
    @PluginMethod
    fun authSignInWithApple(call: PluginCall) {
        val nonceHash = call.getString("nonceHash") ?: return call.reject("missing nonceHash", "failed")
        val host = AuthConfig.devIssuerHost
            ?: return call.reject("Sign in with Apple on Android is the web flow", "unsupported")
        startDevSignIn(call, host, "apple", nonceHash)
    }

    @PluginMethod
    fun authSignInWithGoogle(call: PluginCall) {
        val nonce = call.getString("nonce") ?: return call.reject("missing nonce", "failed")
        AuthConfig.devIssuerHost?.let { return startDevSignIn(call, it, "google", nonce) }
        val clientId = AuthConfig.googleServerClientId
            ?: return call.reject("Google sign-in has no server client id", "failed")
        onUi(call) {
            signer().signInWithGoogle(clientId, nonce) { result ->
                result.fold({ call.resolve(JSObject().put("idToken", it)) }, { call.reject(it) })
            }
        }
    }

    private fun startDevSignIn(call: PluginCall, host: String, provider: String, nonce: String) {
        devSignIn?.call?.reject(AuthException.cancelled())
        val pending = DevSignInPending(call, provider, UUID.randomUUID().toString())
        onUi(call) {
            devSignIn = pending
            try {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse(DevSignIn.chooserUrl(host, provider, nonce, pending.state))),
                )
            } catch (e: Exception) {
                devSignIn = null
                throw e
            }
        }
    }

    /** The dev issuer's redirect (`jetlag-dev://auth#...`, debug manifest). */
    override fun handleOnNewIntent(intent: Intent) {
        val pending = devSignIn ?: return
        val answer = DevSignIn.answer(intent.dataString ?: return, pending.state) ?: return
        devSignIn = null
        when {
            pending.provider == "google" -> pending.call.resolve(JSObject().put("idToken", answer.idToken))
            answer.code == null -> pending.call.reject("dev issuer sent no authorization code", "failed")
            else -> pending.call.resolve(
                JSObject(bridgeJson.encodeToString(AppleSignInResult(answer.idToken, answer.code))),
            )
        }
    }

    @PluginMethod
    fun shareShare(call: PluginCall) {
        val payload = decode<SharePayload>(call, "payload") ?: return
        onUi(call) {
            NativeDialogs.share(
                activity,
                payload,
                awaitReturn = { check -> shareReturn = check },
                done = { completed -> call.resolve(JSObject().put("completed", completed)) },
            )
        }
    }

    // --- Haptics and appearance ---------------------------------------------
    // Fire and forget: the call resolves at once and the work runs on the main thread.

    @PluginMethod
    fun hapticsImpact(call: PluginCall) {
        val style = decode<HapticImpactStyle>(call, "style") ?: return
        val intensity = if (call.data.has("intensity")) call.getDouble("intensity")?.coerceIn(0.0, 1.0) else null
        call.resolve()
        bridge.webView.post { Haptics.impact(bridge.webView, style, intensity) }
    }

    @PluginMethod
    fun hapticsNotify(call: PluginCall) {
        val kind = decode<HapticNotifyKind>(call, "kind") ?: return
        call.resolve()
        bridge.webView.post { Haptics.notify(bridge.webView, kind) }
    }

    @PluginMethod
    fun hapticsSelection(call: PluginCall) {
        call.resolve()
        bridge.webView.post { Haptics.selection(bridge.webView) }
    }

    @PluginMethod
    fun appearanceSet(call: PluginCall) {
        val mode = decode<AppearanceMode>(call, "mode") ?: return
        call.resolve()
        activity.runOnUiThread { Appearance.set(context, mode) }
    }

    // --- Diagnostics (05 §9.4) ----------------------------------------------

    @PluginMethod
    fun diagnosticsLastSessionEnd(call: PluginCall) {
        call.resolve(JSObject(bridgeJson.encodeToString(SessionEnds.last())))
    }

    @PluginMethod
    fun diagnosticsWebViewCrashes(call: PluginCall) {
        worker.execute { call.resolve(JSObject().put("count", WebViewCrashLog.of(context).count())) }
    }

    private inline fun <reified T> decode(call: PluginCall, key: String): T? {
        val value = call.data.opt(key)
        return try {
            requireNotNull(value) { "$key missing" }
            // A bare string (an enum value) has to be quoted to be JSON.
            input.decodeFromString<T>(if (value is String) JSONObject.quote(value) else value.toString())
        } catch (e: Exception) {
            call.reject("invalid options", "failed", e)
            null
        }
    }

    /** Runs the body on the main thread and rejects the call if it throws. */
    private fun onUi(call: PluginCall, body: () -> Unit) {
        activity.runOnUiThread {
            try {
                body()
            } catch (e: Exception) {
                call.reject(e.message ?: "failed", "failed", e)
            }
        }
    }
}

/** Rejects a call with the bridge error code carried by a `MediaException` or `AuthException`. */
private fun PluginCall.reject(e: Throwable) {
    when (e) {
        is MediaException -> reject(e.message, e.code)
        is AuthException -> reject(e.message, e.code)
        else -> reject(e.message ?: "failed", "failed")
    }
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
        // Capture, the photo picker and background uploads (05 §3.4).
        "media.photo.v1",
        "media.video.v1",
        "media.library.v1",
        "media.audio.v1",
        "media.audioLevel.v1",
        "media.audioPause.v1",
        "media.upload.v1",
        "media.uploadEvents.v1",
        "media.localUrl.v1",
        // Location sharing: a `location` foreground service with a local queue and direct uploads (05 §8.1).
        "location.permission.v1",
        // The page's own position: the app's one location source (no web view prompt).
        "location.foreground.v1",
        "location.session.v1",
        "location.fix.v1",
        "location.status.v1",
        // Offline map packs (05 §4.6.6) and the deadline courier (05 §4.6.4).
        "packs.v1",
        "courier.v1",
        // Back events, system dialogs, pickers and the share sheet (05 §1.4). The tab bar is
        // drawn by the web layer on Android, so there is no `nav.v1`.
        "nav.back.v1",
        "ui.native.v1",
        "ui.dateTimePicker.v1",
        "ui.openSettings.v1",
        "share.v1",
        // Haptic feedback on the web view, and the native chrome following the appearance setting.
        "haptics.v1",
        "appearance.v1",
        // Implemented in TypeScript from page visibility.
        "app.stateChange.v1",
        // How the last session ended and lost web view processes (05 §9.4).
        "diagnostics.v1",
        // Passkeys and Google sign-in through Credential Manager (05 §5.3). Sign in with Apple is
        // the page's web flow on Android; a debug build with a dev issuer adds `auth.apple.v1`.
        "auth.passkey.v1",
        "auth.google.v1",
        // The session, sealed under a Keystore key (05 §4.6.2).
        "secureStore.v1",
    )
}

/**
 * The hello for this binary. `nativeBuild` is the version code, the build
 * number both platforms share (05 §10.6.2).
 */
fun BridgeHello.Companion.current(context: Context): BridgeHello {
    val capabilities = (NativeCapabilities.SUPPORTED + AuthConfig.extraCapabilities).sorted()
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
