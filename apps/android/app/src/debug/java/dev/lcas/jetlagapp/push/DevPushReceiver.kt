package dev.lcas.jetlagapp.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Debug builds only (05 §17.4). The local push driver sends the FCM data
 * payload with
 * `adb shell am broadcast -a app.jetlag.debug.DEV_PUSH -p <package> --es payload '<json>'`.
 * It goes through the same handler as a real FCM message.
 */
class DevPushReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val payload = intent.getStringExtra("payload") ?: return
        val data = try {
            (Json.parseToJsonElement(payload) as JsonObject).mapValues { it.value.jsonPrimitive.content }
        } catch (_: Exception) {
            return
        }
        PushHandler.handle(context.applicationContext, data)
    }
}
