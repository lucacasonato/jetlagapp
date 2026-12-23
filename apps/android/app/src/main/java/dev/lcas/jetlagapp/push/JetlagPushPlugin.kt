package dev.lcas.jetlagapp.push

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import dev.lcas.jetlagapp.bridge.LocalNotification
import dev.lcas.jetlagapp.bridge.NotifPermission
import dev.lcas.jetlagapp.bridge.NotifPermissionAuthorization
import dev.lcas.jetlagapp.bridge.bridgeJson
import java.lang.ref.WeakReference
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.encodeToString

/**
 * `bridge.push` on Android (05 §1.7, §7): permission, FCM registration, local
 * notifications and tap events. The web layer's `@jetlag/client` wraps this
 * plugin; the capabilities are in `NativeCapabilities`.
 */
@CapacitorPlugin(
    name = "JetlagPush",
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")],
)
class JetlagPushPlugin : Plugin() {
    override fun load() {
        current = WeakReference(this)
        Channels.ensure(context)
        // The tap that started the app. Kept until a listener is added.
        activity?.intent?.let { deliverTap(it) }
    }

    override fun handleOnNewIntent(intent: Intent) {
        deliverTap(intent)
    }

    /** `notifyListeners` is protected; the companion goes through this. */
    private fun emit(event: String, data: JSObject) {
        notifyListeners(event, data)
    }

    private fun deliverTap(intent: Intent) {
        val json = intent.getStringExtra(Presenter.EXTRA_TAP) ?: return
        // A recreated activity gets the same intent again. One tap, one event.
        intent.removeExtra(Presenter.EXTRA_TAP)
        notifyListeners("tap", JSObject(json), true)
    }

    @PluginMethod
    fun permissionStatus(call: PluginCall) {
        call.resolve(JSObject(bridgeJson.encodeToString(permission())))
    }

    @PluginMethod
    fun register(call: PluginCall) {
        if (permitted()) {
            fetchToken(call)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ASKED, true).apply()
            requestPermissionForAlias("notifications", call, "afterPermission")
        } else {
            call.reject("notification permission not granted", "permissionDenied")
        }
    }

    @PermissionCallback
    fun afterPermission(call: PluginCall) {
        if (permitted()) fetchToken(call) else call.reject("notification permission not granted", "permissionDenied")
    }

    private fun fetchToken(call: PluginCall) {
        val debuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        val environment = if (debuggable) "sandbox" else "production"
        if (FirebaseApp.getApps(context).isEmpty()) {
            // No `google-services.json`: no FCM. Debug builds still register,
            // with a token only the local push driver (05 §17.4) understands.
            if (debuggable) {
                call.resolve(registration(DEV_TOKEN, environment))
            } else {
                call.reject("push is not configured", "failed")
            }
            return
        }
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful && task.result != null) {
                call.resolve(registration(task.result, environment))
            } else {
                call.reject("could not get a push token", "failed")
            }
        }
    }

    @PluginMethod
    fun scheduleLocal(call: PluginCall) {
        val list = call.getArray("notifications")
        val parsed = try {
            bridgeJson.decodeFromString(ListSerializer(LocalNotification.serializer()), list.toString())
        } catch (e: Exception) {
            call.reject("invalid local notifications", "failed", e)
            return
        }
        LocalNotifications.schedule(context, parsed)
        call.resolve()
    }

    @PluginMethod
    fun cancelLocal(call: PluginCall) {
        val ids = call.getArray("ids")
        LocalNotifications.cancel(context, List(ids.length()) { ids.getString(it) })
        call.resolve()
    }

    private fun permitted(): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (
                Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
                )

    private fun permission(): NotifPermission {
        val asked = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ASKED, false)
        val state = when {
            permitted() -> NotifPermissionAuthorization.Granted
            // Before Android 13 nobody asks: notifications are on unless turned off.
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || asked -> NotifPermissionAuthorization.Denied
            else -> NotifPermissionAuthorization.NotDetermined
        }
        return NotifPermission(authorization = state, timeSensitive = false)
    }

    companion object {
        private const val PREFS = "jetlag_push"
        private const val ASKED = "permission_asked"

        /** Token the local push driver understands (05 §17.4). Debug builds without FCM only. */
        const val DEV_TOKEN = "dev-local"

        private var current: WeakReference<JetlagPushPlugin>? = null

        private fun registration(token: String, environment: String) = JSObject().apply {
            put("provider", "fcm")
            put("token", token)
            put("environment", environment)
        }

        fun emitReceived(tap: Tap) {
            current?.get()?.emit("received", JSObject(tap.toJson().toString()))
        }

        fun emitTokenRefresh(context: Context, token: String) {
            val debuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
            current?.get()?.emit("tokenRefresh", registration(token, if (debuggable) "sandbox" else "production"))
        }
    }
}
