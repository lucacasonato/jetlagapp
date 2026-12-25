package dev.lcas.jetlagapp.bridge.media

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import dev.lcas.jetlagapp.bridge.MediaFile
import dev.lcas.jetlagapp.bridge.MultipartPlan
import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import dev.lcas.jetlagapp.bridge.MultipartPlanUpload
import dev.lcas.jetlagapp.bridge.UploadStatus
import dev.lcas.jetlagapp.bridge.UploadStatusCompletedPartsItem
import dev.lcas.jetlagapp.bridge.UploadStatusState
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * What is known about one media upload. Stored in `uploads/<mediaId>.json`
 * after every change, so the state survives a kill and a relaunch.
 */
@Serializable
data class UploadRecord(
    val mediaId: String,
    val fileId: String,
    val bytes: Long,
    /** `queued`, `uploading`, `uploaded` or `failed`. */
    val state: String = "queued",
    val problemCode: String? = null,
    val thumbUploaded: Boolean = false,
    val thumbUrl: String? = null,
    val thumbHeaders: Map<String, String> = emptyMap(),
    val singleUrl: String? = null,
    val singleHeaders: Map<String, String> = emptyMap(),
    val partSize: Long? = null,
    /** Presigned URL per part number that still has to go up. */
    val partURLs: Map<Int, String> = emptyMap(),
    /** ETag per part number the bucket has. */
    val completed: Map<Int, String> = emptyMap(),
    /** Retries used since the last plan, for network and server errors. */
    val attempts: Int = 0,
) {
    val partCount: Int
        get() = partSize?.takeIf { it > 0 }?.let { ((bytes + it - 1) / it).toInt() } ?: 0

    fun partLength(n: Int): Long {
        val size = partSize ?: return 0
        return maxOf(0L, minOf(size, bytes - (n - 1) * size))
    }

    val isComplete: Boolean
        get() {
            val thumbDone = thumbUrl == null || thumbUploaded
            if (singleUrl != null) return thumbDone && state == "uploaded"
            return thumbDone && partCount > 0 && (1..partCount).all { completed.containsKey(it) }
        }
}

/** Upload state on disk, shared by the plugin and the workers. */
class UploadStore(context: Context) {
    private val library = MediaLibrary(context)

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val lock = Any()

        /** Bytes of the PUT in progress, per media id. Memory only. */
        val inFlight = ConcurrentHashMap<String, Long>()

        /** Called on any thread when an upload changes. */
        @Volatile
        var onChange: ((UploadStatus) -> Unit)? = null
    }

    fun load(mediaId: String): UploadRecord? = synchronized(lock) {
        val file = library.uploadRecordFile(mediaId)
        if (!file.exists()) return null
        runCatching { json.decodeFromString<UploadRecord>(file.readText()) }.getOrNull()
    }

    fun save(record: UploadRecord) = synchronized(lock) {
        library.uploadsDirectory.mkdirs()
        val file = library.uploadRecordFile(record.mediaId)
        val temp = java.io.File(file.path + ".tmp")
        temp.writeText(json.encodeToString(record))
        temp.renameTo(file)
    }

    fun all(): List<UploadRecord> = synchronized(lock) {
        library.uploadsDirectory.listFiles { f -> f.name.endsWith(".json") }
            ?.mapNotNull { load(it.name.removeSuffix(".json")) } ?: emptyList()
    }

    fun delete(mediaId: String) = synchronized(lock) {
        library.uploadRecordFile(mediaId).delete()
        Unit
    }

    fun status(record: UploadRecord): UploadStatus {
        val done = record.completed.keys.sumOf { record.partLength(it) }
        val single = if (record.state == "uploaded" && record.singleUrl != null) record.bytes else 0L
        val flying = if (record.state == "uploaded") 0L else inFlight[record.mediaId] ?: 0L
        return UploadStatus(
            mediaId = record.mediaId,
            state = when (record.state) {
                "queued" -> UploadStatusState.Queued
                "uploading" -> UploadStatusState.Uploading
                "uploaded" -> UploadStatusState.Uploaded
                else -> UploadStatusState.Failed
            },
            bytesSent = minOf(record.bytes, done + single + flying),
            thumbUploaded = record.thumbUploaded,
            completedParts = record.completed.toSortedMap()
                .map { UploadStatusCompletedPartsItem(it.key.toLong(), it.value) },
            problemCode = record.problemCode,
        )
    }

    fun notify(record: UploadRecord) {
        onChange?.invoke(status(record))
    }
}

