package dev.lcas.jetlagapp.bridge.courier

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.io.IOException
import java.net.HttpURLConnection
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import org.json.JSONObject

/**
 * Sends one handed-over request. The network constraint holds it until there
 * is a connection; a transient failure is retried by WorkManager with backoff
 * until `notAfter` or the attempt limit, and then the courier leaves the
 * request to the web layer.
 */
class CourierWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    companion object {
        const val KEY_ID = "id"
        const val MAX_ATTEMPTS = 6
        private val TRANSIENT = setOf(408, 429)
    }

    private val store = CourierStore(applicationContext)
    @Volatile
    private var connection: HttpURLConnection? = null

    override fun onStopped() {
        connection?.disconnect()
    }

    override fun doWork(): Result {
        val id = inputData.getString(KEY_ID) ?: return Result.failure()
        var record = store.load(id) ?: return Result.failure()
        if (record.state == "delivered" || record.state == "failed") return Result.success()

        val limit = runCatching { Instant.parse(record.notAfter) }.getOrNull()
        if (limit == null || Instant.now().isAfter(limit)) {
            store.fail(record, CourierStore.UNDELIVERED)
            return Result.success()
        }
        val body = store.bodyFile(id).takeIf { it.isFile }?.readBytes() ?: run {
            store.fail(record, CourierStore.UNDELIVERED)
            return Result.success()
        }
        record = record.copy(state = "sent")
        store.save(record)

        // A record stored before this route list existed is checked again.
        val url = CourierRules.url(BuildConfig.JETLAG_API_HOST, record.path, NativeUrlPolicy.main)
        val http = try {
            NativeUrlPolicy.main.open(url ?: throw MediaException.failed("path not allowed"))
        } catch (e: MediaException) {
            store.fail(record, CourierStore.UNDELIVERED)
            return Result.success()
        } catch (e: IOException) {
            store.fail(record, CourierStore.UNDELIVERED)
            return Result.success()
        }
        connection = http
        try {
            http.requestMethod = "POST"
            http.doOutput = true
            http.connectTimeout = 15_000
            http.readTimeout = 60_000
            http.setFixedLengthStreamingMode(body.size)
            for ((name, value) in record.headers) http.setRequestProperty(name, value)
            http.outputStream.use { it.write(body) }

            val status = http.responseCode
            val text = (if (status in 200..299) http.inputStream else http.errorStream)?.use { it.readBytes().take(16 * 1024).toByteArray().decodeToString() }.orEmpty()
            val json = runCatching { JSONObject(text) }.getOrNull()
            val problemCode = json?.optString("code")?.takeIf { it.isNotEmpty() }

            if (status in 200..299) {
                if (json?.optBoolean("accepted", true) == false) {
                    store.fail(record, problemCode ?: "request.rejected")
                } else {
                    store.deliver(record, receivedAt(json?.optString("receivedAt"), http))
                }
                return Result.success()
            }
            if (status == 401) {
                // The token ran out: the web layer can refresh it, the courier can't.
                store.fail(record, CourierStore.UNDELIVERED)
                return Result.success()
            }
            if (status >= 500 || status in TRANSIENT || problemCode == "idempotency.in_progress") {
                return retryOrGiveUp(record)
            }
            // The server judged it and said no.
            store.fail(record, problemCode ?: "http.$status")
            return Result.success()
        } catch (e: IOException) {
            return if (isStopped) Result.retry() else retryOrGiveUp(record)
        } finally {
            http.disconnect()
            connection = null
        }
    }

    private fun retryOrGiveUp(record: CourierRecord): Result {
        val attempts = record.attempts + 1
        val limit = runCatching { Instant.parse(record.notAfter) }.getOrNull()
        if (attempts >= MAX_ATTEMPTS || limit == null || Instant.now().isAfter(limit)) {
            store.fail(record, CourierStore.UNDELIVERED)
            return Result.success()
        }
        store.save(record.copy(state = "queued", attempts = attempts))
        return Result.retry()
    }

    /** The server's receipt time in the wire form (UTC, three fractional digits), else the HTTP Date. */
    private fun receivedAt(fromBody: String?, http: HttpURLConnection): String {
        val parsed = fromBody?.takeIf { it.isNotEmpty() }?.let { runCatching { Instant.parse(it) }.getOrNull() }
            ?: http.getHeaderField("Date")?.let { runCatching { Instant.from(DateTimeFormatter.RFC_1123_DATE_TIME.parse(it)) }.getOrNull() }
            ?: Instant.now()
        return DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
            .withZone(java.time.ZoneOffset.UTC)
            .format(parsed.truncatedTo(ChronoUnit.MILLIS))
    }
}
