package dev.lcas.jetlagapp.bridge

import android.content.Context
import android.os.Build
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.Locale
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
@CapacitorPlugin(name = "JetlagBridge")
class JetlagBridgePlugin : Plugin() {
    @PluginMethod
    fun hello(call: PluginCall) {
        try {
            call.resolve(JSObject(bridgeJson.encodeToString(BridgeHello.current(context))))
        } catch (e: Exception) {
            call.reject("hello failed", e)
        }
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
