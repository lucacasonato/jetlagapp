package dev.lcas.jetlagapp.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

/**
 * Notification channels (03 §7.2). Android keeps the user's settings per
 * channel id, so the finer list from 03 is created from the start. Names and
 * descriptions come from `native.json`.
 *
 * The server sends a coarse `channel` (`deadlines`, `game`, `chat`, 05 §7.1).
 * [of] refines it with the push's `notification` id, so the server needs no
 * change.
 */
object Channels {
    const val GAME_EVENTS = "game_events"
    const val TURN = "turn"
    const val QUESTIONS = "questions"
    const val DEADLINES = "deadlines"
    const val CURSES = "curses"
    const val TRACKER = "tracker"
    const val CHAT = "chat"
    const val LOBBY = "lobby"
    const val SYSTEM = "system"

    private val IMPORTANCE = mapOf(
        GAME_EVENTS to NotificationManager.IMPORTANCE_DEFAULT,
        TURN to NotificationManager.IMPORTANCE_HIGH,
        QUESTIONS to NotificationManager.IMPORTANCE_HIGH,
        DEADLINES to NotificationManager.IMPORTANCE_HIGH,
        CURSES to NotificationManager.IMPORTANCE_HIGH,
        TRACKER to NotificationManager.IMPORTANCE_HIGH,
        CHAT to NotificationManager.IMPORTANCE_DEFAULT,
        LOBBY to NotificationManager.IMPORTANCE_LOW,
        SYSTEM to NotificationManager.IMPORTANCE_LOW,
    )

    /** Push ids (`server/src/push/messages.ts`) that belong to a channel other than `game_events`. */
    private val BY_NOTIFICATION = mapOf(
        "run_planning_hider" to TURN,
        "hiding_period_started_hider" to TURN,
        "hiding_period_ended_hider" to TURN,
        "seeking_started" to TURN,
        "end_game_started_hider" to TURN,
        "found_claimed_by_seekers" to TURN,
        "found_claimed_by_hider" to TURN,
        "found_disputed" to TURN,
    )

    /** Creates the channels. Creating one that exists changes nothing but its text. */
    fun ensure(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(
            IMPORTANCE.map { (id, importance) ->
                NotificationChannel(id, NativeText.plain(context, "native.channel.$id.name"), importance).apply {
                    description = NativeText.plain(context, "native.channel.$id.description")
                }
            },
        )
    }

    /**
     * The channel of a push. `channel` is the server's value, or a local
     * notification's category (`deadline`). `notification` is the push id.
     */
    fun of(channel: String?, notification: String? = null): String {
        if (channel != null && channel in IMPORTANCE) return channel
        return when (channel) {
            "deadline" -> DEADLINES
            else -> BY_NOTIFICATION[notification] ?: GAME_EVENTS
        }
    }
}
