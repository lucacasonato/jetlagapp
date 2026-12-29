package dev.lcas.jetlagapp.bridge.location

import android.content.Context
import android.os.Looper
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import dev.lcas.jetlagapp.bridge.Fix

/**
 * The page's own position (05 §8.1): the my-location dot, following, distances
 * and the position of a radar or thermometer answer. It is the app's one
 * position source, next to the run's session, so the OS asks once, in the app's
 * name: the web view's `navigator.geolocation` is not used in the shell. A
 * watch reports through [LocationEvents.onFix]; [current] reads one position.
 * Both need the permission that `location.requestPermission` asked for.
 */
class ForegroundLocation(
    context: Context,
    private val fused: FusedLocationProviderClient = LocationServices.getFusedLocationProviderClient(context.applicationContext),
) {
    private var callback: LocationCallback? = null

    @Volatile
    private var held: Pair<Fix, Long>? = null

    /** Starts reporting. A second call changes nothing. Throws [SecurityException] without the permission. */
    @Synchronized
    fun startWatch() {
        if (callback != null) return
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, WATCH_INTERVAL_MS)
            .setMinUpdateIntervalMillis(WATCH_INTERVAL_MS)
            .setWaitForAccurateLocation(false)
            .build()
        val next = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                for (location in result.locations) {
                    val fix = fixOf(location)
                    held = fix to System.currentTimeMillis()
                    LocationEvents.onFix?.invoke(fix)
                }
            }
        }
        fused.requestLocationUpdates(request, next, Looper.getMainLooper())
        callback = next
        // The page gets the held position at once, for a watch that starts again.
        held?.let { LocationEvents.onFix?.invoke(it.first) }
    }

    @Synchronized
    fun stopWatch() {
        callback?.let { fused.removeLocationUpdates(it) }
        callback = null
    }

    /**
     * One position at most [maxAgeMs] old (`0`: one taken now). Answers with the
     * fix, or `null` when the provider found none in time. Throws [SecurityException] without the permission.
     */
    fun current(maxAgeMs: Long, done: (Fix?) -> Unit) {
        val kept = held
        if (maxAgeMs > 0 && kept != null && System.currentTimeMillis() - kept.second <= maxAgeMs) {
            return done(kept.first)
        }
        val request = CurrentLocationRequest.Builder()
            .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
            .setMaxUpdateAgeMillis(maxAgeMs.coerceAtLeast(FRESH_SLACK_MS))
            .setDurationMillis(WAIT_FOR_FIX_MS)
            .build()
        fused.getCurrentLocation(request, null)
            .addOnSuccessListener { location ->
                val fix = location?.let(::fixOf)
                if (fix != null) held = fix to System.currentTimeMillis()
                done(fix ?: kept?.first)
            }
            .addOnFailureListener { done(kept?.first) }
    }

    private fun fixOf(location: android.location.Location): Fix = Fix(
        at = wireInstant(if (location.time > 0) location.time else System.currentTimeMillis()),
        lat = location.latitude,
        lon = location.longitude,
        acc = if (location.hasAccuracy()) location.accuracy.toDouble() else UNKNOWN_ACCURACY_M,
        speed = if (location.hasSpeed()) location.speed.toDouble() else null,
        heading = if (location.hasBearing()) location.bearing.toDouble() else null,
    )

    private companion object {
        const val UNKNOWN_ACCURACY_M = 100.0
        const val WATCH_INTERVAL_MS = 2_000L
        const val WAIT_FOR_FIX_MS = 10_000L

        /** A position this old counts as one taken now. */
        const val FRESH_SLACK_MS = 2_000L
    }
}
