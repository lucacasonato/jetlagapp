package dev.lcas.jetlagapp.bridge.courier

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.CourierRequest
import dev.lcas.jetlagapp.bridge.CourierRequestMethod
import dev.lcas.jetlagapp.bridge.CourierStatus
import dev.lcas.jetlagapp.bridge.CourierStatusDelivered
import dev.lcas.jetlagapp.bridge.CourierStatusFailed
import dev.lcas.jetlagapp.bridge.CourierStatusQueued
import dev.lcas.jetlagapp.bridge.CourierStatusSent
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.io.File
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * What the courier will send (05 §1.7): only already-built requests to the
 * app's own API, only on a short list of paths, with a short list of headers.
 * The web layer is trusted to build requests, not to aim them.
 */
object CourierRules {
    private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
    // `/v1/games/{id}/courier/intents` is the route a courier token is accepted
    // on (`/intents` answers it with 403). Scheme, host and port are
    // `NativeUrlPolicy`'s to judge; the path has no query string.
    private val PATH = Regex("^/v1/(?:games/[A-Za-z0-9_-]{1,64}/courier/intents|media/[A-Za-z0-9_-]{1,64}/complete)$")

    /** Request headers the web layer may set. Lower case. */
    val ALLOWED_HEADERS = setOf(
        "authorization", "content-type", "idempotency-key", "traceparent", "x-client", "accept-language",
    )
    const val MAX_BODY_BYTES = 64 * 1024
    const val MAX_PENDING = 50

    fun isId(text: String) = ID.matches(text)

    fun isAllowedPath(path: String) = PATH.matches(path)

    /**
     * The URL to send a request to: the API host plus the path, when the path is
     * on the list and the URL passes the native allow-list. Null otherwise.
     */
    fun url(apiHost: String, path: String, policy: NativeUrlPolicy): String? =
        "https://$apiHost$path".takeIf { isAllowedPath(path) && policy.allows(it) }

    /** Drops what is not allowed; null when the request must be refused. */
    fun headers(given: Map<String, String>, id: String): Map<String, String>? {
        val out = HashMap<String, String>()
        for ((name, value) in given) {
            val lower = name.lowercase()
            if (lower !in ALLOWED_HEADERS || value.contains('\n') || value.contains('\r')) return null
            out[lower] = value
        }
        // The key is the request id: the same key as the outbox's own send.
        return out.takeIf { it["idempotency-key"] == id }
    }
}

/**
 * What the courier remembers about one request. Stored in `<id>.json` after
 * every change, so the outcome survives a kill and is there when the web layer
 * asks on the next resume.
 */
@Serializable
data class CourierRecord(
    val id: String,
    val path: String,
    val headers: Map<String, String>,
    val notAfter: String,
    /** `queued`, `sent`, `delivered` or `failed`. */
    val state: String = "queued",
    val receivedAt: String? = null,
    val problemCode: String? = null,
    val attempts: Int = 0,
    /** Epoch milliseconds, for pruning only. */
    val finishedAtMs: Long? = null,
)

/** Courier state on disk, shared by the plugin and the workers. */
class CourierStore(context: Context) {
    private val directory = File(context.applicationContext.filesDir, "jetlag-courier").also { it.mkdirs() }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val lock = Any()

        /** Called on any thread when a request is delivered or has failed. */
        @Volatile
        var onDelivered: ((id: String, receivedAt: String) -> Unit)? = null

        @Volatile
        var onFailed: ((id: String, problemCode: String) -> Unit)? = null

        /** The problem code for a request that was never judged (see `COURIER_UNDELIVERED`). */
        const val UNDELIVERED = "courier.undelivered"
        const val KEEP_FINISHED_MS = 48L * 3600 * 1000
    }

    fun bodyFile(id: String) = File(directory, "$id.body")
    private fun recordFile(id: String) = File(directory, "$id.json")

    fun load(id: String): CourierRecord? = synchronized(lock) {
        if (!CourierRules.isId(id)) return null
        val file = recordFile(id)
        if (!file.isFile) return null
        runCatching { json.decodeFromString<CourierRecord>(file.readText()) }.getOrNull()
    }

    fun save(record: CourierRecord) = synchronized(lock) {
        val file = recordFile(record.id)
        val temp = File(file.path + ".tmp")
        temp.writeText(json.encodeToString(record))
        temp.renameTo(file)
    }

    fun all(): List<CourierRecord> = synchronized(lock) {
        directory.listFiles { f -> f.name.endsWith(".json") }
            ?.mapNotNull { load(it.name.removeSuffix(".json")) } ?: emptyList()
    }

    fun prune() = synchronized(lock) {
        val now = System.currentTimeMillis()
        for (record in all()) {
            val finished = record.finishedAtMs ?: continue
            if (now - finished > KEEP_FINISHED_MS) {
                recordFile(record.id).delete()
                bodyFile(record.id).delete()
            }
        }
    }

    /** Records the outcome and tells the web layer, if it is listening. */
    fun deliver(record: CourierRecord, receivedAt: String) {
        save(record.copy(state = "delivered", receivedAt = receivedAt, finishedAtMs = System.currentTimeMillis()))
        bodyFile(record.id).delete()
        onDelivered?.invoke(record.id, receivedAt)
    }

    fun fail(record: CourierRecord, code: String) {
        save(record.copy(state = "failed", problemCode = code, finishedAtMs = System.currentTimeMillis()))
        bodyFile(record.id).delete()
        onFailed?.invoke(record.id, code)
    }
}

