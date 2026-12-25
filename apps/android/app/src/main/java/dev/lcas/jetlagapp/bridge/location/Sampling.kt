package dev.lcas.jetlagapp.bridge.location

import dev.lcas.jetlagapp.bridge.LocationProfile
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * How the device samples for one server profile (05 §8.1). The server picks the
 * profile; the shell only maps it to provider settings. A profile that does
 * not sample (`paused`, `rest`, `off`) has no `Sampling`.
 */
data class Sampling(
    val highAccuracy: Boolean,
    /** The provider's update interval. */
    val intervalMs: Long,
    /** Updates closer than this to the last one are not delivered. */
    val minDistanceM: Float,
    /** With no update for this long, the service asks for one fix. */
    val heartbeatMs: Long,
) {
    companion object {
        val ACTIVE = Sampling(highAccuracy = true, intervalMs = 5_000, minDistanceM = 15f, heartbeatMs = 60_000)
        val ENDGAME_HIDER = Sampling(highAccuracy = false, intervalMs = 10_000, minDistanceM = 5f, heartbeatMs = 60_000)

        /** `null` when the profile means "do not sample". */
        fun of(profile: LocationProfile): Sampling? = when (profile) {
            LocationProfile.Active -> ACTIVE
            LocationProfile.EndgameHider -> ENDGAME_HIDER
            LocationProfile.Paused, LocationProfile.Rest, LocationProfile.Off -> null
        }
    }
}

/** When queued fixes go to the server (05 §8.1, both platforms). */
object FlushPolicy {
    /** While moving, fixes are sent in batches at most this far apart. */
    const val MOVING_MS = 5_000L

    /** A fix taken while standing still is sent at once: it is one a minute. */
    const val STILL_MS = 0L

    /** The most fixes one request carries (`LIMITS.maxFixesPerBatch`). */
    const val MAX_BATCH = 120

    /** The queue keeps fixes this long, and no more of them than [MAX_QUEUED]. */
    const val MAX_AGE_MS = 24L * 3600 * 1000
    const val MAX_QUEUED = 20_000

    fun delayAfterFix(moving: Boolean): Long = if (moving) MOVING_MS else STILL_MS
}

/** Retry timing for a failed upload: exponential with a cap, and a floor from `Retry-After`. */
object Backoff {
    const val FIRST_MS = 2_000L
    const val CAP_MS = 60_000L

    /** The wait before attempt number `failures + 1`. `jitter` is in [0, 1). */
    fun delayMs(failures: Int, retryAfterMs: Long? = null, jitter: Double = 0.0): Long {
        val exponential = min(CAP_MS.toDouble(), FIRST_MS * 2.0.pow(max(0, failures - 1).coerceAtMost(10)))
        val jittered = exponential * (1.0 + 0.25 * jitter)
        return max(jittered.toLong(), retryAfterMs ?: 0L)
    }
}

/** Whether the phone is moving, from the change between two fixes. */
object Motion {
    private const val MIN_SPEED_MPS = 0.7
    private const val MIN_MOVE_M = 10.0

    fun isMoving(speed: Double?, previous: QueuedFix?, current: QueuedFix): Boolean {
        if (speed != null && speed >= MIN_SPEED_MPS) return true
        if (previous == null) return false
        return distanceM(previous.lat, previous.lng, current.lat, current.lng) >= MIN_MOVE_M
    }

    /** Great-circle distance in meters. */
    fun distanceM(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val rad = Math.PI / 180
        val h = sin((lat2 - lat1) * rad / 2).pow(2) +
            cos(lat1 * rad) * cos(lat2 * rad) * sin((lng2 - lng1) * rad / 2).pow(2)
        return 2 * 6_371_008.8 * asin(sqrt(h))
    }
}
