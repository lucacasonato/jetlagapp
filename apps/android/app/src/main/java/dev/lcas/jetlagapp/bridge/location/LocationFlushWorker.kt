package dev.lcas.jetlagapp.bridge.location

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * Sends the queue when the service is not running (it ended, the system did
 * not let it restart, or the process died with fixes waiting). The network
 * constraint holds it until there is a connection (05 §8.1, "WorkManager
 * flushes the backlog").
 */
class LocationFlushWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val kit = LocationKit.of(applicationContext)
        return when (kit.uploader.flush()) {
            is FlushResult.Retry -> if (runAttemptCount < MAX_ATTEMPTS) Result.retry() else Result.success()
            is FlushResult.Done, FlushResult.Unauthorized, FlushResult.Forbidden, FlushResult.NoSession -> {
                // A finished session keeps its token only while fixes wait for it.
                val record = kit.sessions.load()
                if (record != null && record.state != SessionRecord.RUNNING && kit.queue.size() == 0) {
                    kit.sessions.update { it.copy(uploadToken = "") }
                }
                Result.success()
            }
        }
    }

    private companion object {
        const val MAX_ATTEMPTS = 8
    }
}
