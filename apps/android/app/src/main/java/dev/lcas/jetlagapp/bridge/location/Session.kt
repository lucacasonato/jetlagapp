package dev.lcas.jetlagapp.bridge.location

import android.content.Context
import dev.lcas.jetlagapp.bridge.LocationProfile
import dev.lcas.jetlagapp.bridge.LocationSessionStatus
import dev.lcas.jetlagapp.bridge.LocationSessionStatusState
import dev.lcas.jetlagapp.bridge.LocationStopReason
import java.time.Duration
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** The session the web layer asked for, as kept on disk so a restart of the process can carry on. */
@Serializable
data class SessionRecord(
    val gameId: String,
    val uploadUrl: String,
    val uploadToken: String,
    /** `active`, `endgame-hider`, `paused`, `rest` or `off`. */
    val profile: String,
    /** The end of the run, as an Instant string. */
    val until: String,
    /** Server time minus device time, in milliseconds. */
    val clockOffsetMs: Long = 0,
    /** `running`, `paused` or `stopped`. */
    val state: String = "running",
    val reason: String? = null,
    val lastFixAtMs: Long? = null,
    val lastUploadAtMs: Long? = null,
    /** Counts batches of this install, for the server's logs and de-duplication. */
    val batchSeq: Int = 0,
) {
    val untilMs: Long? get() = runCatching { Instant.parse(until).toEpochMilli() }.getOrNull()

    fun expired(nowMs: Long): Boolean = untilMs?.let { nowMs >= it } ?: true

    val sampling: Sampling? get() = if (state == "running") profileOf(profile)?.let(Sampling::of) else null

    fun toStatus(queued: Int, battery: dev.lcas.jetlagapp.bridge.LocationSessionStatusBattery?): LocationSessionStatus =
        LocationSessionStatus(
            state = when (state) {
                "running" -> LocationSessionStatusState.Running
                "paused" -> LocationSessionStatusState.Paused
                else -> LocationSessionStatusState.Stopped
            },
            reason = reason?.let(::reasonOf),
            profile = profileOf(profile),
            lastFixAt = lastFixAtMs?.let(::wireInstant),
            lastUploadAt = lastUploadAtMs?.let(::wireInstant),
            queued = queued.toLong(),
            battery = battery,
        )

    companion object {
        const val RUNNING = "running"
        const val PAUSED = "paused"
        const val STOPPED = "stopped"
    }
}

fun profileOf(name: String): LocationProfile? = when (name) {
    "active" -> LocationProfile.Active
    "endgame-hider" -> LocationProfile.EndgameHider
    "paused" -> LocationProfile.Paused
    "rest" -> LocationProfile.Rest
    "off" -> LocationProfile.Off
    else -> null
}

fun profileName(profile: LocationProfile): String = when (profile) {
    LocationProfile.Active -> "active"
    LocationProfile.EndgameHider -> "endgame-hider"
    LocationProfile.Paused -> "paused"
    LocationProfile.Rest -> "rest"
    LocationProfile.Off -> "off"
}

fun reasonOf(name: String): LocationStopReason? = when (name) {
    "user" -> LocationStopReason.User
    "until" -> LocationStopReason.Until
    "server" -> LocationStopReason.Server
    "rejected" -> LocationStopReason.Rejected
    "stopped" -> LocationStopReason.Stopped
    else -> null
}

/** What the state of a session is after the profile changes: sampling profiles run, the others pause or stop. */
fun stateFor(profile: LocationProfile): String = when (profile) {
    LocationProfile.Active, LocationProfile.EndgameHider -> SessionRecord.RUNNING
    LocationProfile.Paused, LocationProfile.Rest -> SessionRecord.PAUSED
    LocationProfile.Off -> SessionRecord.STOPPED
}

/** Parses `PT0.25S`, `-PT1S` and the like; null for anything else. */
fun parseOffsetMs(text: String?): Long? =
    if (text == null) null else runCatching { Duration.parse(text).toMillis() }.getOrNull()

/** Where the session record lives. */
interface SessionStore {
    fun load(): SessionRecord?

    fun save(record: SessionRecord)

    fun clear()

    /** Changes the record under the store's lock. Returns the new record, or null when there is none. */
    fun update(change: (SessionRecord) -> SessionRecord): SessionRecord?
}

/** The record as one JSON value in the app's private preferences. */
class PrefsSessionStore(context: Context) : SessionStore {
    private val prefs = context.applicationContext.getSharedPreferences("jetlag-location", Context.MODE_PRIVATE)

    override fun load(): SessionRecord? = synchronized(LOCK) {
        prefs.getString(KEY, null)?.let { runCatching { json.decodeFromString<SessionRecord>(it) }.getOrNull() }
    }

    override fun save(record: SessionRecord) = synchronized(LOCK) {
        prefs.edit().putString(KEY, json.encodeToString(record)).commit()
        Unit
    }

    override fun clear() = synchronized(LOCK) {
        prefs.edit().remove(KEY).commit()
        Unit
    }

    override fun update(change: (SessionRecord) -> SessionRecord): SessionRecord? = synchronized(LOCK) {
        val current = load() ?: return null
        change(current).also { save(it) }
    }

    private companion object {
        const val KEY = "session"
        val LOCK = Any()
        val json = Json { ignoreUnknownKeys = true }
    }
}