/** Resumable background uploads (05 §3.4 step 5) on WorkManager. */
class MediaUploads(private val context: Context) {
    private val library = MediaLibrary(context)
    private val store = UploadStore(context)

    /**
     * Records the plan and makes sure a worker runs. A resume plan lists what
     * the bucket has in `completed`, and that replaces our idea of it. A
     * worker that is already running picks up the new URLs on its next step.
     */
    fun upload(file: MediaFile, plan: MultipartPlan) {
        // Before anything is stored or started: the URLs come from the web layer (05 §13 N1).
        NativeUrlPolicy.main.validate(plan)
        if (!MediaLibrary.isSafeId(plan.mediaId)) throw MediaException.notFound("bad media id")
        val main = library.existingMainFile(file.id)
        if (main.length() != file.bytes) throw MediaException.failed("file changed")

        val existing = store.load(plan.mediaId)
        if (existing != null && existing.fileId != file.id) {
            throw MediaException.failed("media id belongs to another file")
        }
        var record = existing ?: UploadRecord(mediaId = plan.mediaId, fileId = file.id, bytes = main.length())

        val thumb = plan.thumb
        record = if (thumb != null) {
            record.copy(thumbUrl = thumb.url, thumbHeaders = thumb.headers ?: emptyMap())
        } else {
            // The server has the thumbnail already, or none was committed.
            record.copy(thumbUrl = null, thumbUploaded = record.thumbUploaded || file.thumbSha256 != null)
        }
        record = when (val upload = plan.upload) {
            is MultipartPlanUpload.Single -> record.copy(
                singleUrl = upload.value.url,
                singleHeaders = upload.value.headers ?: emptyMap(),
            )
            is MultipartPlanUpload.Multipart -> {
                val value = upload.value
                record.copy(
                    partSize = value.partSize,
                    partURLs = value.parts.associate { it.n.toInt() to it.url },
                    completed = value.completed?.associate { it.n.toInt() to it.etag } ?: record.completed,
                )
            }
        }
        if (record.state != "uploaded") {
            record = record.copy(state = if (record.isComplete) "uploaded" else "queued", problemCode = null, attempts = 0)
        }
        store.save(record)
        store.notify(record)
        if (record.state != "uploaded") enqueue(plan.mediaId)
    }

    fun status(mediaId: String): UploadStatus {
        val record = store.load(mediaId) ?: return UploadStatus(
            mediaId = mediaId,
            state = UploadStatusState.Unknown,
            bytesSent = 0,
            thumbUploaded = false,
            completedParts = emptyList(),
        )
        return store.status(record)
    }

    fun discard(fileId: String) {
        val work = WorkManager.getInstance(context)
        for (record in store.all().filter { it.fileId == fileId }) {
            work.cancelUniqueWork(workName(record.mediaId))
            store.delete(record.mediaId)
            UploadStore.inFlight.remove(record.mediaId)
        }
        library.remove(fileId)
    }

    private fun enqueue(mediaId: String) {
        val request = OneTimeWorkRequestBuilder<UploadWorker>()
            .setInputData(workDataOf(UploadWorker.KEY_MEDIA_ID to mediaId))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
            .build()
        // KEEP: a worker that is queued or running already reads the record.
        WorkManager.getInstance(context).enqueueUniqueWork(workName(mediaId), ExistingWorkPolicy.KEEP, request)
    }

    private fun workName(mediaId: String) = "jetlag-upload-$mediaId"
}
