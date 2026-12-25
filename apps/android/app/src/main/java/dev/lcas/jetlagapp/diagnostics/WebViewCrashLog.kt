package dev.lcas.jetlagapp.diagnostics

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** Where the log keeps its one string. Shared preferences in the app, a map in tests. */
interface LogStore {
    fun read(): String?
    fun write(value: String)
}

/**
 * Render process terminations of the web view, kept across launches
 * (`diagnostics.webViewCrashes`, 05 §9.4). Android calls
 * `onRenderProcessGone` when the renderer crashed or the system killed it; the
 * shell records that, recreates the web view and records when the page is back.
 *
 * Only times and a flag are kept, never a URL: the route the page was on is
 * held in memory until the new page loads.
 */
class WebViewCrashLog(private val store: LogStore) {
    @Serializable
    data class Entry(
        val at: Long,
        /** True if the renderer crashed, false if the system killed it. */
        val crashed: Boolean,
        /** When the page loaded again, if it did. */
        val recoveredAt: Long? = null,
    )

    @Serializable
    private data class State(val count: Int = 0, val recent: List<Entry> = emptyList())

    private val json = Json { ignoreUnknownKeys = true }

    private fun load(): State =
        store.read()?.let { runCatching { json.decodeFromString<State>(it) }.getOrNull() } ?: State()

    private fun save(state: State) = store.write(json.encodeToString(state))

    /** Terminations since the app was installed. */
    @Synchronized
    fun count(): Int = load().count

    /** The most recent terminations, oldest first. */
    @Synchronized
    fun recent(): List<Entry> = load().recent

    @Synchronized
    fun recordTermination(atMs: Long, crashed: Boolean) {
        val state = load()
        save(State(state.count + 1, (state.recent + Entry(atMs, crashed)).takeLast(MAX_RECENT)))
    }

    /** Marks the latest termination as recovered. Does nothing if it already is. */
    @Synchronized
    fun recordRecovery(atMs: Long) {
        val state = load()
        val last = state.recent.lastOrNull() ?: return
        if (last.recoveredAt != null) return
        save(state.copy(recent = state.recent.dropLast(1) + last.copy(recoveredAt = atMs)))
    }

    /** True if the latest termination has no recovery yet. */
    @Synchronized
    fun awaitingRecovery(): Boolean = load().recent.lastOrNull()?.let { it.recoveredAt == null } ?: false

    /**
     * False if the renderer died [LOOP_LIMIT] times within [LOOP_WINDOW_MS]
     * before [atMs]: recreating again would loop. Call after
     * [recordTermination].
     */
    @Synchronized
    fun shouldRecover(atMs: Long): Boolean =
        load().recent.count { atMs - it.at in 0..LOOP_WINDOW_MS } <= LOOP_LIMIT

    companion object {
        const val MAX_RECENT = 20
        const val LOOP_LIMIT = 3
        const val LOOP_WINDOW_MS = 60_000L

        private const val PREFS = "jetlag.diagnostics"
        private const val KEY = "webViewCrashes"

        @Volatile
        private var shared: WebViewCrashLog? = null

        /** The log of this app, in shared preferences. */
        fun of(context: Context): WebViewCrashLog = shared ?: synchronized(this) {
            shared ?: WebViewCrashLog(PrefsStore(context.applicationContext)).also { shared = it }
        }
    }

    private class PrefsStore(private val context: Context) : LogStore {
        private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        override fun read(): String? = prefs.getString(KEY, null)
        override fun write(value: String) {
            // Committed: the process may be about to go.
            prefs.edit().putString(KEY, value).commit()
        }
    }
}
