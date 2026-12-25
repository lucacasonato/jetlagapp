package dev.lcas.jetlagapp.bridge.location

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.HandlerThread
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import dev.lcas.jetlagapp.R
import dev.lcas.jetlagapp.bridge.Fix
import dev.lcas.jetlagapp.push.Channels
import dev.lcas.jetlagapp.push.NativeText
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/**
 * The while-in-use location session (05 §8.1): a foreground service of type
 * `location` with an ongoing notification. Started by the web layer while the
 * app is on screen, it samples with the provider settings of the server's
 * profile, writes every fix to the durable queue and uploads batches straight
 * to the API, with or without the web view.
 *
 * It ends when the run's `until` passes, when the server says nobody should
 * share now (a pause or rest), when the user presses "Stop for now", or when
 * the server refuses the sender. Every end is written to the session record and
 * announced to the page. Resuming always needs the app to be opened: a
 * `location` service cannot start from the background (05 §8.1).
 */
class LocationSessionService : Service() {
    private lateinit var kit: LocationKit
    private lateinit var fused: FusedLocationProviderClient
    private lateinit var callbackThread: HandlerThread

    /** Everything below runs on this thread, so none of it needs locks. */
    private val executor = Executors.newSingleThreadScheduledExecutor()

    private var sampling: Sampling? = null
    private var callback: LocationCallback? = null
    private var lastFix: QueuedFix? = null
    private var lastDeliveredMs = 0L
    private var failures = 0
    private var flushTask: ScheduledFuture<*>? = null
    private var flushDueMs = 0L
    private var untilTask: ScheduledFuture<*>? = null
    private var heartbeatTask: ScheduledFuture<*>? = null
    private var network: ConnectivityManager.NetworkCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        kit = LocationKit.of(this)
        fused = LocationServices.getFusedLocationProviderClient(this)
        callbackThread = HandlerThread("jetlag-location").also { it.start() }
        Channels.ensure(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A sticky restart after the process died has no intent.
        if (intent?.action == ACTION_STOP) {
            post { end(SessionRecord.STOPPED, "user") }
            return START_NOT_STICKY
        }
        if (!enterForeground()) return START_NOT_STICKY
        post { sync() }
        return START_STICKY
    }

    override fun onDestroy() {
        post { shutDown() }
        executor.shutdown()
        callbackThread.quitSafely()
        super.onDestroy()
    }

    /**
     * Shows the notification and takes the foreground. Fails when the system
     * refuses a `location` service now: the app is not on screen after a
     * restart of the process, or the permission is gone.
     */
    private fun enterForeground(): Boolean = try {
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        true
    } catch (e: Exception) {
        kit.sessions.update { it.copy(state = SessionRecord.STOPPED, reason = "rejected") }
        kit.announce()
        kit.scheduleBacklogFlush()
        stopSelf()
        false
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            packageManager.getLaunchIntentForPackage(packageName),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, LocationSessionService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, Channels.TRACKER)
            .setSmallIcon(R.drawable.ic_stat_jetlag)
            .setContentTitle(NativeText.plain(this, "native.location.service.title"))
            .setContentText(NativeText.plain(this, "native.location.service.text"))
            .setContentIntent(open)
            .addAction(0, NativeText.plain(this, "native.location.service.actionOpen"), open)
            .addAction(0, NativeText.plain(this, "native.location.service.actionStop"), stop)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    /** Runs on the executor. Work that arrives after the service has been destroyed is dropped. */
    private fun post(block: () -> Unit) {
        try {
            executor.execute(block)
        } catch (e: RejectedExecutionException) {
            // The service is gone.
        }
    }

    // -- the session (executor thread) -----------------------------------------

    /** Brings the service in line with the session record. */
    private fun sync() {
        val record = kit.sessions.load() ?: return finish()
        val now = System.currentTimeMillis()
        if (record.expired(now)) return end(SessionRecord.STOPPED, "until")
        val wanted = record.sampling
        if (wanted == null) {
            // A pause or rest: the service has nothing to do.
            return finish()
        }
        if (wanted != sampling) startSampling(wanted)
        untilTask?.cancel(false)
        untilTask = executor.schedule(
            { end(SessionRecord.STOPPED, "until") },
            (record.untilMs!! - now).coerceAtLeast(0),
            TimeUnit.MILLISECONDS,
        )
        if (heartbeatTask == null) {
            heartbeatTask = executor.scheduleWithFixedDelay({ heartbeat() }, HEARTBEAT_CHECK_S, HEARTBEAT_CHECK_S, TimeUnit.SECONDS)
        }
        watchNetwork()
        // Fixes from before a restart of the process are still waiting.
        if (kit.queue.size() > 0) scheduleFlush(0)
    }

