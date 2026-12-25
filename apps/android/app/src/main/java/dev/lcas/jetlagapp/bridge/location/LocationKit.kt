package dev.lcas.jetlagapp.bridge.location

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Bundle
import android.os.PowerManager
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.Fix
import dev.lcas.jetlagapp.bridge.LocationSessionStatus
import dev.lcas.jetlagapp.bridge.LocationSessionStatusBattery
import dev.lcas.jetlagapp.bridge.LocationSessionStatusState
import java.util.concurrent.TimeUnit

/** Whether any activity of the app is on screen. Fixes are tagged `fg` or `bg` from it. */
object AppForeground : Application.ActivityLifecycleCallbacks {
    @Volatile
    private var started = 0

    val visible: Boolean get() = started > 0

    override fun onActivityStarted(activity: Activity) {
        started++
    }

    override fun onActivityStopped(activity: Activity) {
        started = (started - 1).coerceAtLeast(0)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}

/** Where the page listens, if it is alive. The session runs without it. */
object LocationEvents {
    @Volatile
    var onFix: ((Fix) -> Unit)? = null

    @Volatile
    var onStatus: ((LocationSessionStatus) -> Unit)? = null
}

/** The pieces of a location session that the plugin, the service and the backlog worker share. */
class LocationKit private constructor(context: Context) {
    private val app = context.applicationContext
    val sessions: SessionStore = PrefsSessionStore(app)
    val queue = FixQueue(SqliteFixStore(app))
    val uploader = LocationUploader(queue, sessions, UrlConnectionPost, BuildConfig.JETLAG_API_HOST, { battery()?.first })

    /** Battery for the upload and for the status. `second` is the power saver. */
    private fun battery(): Pair<WireBattery, Boolean>? {
        val intent = app.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        if (level < 0 || scale <= 0) return null
        val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
        val saver = app.getSystemService(PowerManager::class.java)?.isPowerSaveMode == true
        return WireBattery((level.toDouble() / scale).coerceIn(0.0, 1.0), plugged) to saver
    }

    fun status(): LocationSessionStatus {
        val record = sessions.load() ?: return LocationSessionStatus(
            state = LocationSessionStatusState.Idle,
            profile = null,
            lastFixAt = null,
            lastUploadAt = null,
            queued = queue.size().toLong(),
            battery = null,
        )
        val battery = battery()?.let { (b, saver) -> LocationSessionStatusBattery(b.level, saver) }
        return record.toStatus(queue.size(), battery)
    }

    /** Tells the page, when it listens. */
    fun announce() {
        LocationEvents.onStatus?.invoke(status())
    }

    /** Sends what is queued once there is a network, also when the service is not running. */
    fun scheduleBacklogFlush() {
        if (queue.size() == 0) return
        val work = OneTimeWorkRequestBuilder<LocationFlushWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(app).enqueueUniqueWork(FLUSH_WORK, ExistingWorkPolicy.KEEP, work)
    }

    companion object {
        const val FLUSH_WORK = "jetlag-location-flush"

        @Volatile
        private var instance: LocationKit? = null

        fun of(context: Context): LocationKit =
            instance ?: synchronized(this) { instance ?: LocationKit(context).also { instance = it } }
    }
}
