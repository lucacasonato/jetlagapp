package dev.lcas.jetlagapp.bridge.location

import java.io.IOException

/** What one run of [LocationUploader.flush] ended with. */
sealed interface FlushResult {
    /** Every batch that was tried got an answer. `sharing: false` means the server wants no more positions now. */
    data class Done(val sent: Int, val sharing: Boolean) : FlushResult

    /** Try again, after `afterMs` at the earliest if given. */
    data class Retry(val afterMs: Long?) : FlushResult

    /** The server does not know the token (401). The queue is kept. */
    data object Unauthorized : FlushResult

    /** The sender is not a player of this game (403). The queue was cleared. */
    data object Forbidden : FlushResult

    /** There is no session, or its upload address is not allowed. */
    data object NoSession : FlushResult
}

/**
 * Sends the queue to the API in batches of up to 120 fixes, oldest first
 * (05 §8.1). Fixes leave the queue only after the server has answered for
 * them, so a failure or a kill repeats a batch rather than losing it. The
 * server keeps one row per capture time, so a repeat is harmless.
 */
class LocationUploader(
    private val queue: FixQueue,
    private val sessions: SessionStore,
    private val http: HttpPost,
    private val apiHost: String,
    private val battery: () -> WireBattery?,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    fun flush(maxBatches: Int = 20): FlushResult = synchronized(LOCK) {
        var sent = 0
        var sharing = true
        repeat(maxBatches) {
            val session = sessions.load() ?: return FlushResult.NoSession
            if (!UploadTarget.allows(session.uploadUrl, session.gameId, apiHost)) return FlushResult.NoSession
            val batch = queue.nextBatch()
            if (batch.isEmpty()) return FlushResult.Done(sent, sharing)

            val body = BatchBody.gzip(BatchBody.encode(session.batchSeq, batch.map { it.fix }, battery()))
            val reply = try {
                http.post(
                    session.uploadUrl,
                    mapOf(
                        "authorization" to "Bearer ${session.uploadToken}",
                        "content-type" to "application/json",
                        "content-encoding" to "gzip",
                    ),
                    body,
                )
            } catch (e: IOException) {
                return FlushResult.Retry(null)
            }
            when (val outcome = Classify.response(reply.status, reply.body, reply.retryAfter)) {
                is UploadOutcome.Accepted -> {
                    queue.acknowledge(batch)
                    sessions.update { it.copy(lastUploadAtMs = nowMs(), batchSeq = it.batchSeq + 1) }
                    sent += batch.size
                    if (!outcome.sharing) sharing = false
                }
                is UploadOutcome.Retry -> return FlushResult.Retry(outcome.afterMs)
                UploadOutcome.Invalid -> {
                    // No retry can fix this batch, and it must not block the ones behind it.
                    queue.acknowledge(batch)
                }
                UploadOutcome.Unauthorized -> return FlushResult.Unauthorized
                UploadOutcome.Forbidden -> {
                    queue.clear()
                    return FlushResult.Forbidden
                }
            }
        }
        FlushResult.Done(sent, sharing)
    }

    private companion object {
        /** The service and the backlog worker share one queue. */
        val LOCK = Any()
    }
}
