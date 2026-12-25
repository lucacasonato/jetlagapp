package dev.lcas.jetlagapp.bridge.media

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection

/**
 * Runs the PUTs of one upload, one at a time: the thumbnail first, then the
 * file or its parts. Every finished step is written to the upload record, so a
 * kill loses at most the PUT in progress. WorkManager restarts the worker when
 * the process comes back and the network constraint holds.
 */
class UploadWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    companion object {
        const val KEY_MEDIA_ID = "mediaId"
        const val MAX_ATTEMPTS = 5
        private const val PROGRESS_EVENT_MS = 500L
    }

    private val library = MediaLibrary(applicationContext)
    private val store = UploadStore(applicationContext)
    @Volatile
    private var connection: HttpURLConnection? = null
    private var lastEvent = 0L

    override fun onStopped() {
        connection?.disconnect()
    }

    override fun doWork(): Result {
        val mediaId = inputData.getString(KEY_MEDIA_ID) ?: return Result.failure()
        while (true) {
            if (isStopped) return Result.retry()
            var record = store.load(mediaId) ?: return Result.failure()
            if (record.state == "failed") return Result.failure()
            if (record.isComplete) {
                record = record.copy(state = "uploaded", problemCode = null)
                store.save(record)
                store.notify(record)
                UploadStore.inFlight.remove(mediaId)
                return Result.success()
            }
            record = record.copy(state = "uploading")
            store.save(record)

            val step = nextStep(record) ?: run {
                fail(record, "plan.incomplete")
                return Result.failure()
            }
            val outcome = try {
                put(record, step)
            } catch (e: IOException) {
                Outcome.Retry("network")
            }
            UploadStore.inFlight.remove(mediaId)
            // The plan may have been replaced while the PUT ran.
            val current = store.load(mediaId) ?: return Result.failure()
            when (outcome) {
                is Outcome.Done -> {
                    val updated = step.applyTo(current, outcome.etag)
                    store.save(updated)
                    store.notify(updated)
                }
                is Outcome.Retry -> {
                    if (isStopped) return Result.retry()
                    val attempts = current.attempts + 1
                    if (attempts > MAX_ATTEMPTS) {
                        fail(current, outcome.code)
                        return Result.failure()
                    }
                    store.save(current.copy(attempts = attempts))
                    return Result.retry()
                }
                is Outcome.Failed -> {
                    fail(current, outcome.code)
                    return Result.failure()
                }
            }
        }
    }

    private fun fail(record: UploadRecord, code: String) {
        val failed = record.copy(state = "failed", problemCode = code)
        store.save(failed)
        store.notify(failed)
    }

    private sealed interface Outcome {
        class Done(val etag: String?) : Outcome
        class Retry(val code: String) : Outcome
        class Failed(val code: String) : Outcome
    }

    private sealed interface Step {
        val url: String
        val headers: Map<String, String>
        val file: File
        val offset: Long
        val length: Long
        fun applyTo(record: UploadRecord, etag: String?): UploadRecord
    }

    private class ThumbStep(override val url: String, override val headers: Map<String, String>, override val file: File) : Step {
        override val offset = 0L
        override val length = file.length()
        override fun applyTo(record: UploadRecord, etag: String?) = record.copy(thumbUploaded = true, attempts = 0)
    }

    private class SingleStep(override val url: String, override val headers: Map<String, String>, override val file: File) : Step {
        override val offset = 0L
        override val length = file.length()
        override fun applyTo(record: UploadRecord, etag: String?) = record.copy(state = "uploaded", attempts = 0)
    }

    private class PartStep(
        val n: Int,
        override val url: String,
        override val file: File,
        override val offset: Long,
        override val length: Long,
    ) : Step {
        override val headers: Map<String, String> = emptyMap()
        override fun applyTo(record: UploadRecord, etag: String?) = record.copy(
            completed = record.completed + (n to etag.orEmpty()),
            partURLs = record.partURLs - n,
            attempts = 0,
        )
    }

    private fun nextStep(record: UploadRecord): Step? {
        // The preview first, so seekers see it as early as possible.
        if (record.thumbUrl != null && !record.thumbUploaded) {
            return ThumbStep(record.thumbUrl, record.thumbHeaders, library.thumbFile(record.fileId))
        }
        val main = library.existingMainFile(record.fileId)
        if (record.singleUrl != null) return SingleStep(record.singleUrl, record.singleHeaders, main)
        for (n in 1..record.partCount) {
            if (record.completed.containsKey(n)) continue
            val url = record.partURLs[n] ?: continue
            val partSize = record.partSize ?: return null
            return PartStep(n, url, main, (n - 1) * partSize, record.partLength(n))
        }
        return null
    }

    private fun put(record: UploadRecord, step: Step): Outcome {
        // A record stored before the allow-list existed is checked again.
        val http = try {
            NativeUrlPolicy.main.open(step.url)
        } catch (e: MediaException) {
            return Outcome.Failed("url.not_allowed")
        }
        connection = http
        try {
            http.requestMethod = "PUT"
            http.doOutput = true
            http.connectTimeout = 15_000
            http.readTimeout = 60_000
            http.setFixedLengthStreamingMode(step.length)
            // The signature covers these, so they go out exactly as given.
            for ((name, value) in step.headers) http.setRequestProperty(name, value)

            RandomAccessFile(step.file, "r").use { input ->
                input.seek(step.offset)
                http.outputStream.use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var left = step.length
                    var sent = 0L
                    while (left > 0) {
                        if (isStopped) return Outcome.Retry("stopped")
                        val n = input.read(buffer, 0, minOf(buffer.size.toLong(), left).toInt())
                        if (n < 0) break
                        output.write(buffer, 0, n)
                        left -= n
                        sent += n
                        UploadStore.inFlight[record.mediaId] = sent
                        progress(record)
                    }
                    if (left > 0) return Outcome.Failed("file.read")
                }
            }
            val status = http.responseCode
            val etag = http.getHeaderField("ETag")
            // Drain the body so the connection can be reused.
            (if (status in 200..299) http.inputStream else http.errorStream)?.use { it.readBytes() }
            return when {
                status in 200..299 -> {
                    if (step is PartStep && etag == null) Outcome.Failed("etag.missing") else Outcome.Done(etag)
                }
                // Redirects are not followed (05 §13 N1).
                status in 300..399 -> Outcome.Failed("url.redirect")
                status >= 500 -> Outcome.Retry("http.$status")
                else -> Outcome.Failed("http.$status")
            }
        } finally {
            http.disconnect()
            connection = null
        }
    }

    private fun progress(record: UploadRecord) {
        val now = System.nanoTime() / 1_000_000
        if (now - lastEvent < PROGRESS_EVENT_MS) return
        lastEvent = now
        store.load(record.mediaId)?.let { store.notify(it) }
    }
}
