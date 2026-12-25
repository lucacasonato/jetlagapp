package dev.lcas.jetlagapp.bridge.packs

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.security.MessageDigest

/**
 * Downloads the chunks of one pack, one at a time, in file order. Every
 * finished chunk is written to `job.json`, so a kill or a stop by the system
 * loses at most the chunk in flight. WorkManager restarts the worker when the
 * process comes back and the network constraint holds.
 */
class PackWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    companion object {
        const val KEY_ID = "mapVersionId"
        const val MAX_ATTEMPTS = 5
    }

    private val store = PackStore(applicationContext)
    @Volatile
    private var connection: HttpURLConnection? = null

    override fun onStopped() {
        connection?.disconnect()
    }

    private sealed interface Outcome {
        class Done(val data: ByteArray) : Outcome
        class Retry(val code: String) : Outcome
        class Failed(val code: String) : Outcome
    }

    override fun doWork(): Result {
        val id = inputData.getString(KEY_ID) ?: return Result.failure()
        try {
            while (true) {
                if (isStopped) return Result.retry()
                val job = store.loadJob(id) ?: return Result.success()
                if (job.state == "failed") return Result.success()

                // Files whose chunks are all in are checked and put in place first.
                val whole = job.files.indexOfFirst { !it.done && it.completedChunks.toSet().size == it.chunkCount }
                if (whole >= 0) {
                    if (!finishFile(id, job.files[whole].name)) return Result.success()
                    continue
                }
                val file = job.files.firstOrNull { !it.done }
                if (file == null) {
                    complete(id, job)
                    return Result.success()
                }
                val chunk = (0 until file.chunkCount).first { it !in file.completedChunks }
                store.updateJob(id) { it.copy(state = "downloading") }
                val key = "${file.name}|$chunk"

                when (val outcome = fetch(id, file, chunk)) {
                    is Outcome.Done -> {
                        if (!write(id, file, chunk, outcome.data)) return fail(id, "pack.write")
                    }
                    is Outcome.Retry -> {
                        if (isStopped) return Result.retry()
                        val used = store.loadJob(id)?.attempts?.get(key) ?: 0
                        if (used >= MAX_ATTEMPTS) return fail(id, outcome.code)
                        store.updateJob(id) { it.copy(attempts = it.attempts + (key to used + 1)) }
                        return Result.retry()
                    }
                    is Outcome.Failed -> return fail(id, outcome.code)
                }
            }
        } finally {
            PackDownloads.inFlight.remove(id)
        }
    }

    private fun fail(id: String, code: String): Result {
        store.updateJob(id) { it.copy(state = "failed", problemCode = code) }
        return Result.success()
    }

    /** Downloads one chunk and checks it against its hash. */
    private fun fetch(id: String, file: PackJobFile, chunk: Int): Outcome {
        val length = file.lengthOf(chunk)
        // A job stored before the allow-list existed is checked again.
        val http = try {
            NativeUrlPolicy.main.open(file.url)
        } catch (e: MediaException) {
            return Outcome.Failed("url.not_allowed")
        } catch (e: IOException) {
            return Outcome.Failed("pack.bad_url")
        }
        connection = http
        try {
            http.connectTimeout = 15_000
            http.readTimeout = 60_000
            val ranged = file.chunkCount > 1 || file.chunkBytes < file.bytes
            if (ranged) {
                val start = file.offsetOf(chunk)
                http.setRequestProperty("Range", "bytes=$start-${start + length - 1}")
            }
            val status = http.responseCode
            when {
                // Redirects are not followed (05 §13 N1).
                status in 300..399 -> return Outcome.Failed("url.redirect")
                status in listOf(401, 403, 410) -> return Outcome.Failed("pack.url_expired")
                status == 404 || status == 416 -> return Outcome.Failed("http.$status")
                // A server that ignores Range sends the whole file: not a chunk.
                status == 200 && ranged -> return Outcome.Retry("http.200")
                status >= 500 -> return Outcome.Retry("http.$status")
                status !in 200..299 -> return Outcome.Failed("http.$status")
            }
            val data = ByteArray(length.toInt())
            var got = 0
            http.inputStream.use { input ->
                while (got < data.size) {
                    if (isStopped) return Outcome.Retry("stopped")
                    val n = input.read(data, got, data.size - got)
                    if (n < 0) break
                    got += n
                    PackDownloads.inFlight[id] = got.toLong()
                }
            }
            if (got != data.size) return Outcome.Retry("network")
            val hash = MessageDigest.getInstance("SHA-256").digest(data).toHex()
            // A chunk that does not match is fetched again; a server that keeps sending one is a bad pack.
            return if (hash == file.chunkHashes[chunk]) Outcome.Done(data) else Outcome.Retry("pack.corrupt")
        } catch (e: IOException) {
            // Only codes, never URLs: presigned URLs are secrets.
            return Outcome.Retry("network")
        } finally {
            http.disconnect()
            connection = null
            PackDownloads.inFlight.remove(id)
        }
    }

    private fun write(id: String, file: PackJobFile, chunk: Int, data: ByteArray): Boolean {
        return try {
            val staging = store.stagingDirectory(id)
            RandomAccessFile(File(staging, "${file.name}.part"), "rw").use { raf ->
                raf.seek(file.offsetOf(chunk))
                raf.write(data)
                raf.fd.sync()
            }
            store.updateJob(id) { job ->
                job.copy(
                    files = job.files.map {
                        if (it.name == file.name && chunk !in it.completedChunks) it.copy(completedChunks = it.completedChunks + chunk) else it
                    },
                    attempts = job.attempts - "${file.name}|$chunk",
                )
            }
            true
        } catch (e: IOException) {
            false
        }
    }

    /** Checks a file whose chunks are all in against its own hash and puts it in place. */
    private fun finishFile(id: String, name: String): Boolean {
        val job = store.loadJob(id) ?: return false
        val file = job.files.first { it.name == name }
        val staging = store.stagingDirectory(id)
        val part = File(staging, "$name.part")
        store.updateJob(id) { it.copy(state = "verifying") }
        // A single chunk is the whole file and was checked as one.
        val sound = file.chunkCount == 1 || sha256(part) == file.sha256
        if (!sound) {
            part.delete()
            store.updateJob(id) { j ->
                j.copy(files = j.files.map { if (it.name == name) it.copy(completedChunks = emptyList()) else it })
            }
            fail(id, "pack.corrupt")
            return false
        }
        val target = File(staging, name)
        target.delete()
        if (!part.renameTo(target)) {
            fail(id, "pack.write")
            return false
        }
        store.updateJob(id) { j ->
            j.copy(files = j.files.map { if (it.name == name) it.copy(done = true, completedChunks = emptyList()) else it })
        }
        return true
    }

    /** Swaps the finished directory into place. */
    private fun complete(id: String, job: PackJob) {
        val staging = store.stagingDirectory(id)
        val completion = PackCompletion(job.files.map { PackCompletion.Entry(it.name, it.bytes) })
        synchronized(PackStore.lock) {
            File(staging, "complete.json").writeText(PackStore.json.encodeToString(PackCompletion.serializer(), completion))
            File(staging, "job.json").delete()
            val final = store.directory(id)
            val retired = store.retiredDirectory(id)
            store.deleteTree(retired)
            if (final.exists() && !final.renameTo(retired)) {
                store.saveJob(job.copy(state = "failed", problemCode = "pack.write"))
                return
            }
            if (!staging.renameTo(final)) {
                store.saveJob(job.copy(state = "failed", problemCode = "pack.write"))
                return
            }
            store.deleteTree(retired)
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(1 shl 20)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return digest.digest().toHex()
    }
}

internal fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