/**
 * The deadline courier (05 §4.6.4). The web layer hands over an already-built
 * request with its `Idempotency-Key`; WorkManager delivers it with a network
 * constraint while the web view is suspended, and the outcome is kept until
 * the web layer reads it. The outbox settles from the result, so the server
 * sees one intent however many times it was sent.
 */
class Courier(private val context: Context) {
    private val store = CourierStore(context)

    init {
        store.prune()
    }

    fun enqueue(request: CourierRequest) {
        synchronized(Courier::class.java) { enqueueLocked(request) }
    }

    private fun enqueueLocked(request: CourierRequest) {
        if (!CourierRules.isId(request.id)) throw MediaException.failed("bad request id")
        if (request.method != CourierRequestMethod.POST || !CourierRules.isAllowedPath(request.path)) {
            throw MediaException.failed("path not allowed")
        }
        val headers = CourierRules.headers(request.headers, request.id) ?: throw MediaException.failed("headers not allowed")
        val body = (request.body ?: "").toByteArray()
        if (body.size > CourierRules.MAX_BODY_BYTES) throw MediaException.failed("body too large")
        if (BuildConfig.JETLAG_API_HOST.isEmpty()) throw MediaException.unsupported("no api host configured")
        if (CourierRules.url(BuildConfig.JETLAG_API_HOST, request.path, NativeUrlPolicy.main) == null) {
            throw MediaException.failed("path not allowed")
        }
        val notAfter = runCatching { Instant.parse(request.notAfter) }.getOrNull() ?: throw MediaException.failed("bad notAfter")

        val existing = store.load(request.id)
        if (existing != null && !(existing.state == "failed" && existing.problemCode == CourierStore.UNDELIVERED)) {
            // The web layer asked twice: the first one stands.
            return
        }
        if (store.all().count { it.state == "queued" || it.state == "sent" } >= CourierRules.MAX_PENDING) {
            throw MediaException.busy("courier is full")
        }
        val record = CourierRecord(id = request.id, path = request.path, headers = headers, notAfter = request.notAfter)
        if (Instant.now().isAfter(notAfter)) {
            // Too late to start: the web layer sends it.
            store.save(record.copy(state = "failed", problemCode = CourierStore.UNDELIVERED, finishedAtMs = System.currentTimeMillis()))
            return
        }
        store.bodyFile(record.id).writeBytes(body)
        store.save(record)
        val work = OneTimeWorkRequestBuilder<CourierWorker>()
            .setInputData(workDataOf(CourierWorker.KEY_ID to record.id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(workName(record.id), ExistingWorkPolicy.REPLACE, work)
    }

    fun statuses(ids: List<String>): List<CourierStatus> = ids.mapNotNull { id ->
        var record = store.load(id) ?: return@mapNotNull null
        if (record.state == "queued" || record.state == "sent") {
            val limit = runCatching { Instant.parse(record.notAfter) }.getOrNull()
            if (limit != null && Instant.now().isAfter(limit)) {
                // Nobody wakes the courier at `notAfter`: it notices here.
                WorkManager.getInstance(context).cancelUniqueWork(workName(id))
                store.fail(record, CourierStore.UNDELIVERED)
                record = store.load(id) ?: return@mapNotNull null
            }
        }
        when (record.state) {
            "delivered" -> CourierStatus.Delivered(CourierStatusDelivered(id, record.receivedAt.orEmpty()))
            "failed" -> CourierStatus.Failed(CourierStatusFailed(id, record.problemCode ?: CourierStore.UNDELIVERED))
            "sent" -> CourierStatus.Sent(CourierStatusSent(id))
            else -> CourierStatus.Queued(CourierStatusQueued(id))
        }
    }

    private fun workName(id: String) = "jetlag-courier-$id"
}

/** The courier's answer to `status`, as the web layer's schema expects it. */
@Serializable
data class CourierStatuses(val statuses: List<CourierStatus>)