    private fun startSampling(wanted: Sampling) {
        stopSampling()
        val request = LocationRequest.Builder(
            if (wanted.highAccuracy) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY,
            wanted.intervalMs,
        )
            .setMinUpdateIntervalMillis(wanted.intervalMs)
            .setMinUpdateDistanceMeters(wanted.minDistanceM)
            .setWaitForAccurateLocation(false)
            .build()
        val next = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                for (location in result.locations) post { onLocation(location) }
            }
        }
        try {
            fused.requestLocationUpdates(request, next, callbackThread.looper)
        } catch (e: SecurityException) {
            return end(SessionRecord.STOPPED, "rejected")
        }
        callback = next
        sampling = wanted
        lastDeliveredMs = System.currentTimeMillis()
    }

    private fun stopSampling() {
        callback?.let { fused.removeLocationUpdates(it) }
        callback = null
        sampling = null
    }

    /** Asks for one fix when the provider has sent none for the profile's heartbeat (a phone standing still). */
    private fun heartbeat() {
        val current = sampling ?: return
        if (System.currentTimeMillis() - lastDeliveredMs < current.heartbeatMs) return
        val request = CurrentLocationRequest.Builder()
            .setPriority(if (current.highAccuracy) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY)
            .setMaxUpdateAgeMillis(HEARTBEAT_MAX_AGE_MS)
            .setDurationMillis(HEARTBEAT_TIMEOUT_MS)
            .build()
        try {
            fused.getCurrentLocation(request, null).addOnSuccessListener { location ->
                if (location != null) post { onLocation(location) }
            }
        } catch (e: SecurityException) {
            end(SessionRecord.STOPPED, "rejected")
        }
    }

    private fun onLocation(location: android.location.Location) {
        val record = kit.sessions.load() ?: return finish()
        val now = System.currentTimeMillis()
        if (record.expired(now)) return end(SessionRecord.STOPPED, "until")
        if (sampling == null) return
        val capturedMs = if (location.time > 0) location.time else now
        val at = capturedMs + record.clockOffsetMs
        if (lastFix?.atMs == at) return
        val fix = QueuedFix(
            atMs = at,
            lat = location.latitude,
            lng = location.longitude,
            acc = if (location.hasAccuracy()) location.accuracy.toDouble() else UNKNOWN_ACCURACY_M,
            spd = if (location.hasSpeed()) location.speed.toDouble() else null,
            hdg = if (location.hasBearing()) location.bearing.toDouble() else null,
            alt = if (location.hasAltitude()) location.altitude else null,
            altAcc = if (location.hasVerticalAccuracy()) location.verticalAccuracyMeters.toDouble() else null,
            src = if (AppForeground.visible) "fg" else "bg",
        )
        val moving = Motion.isMoving(fix.spd, lastFix, fix)
        kit.queue.enqueue(fix)
        lastFix = fix
        lastDeliveredMs = now
        kit.sessions.update { it.copy(lastFixAtMs = at) }
        LocationEvents.onFix?.invoke(
            Fix(at = wireInstant(at), lat = fix.lat, lon = fix.lng, acc = fix.acc, speed = fix.spd, heading = fix.hdg),
        )
        scheduleFlush(FlushPolicy.delayAfterFix(moving))
    }

    private fun scheduleFlush(delayMs: Long) {
        val due = System.currentTimeMillis() + delayMs
        if (flushTask != null && flushDueMs <= due) return
        flushTask?.cancel(false)
        flushDueMs = due
        flushTask = executor.schedule({ flush() }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun flush() {
        flushTask = null
        when (val result = kit.uploader.flush()) {
            is FlushResult.Done -> {
                failures = 0
                if (!result.sharing) {
                    end(SessionRecord.PAUSED, "server")
                } else if (kit.queue.size() > 0) {
                    // More than one run's worth was waiting.
                    scheduleFlush(0)
                }
            }
            is FlushResult.Retry -> {
                failures++
                scheduleFlush(Backoff.delayMs(failures, result.afterMs, Random.nextDouble()))
            }
            FlushResult.Unauthorized, FlushResult.Forbidden, FlushResult.NoSession -> end(SessionRecord.STOPPED, "rejected")
        }
    }

    private fun watchNetwork() {
        if (network != null) return
        val manager = getSystemService(ConnectivityManager::class.java)
        val next = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                // "Immediately on reconnect" (05 §8.1).
                post {
                    failures = 0
                    if (kit.queue.size() > 0) scheduleFlush(0)
                }
            }
        }
        manager.registerDefaultNetworkCallback(next)
        network = next
    }

    /** Writes the end of the session, tells the page and leaves the foreground. */
    private fun end(state: String, reason: String) {
        kit.sessions.update { it.copy(state = state, reason = reason) }
        kit.announce()
        finish()
        kit.scheduleBacklogFlush()
    }

    private fun finish() {
        shutDown()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun shutDown() {
        stopSampling()
        flushTask?.cancel(false)
        flushTask = null
        untilTask?.cancel(false)
        untilTask = null
        heartbeatTask?.cancel(false)
        heartbeatTask = null
        network?.let { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) }
        network = null
    }

    companion object {
        const val ACTION_STOP = "dev.lcas.jetlagapp.location.STOP"
        private const val ACTION_SYNC = "dev.lcas.jetlagapp.location.SYNC"
        private const val NOTIFICATION_ID = 4101
        private const val HEARTBEAT_CHECK_S = 15L
        private const val HEARTBEAT_MAX_AGE_MS = 15_000L
        private const val HEARTBEAT_TIMEOUT_MS = 20_000L

        /** Used when the provider gives no accuracy; the server ignores fixes worse than 200 m. */
        private const val UNKNOWN_ACCURACY_M = 100.0

        /**
         * Starts the service, or tells a running one to read the session record
         * again. Must be called while the app is on screen.
         */
        fun sync(context: Context) {
            ContextCompat.startForegroundService(
                context,
                Intent(context, LocationSessionService::class.java).setAction(ACTION_SYNC),
            )
        }

        /** Tells a running service to read the record again. Does nothing from the background when it is not running. */
        fun nudge(context: Context) {
            try {
                context.startService(Intent(context, LocationSessionService::class.java).setAction(ACTION_SYNC))
            } catch (e: IllegalStateException) {
                // Not running and not allowed to start: the record is read at the next start.
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LocationSessionService::class.java))
        }
    }
}
