package dev.lcas.jetlagapp.push

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.lcas.jetlagapp.R
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** What a tap on a notification tells the web layer: the bridge's `PushTap`. */
data class Tap(
    val id: String?,
    val category: String?,
    val threadId: String?,
    val data: Map<String, String>,
) {
    fun toJson(): JsonObject = buildJsonObject {
        put("id", id?.let { JsonPrimitive(it) } ?: JsonNull)
        put("category", category?.let { JsonPrimitive(it) } ?: JsonNull)
        put("threadId", threadId?.let { JsonPrimitive(it) } ?: JsonNull)
        put("data", JsonObject(data.mapValues { JsonPrimitive(it.value) }))
    }
}

/** One notification to show, local or from a push. */
data class Shown(
    val title: String,
    val body: String,
    val channel: String,
    val threadId: String?,
    /** Same tag, same notification: a later one replaces the earlier (collapse id). */
    val tag: String,
    val tap: Tap,
)

object Presenter {
    /** Intent extra that carries the tap payload into the activity. */
    const val EXTRA_TAP = "jetlag.tap"

    @SuppressLint("MissingPermission") // Checked with `areNotificationsEnabled`.
    fun show(context: Context, shown: Shown) {
        Channels.ensure(context)
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return

        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: return
        launch.putExtra(EXTRA_TAP, shown.tap.toJson().toString())
        val tapIntent = PendingIntent.getActivity(
            context,
            shown.tag.hashCode(),
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(context, shown.channel)
            .setSmallIcon(R.drawable.ic_stat_jetlag)
            .setContentTitle(shown.title)
            .setContentText(shown.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(shown.body))
            .setContentIntent(tapIntent)
            .setAutoCancel(true)
            .setCategory(
                when (shown.channel) {
                    Channels.DEADLINES -> NotificationCompat.CATEGORY_REMINDER
                    Channels.CHAT -> NotificationCompat.CATEGORY_MESSAGE
                    else -> NotificationCompat.CATEGORY_EVENT
                },
            )
        shown.threadId?.let { builder.setGroup(it) }
        manager.notify(shown.tag, NOTIFICATION_ID, builder.build())
    }

    /** Removes the shown notification with this tag. */
    fun cancel(context: Context, tag: String) {
        NotificationManagerCompat.from(context).cancel(tag, NOTIFICATION_ID)
    }

    /** The tag is the identity, so every notification uses one numeric id. */
    private const val NOTIFICATION_ID = 0
}
