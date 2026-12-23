package dev.lcas.jetlagapp.push

import android.content.Context

/**
 * Turns the data payload of a push into a notification (05 §7.1). The server
 * sends data-only FCM messages, so the app builds the notification and picks the
 * channel. Production (`JetlagMessagingService`) and the debug receiver
 * (`DevPushReceiver`) both come here, so channels and tap routing are the same.
 *
 * The map is what `buildFcmData` on the server puts together: `title`, `body`,
 * `channel`, `threadId`, and the push's own data (`route`, `gameId`, `subject`,
 * `notification`).
 */
object PushHandler {
    private val TEXT_KEYS = setOf("title", "body")

    fun handle(context: Context, data: Map<String, String>) {
        val title = data["title"] ?: return
        val body = data["body"] ?: return
        val threadId = data["threadId"]
        val channel = Channels.of(data["channel"], data["notification"])
        // The server's collapse key is `<game>:<subject>`, and so is the tag of
        // the local reminders, so a push replaces a reminder and the other way.
        val subject = data["subject"]
        val tag = if (threadId != null && subject != null) {
            "$threadId:$subject"
        } else {
            data["notification"] ?: "push"
        }
        val tap = Tap(
            id = data["notification"],
            category = data["channel"],
            threadId = threadId,
            data = data.filterKeys { it !in TEXT_KEYS },
        )
        Presenter.show(context, Shown(title, body, channel, threadId, tag, tap))
        JetlagPushPlugin.emitReceived(tap)
    }
}
