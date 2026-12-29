package dev.lcas.jetlagapp.push

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import dev.lcas.jetlagapp.bridge.LocalNotification
import dev.lcas.jetlagapp.bridge.bridgeJson
import java.time.Duration
import java.time.Instant
import kotlinx.serialization.encodeToString

/**
 * Local notifications (05 §7.2 step 3): deadline reminders scheduled ahead of
 * time so a device without signal still warns its player. Alarms don't survive
 * a reboot, so the schedule is kept in preferences and `BootReceiver` restores
 * it. Entries stay after they fired, until the web layer cancels them or they
 * are a day old, so a cancel can still remove the notification they posted.
 */
object LocalNotifications {
    private const val PREFS = "jetlag_local_notifications"
    private const val ACTION = "dev.lcas.jetlagapp.LOCAL_NOTIFICATION"
    private val KEEP = Duration.ofHours(24)

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun schedule(context: Context, notifications: List<LocalNotification>, now: Instant = Instant.now()) {
        val edit = prefs(context).edit()
        for (n in notifications) {
            edit.putString(n.id, bridgeJson.encodeToString(n))
            arm(context, n, now)
        }
        purge(context, edit, now)
        edit.apply()
    }

    fun cancel(context: Context, ids: List<String>) {
        val prefs = prefs(context)
        val edit = prefs.edit()
        val alarms = context.getSystemService(AlarmManager::class.java)
        for (id in ids) {
            alarms.cancel(pendingIntent(context, id))
            val stored = prefs.getString(id, null)?.let { parse(it) }
            Presenter.cancel(context, stored?.let { tagOf(it) } ?: id)
            edit.remove(id)
        }
        edit.apply()
    }

    /** Arms the alarms of everything that hasn't fired yet. After boot or an update. */
    fun restore(context: Context, now: Instant = Instant.now()) {
        for (value in prefs(context).all.values) {
            val n = (value as? String)?.let { parse(it) } ?: continue
            arm(context, n, now)
        }
    }

    /** Shows the notification of an alarm. */
    fun fire(context: Context, id: String) {
        val n = prefs(context).getString(id, null)?.let { parse(it) } ?: return
        val title = NativeText.resolve(context, n.messageKey + ".title", emptyMap())
        val body = NativeText.resolve(context, n.messageKey + ".body", n.args)
        if (title == null || body == null) return
        val prefix = n.threadId + ":"
        val subject = tagOf(n).removePrefix(prefix)
        val tap = Tap(
            id = n.id,
            category = n.category,
            threadId = n.threadId,
            data = mapOf(
                // The page checks the route again (`tapRoute`): a path of the app only.
                "route" to (n.route ?: "/games/${n.threadId}"),
                "gameId" to n.threadId,
                "subject" to subject,
            ),
        )
        Presenter.show(context, Shown(title, body, Channels.of(n.category), n.threadId, tagOf(n), tap))
        JetlagPushPlugin.emitReceived(tap)
    }

    fun tagOf(n: LocalNotification): String = n.collapseId ?: n.id

    private fun parse(json: String): LocalNotification? =
        try {
            bridgeJson.decodeFromString<LocalNotification>(json)
        } catch (_: Exception) {
            null
        }

    private fun purge(context: Context, edit: android.content.SharedPreferences.Editor, now: Instant) {
        for ((id, value) in prefs(context).all) {
            val n = (value as? String)?.let { parse(it) }
            if (n == null || Instant.parse(n.fireAt).plus(KEEP).isBefore(now)) edit.remove(id)
        }
    }

    private fun arm(context: Context, n: LocalNotification, now: Instant) {
        val at = Instant.parse(n.fireAt)
        if (!at.isAfter(now)) return
        val alarms = context.getSystemService(AlarmManager::class.java)
        val pending = pendingIntent(context, n.id)
        val millis = at.toEpochMilli()
        // Exact alarms need a permission the user can withdraw. Without it the
        // alarm is inexact but still wakes an idle device.
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
        if (exact) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, millis, pending)
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, millis, pending)
        }
    }

    private fun pendingIntent(context: Context, id: String): PendingIntent {
        val intent = Intent(context, LocalNotificationReceiver::class.java)
            .setAction(ACTION)
            // Alarms with the same action and data are the same alarm.
            .setData(Uri.Builder().scheme("jetlag-local").authority("n").appendQueryParameter("id", id).build())
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}

class LocalNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.data?.getQueryParameter("id") ?: return
        LocalNotifications.fire(context, id)
    }
}

/** Alarms are gone after a reboot or an app update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        LocalNotifications.restore(context)
    }
}
