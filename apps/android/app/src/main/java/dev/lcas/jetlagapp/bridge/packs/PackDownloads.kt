package dev.lcas.jetlagapp.bridge.packs

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import dev.lcas.jetlagapp.bridge.PackManifest
import dev.lcas.jetlagapp.bridge.PackStatus
import dev.lcas.jetlagapp.bridge.PackStatusState
import dev.lcas.jetlagapp.bridge.PackStorage
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Resumable background downloads of offline map packs (05 §4.6.6) on
 * WorkManager.
 *
 * Every file is fetched in chunks with HTTP Range requests. A chunk that
 * arrives is checked against the hash in the pack manifest, written into the
 * file at its offset and recorded in `job.json`; a finished file is checked
 * against its own hash. When every file is in, the pack directory is swapped
 * into place. WorkManager restarts the worker after a kill, so a stop loses at
 * most the chunk in flight.
 *
 * The files of a pack are content-addressed, so a file that another complete
 * pack already holds (same name) is linked in instead of downloaded.
 */
class PackDownloads(private val context: Context) {
    private val store = PackStore(context)

    companion object {
        /** Bytes of the chunk in flight, per map version id. Memory only. */
        val inFlight = ConcurrentHashMap<String, Long>()

        /** Room to leave on the device beyond what the pack needs. */
        const val SPACE_MARGIN = 64L shl 20
    }

    fun download(manifest: PackManifest) {
        val id = manifest.mapVersionId
        if (!PackStore.isSafeName(id)) throw MediaException.notFound("bad map version id")
        // The URLs come from the web layer: only our own origins (05 §13 N1).
        NativeUrlPolicy.main.validate(manifest)

        val files = LinkedHashMap<String, PackJobFile>()
        for (entry in manifest.files) {
            val name = entry.path.substringAfterLast('/')
            if (!PackStore.isSafeName(name)) {
                throw MediaException.failed("bad pack file")
            }
            if (files.containsKey(name)) continue
            val chunk = entry.chunk
            val chunkBytes: Long
            val hashes: List<String>
            if (chunk != null) {
                if (chunk.bytes <= 0 || chunk.sha256.size.toLong() != (entry.bytes + chunk.bytes - 1) / chunk.bytes) {
                    throw MediaException.failed("bad chunk hashes")
                }
                chunkBytes = chunk.bytes
                hashes = chunk.sha256
            } else {
                chunkBytes = maxOf(entry.bytes, 1L)
                hashes = listOf(entry.sha256)
            }
            files[name] = PackJobFile(
                name = name, url = entry.url, sha256 = entry.sha256, bytes = entry.bytes,
                chunkBytes = chunkBytes, chunkHashes = hashes,
            )
        }
        if (files.isEmpty()) throw MediaException.failed("empty pack")

        val complete = store.completion(id)
        if (complete != null && files.values.all { f -> complete.files.any { it.name == f.name && it.bytes == f.bytes } }) {
            return
        }

        synchronized(PackStore.lock) {
            val existing = store.loadJob(id)
            val merged = files.values.map { file ->
                val kept = existing?.files?.firstOrNull { it.name == file.name && it.sha256 == file.sha256 && it.bytes == file.bytes }
                kept?.copy(url = file.url) ?: file
            }
            var job = PackJob(
                mapVersionId = id,
                expiresAt = manifest.expiresAt,
                files = merged,
                state = "queued",
                problemCode = null,
                attempts = emptyMap(),
            )
            store.stagingDirectory(id).mkdirs()
            job = linkReusableFiles(job)
            val needed = job.files.filter { !it.done }.sumOf { it.bytes - it.completedBytes }
            if (needed + SPACE_MARGIN > store.freeBytes()) {
                job = job.copy(state = "failed", problemCode = "pack.no_space")
            }
            store.saveJob(job)
            if (job.state != "failed") enqueue(id)
        }
    }

    /** Files another pack (or this one, when it grows) already holds are linked in. */
    private fun linkReusableFiles(job: PackJob): PackJob {
        val staging = store.stagingDirectory(job.mapVersionId)
        return job.copy(
            files = job.files.map { file ->
                if (file.done) return@map file
                val target = File(staging, file.name)
                if (target.isFile && target.length() == file.bytes) return@map file.copy(done = true)
                val source = store.reusableFile(file.name, file.bytes) ?: return@map file
                target.delete()
                val linked = runCatching { Files.createLink(target.toPath(), source.toPath()) }.isSuccess ||
                    runCatching { source.copyTo(target, overwrite = true) }.isSuccess
                if (linked) file.copy(done = true) else file
            },
        )
    }

    fun status(id: String): PackStatus {
        store.completion(id)?.let {
            return PackStatus(id, PackStatusState.Complete, it.totalBytes, it.totalBytes)
        }
        val job = store.loadJob(id) ?: return PackStatus(id, PackStatusState.Absent, 0, 0)
        val done = job.files.sumOf { it.completedBytes }
        val flying = inFlight[id] ?: 0L
        return PackStatus(
            mapVersionId = id,
            state = when (job.state) {
                "failed" -> PackStatusState.Failed
                "verifying" -> PackStatusState.Verifying
                "downloading" -> PackStatusState.Downloading
                else -> PackStatusState.Queued
            },
            bytesDownloaded = minOf(job.totalBytes, done + flying),
            totalBytes = job.totalBytes,
            problemCode = job.problemCode,
        )
    }

    fun remove(id: String) {
        if (!PackStore.isSafeName(id)) return
        WorkManager.getInstance(context).cancelUniqueWork(workName(id))
        synchronized(PackStore.lock) {
            inFlight.remove(id)
            store.deleteTree(store.directory(id))
            store.deleteTree(store.stagingDirectory(id))
            store.deleteTree(store.retiredDirectory(id))
        }
    }

    fun storage() = PackStorage(used = store.usedBytes(), free = store.freeBytes())

    /** Starts the worker for every download that was left unfinished, e.g. after an update. */
    fun resumeAll() {
        for (id in store.stagingIds()) {
            if (store.loadJob(id)?.state != "failed") enqueue(id)
        }
    }

    private fun enqueue(id: String) {
        val request = OneTimeWorkRequestBuilder<PackWorker>()
            .setInputData(workDataOf(PackWorker.KEY_ID to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
            .build()
        // KEEP: a worker that is queued or running already reads the job.
        WorkManager.getInstance(context).enqueueUniqueWork(workName(id), ExistingWorkPolicy.KEEP, request)
    }

    private fun workName(id: String) = "jetlag-pack-$id"
}
