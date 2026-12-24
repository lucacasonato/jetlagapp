package dev.lcas.jetlagapp.bridge.packs

import android.content.Context
import java.io.File
import java.nio.file.Files
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Where offline map packs live (05 §4.6.6): the app's private files directory.
 *
 * Layout, with `<id>` the map version id and `<name>` the last segment of a
 * file's object key (`<sha256>.<ext>`, so a name identifies its bytes):
 *
 *     jetlag-packs/<id>/<name>                a complete pack, plus `complete.json`
 *     jetlag-packs/<id>.part/job.json         a download in progress
 *     jetlag-packs/<id>.part/<name>           a finished file of that download
 *     jetlag-packs/<id>.part/<name>.part      the file being assembled from chunks
 */
class PackStore(root: File) {
    constructor(context: Context) : this(File(context.applicationContext.filesDir, "jetlag-packs"))

    val root: File = root

    companion object {
        private val SAFE = Regex("^[A-Za-z0-9_.-]{1,160}$")
        val json = Json { ignoreUnknownKeys = true }

        /** Ids and names come from the web layer or the page and become path components. */
        fun isSafeName(name: String): Boolean = SAFE.matches(name) && name != "." && name != ".."

        /** Serializes the reads and writes of job files between the plugin and the worker. */
        val lock = Any()
    }

    init {
        root.mkdirs()
    }

    fun directory(id: String) = File(root, id)
    fun stagingDirectory(id: String) = File(root, "$id.part")
    fun retiredDirectory(id: String) = File(root, "$id.old")

    fun completion(id: String): PackCompletion? {
        if (!isSafeName(id)) return null
        val file = File(directory(id), "complete.json")
        if (!file.isFile) return null
        return runCatching { json.decodeFromString<PackCompletion>(file.readText()) }.getOrNull()
    }

    /** The file of a complete pack, if it is there. */
    fun fileOf(id: String, name: String): File? {
        if (!isSafeName(id) || !isSafeName(name)) return null
        if (completion(id)?.files?.any { it.name == name } != true) return null
        return File(directory(id), name).takeIf { it.isFile }
    }

    fun completeIds(): List<String> =
        root.list()?.filter { !it.endsWith(".part") && !it.endsWith(".old") && completion(it) != null } ?: emptyList()

    fun stagingIds(): List<String> =
        root.list()?.filter { it.endsWith(".part") }?.map { it.removeSuffix(".part") }?.filter(::isSafeName) ?: emptyList()

    /** A file named `name` of `bytes` bytes in a complete pack, to reuse for another one. */
    fun reusableFile(name: String, bytes: Long): File? {
        for (id in completeIds()) {
            val file = fileOf(id, name) ?: continue
            if (file.length() == bytes) return file
        }
        return null
    }

    fun loadJob(id: String): PackJob? = synchronized(lock) {
        if (!isSafeName(id)) return null
        val file = File(stagingDirectory(id), "job.json")
        if (!file.isFile) return null
        runCatching { json.decodeFromString<PackJob>(file.readText()) }.getOrNull()
    }

    fun saveJob(job: PackJob) = synchronized(lock) {
        val dir = stagingDirectory(job.mapVersionId)
        dir.mkdirs()
        val file = File(dir, "job.json")
        val temp = File(dir, "job.json.tmp")
        temp.writeText(json.encodeToString(job))
        temp.renameTo(file)
    }

    /** Changes a job as one step, so the plugin and the worker don't overwrite each other. */
    fun updateJob(id: String, transform: (PackJob) -> PackJob): PackJob? = synchronized(lock) {
        val job = loadJob(id) ?: return null
        val next = transform(job)
        saveJob(next)
        next
    }

    /** Bytes on disk, a file shared by two packs counted once. */
    fun usedBytes(): Long {
        val seen = HashSet<Any>()
        var total = 0L
        root.walkTopDown().filter { it.isFile }.forEach { file ->
            val key = runCatching { Files.readAttributes(file.toPath(), java.nio.file.attribute.BasicFileAttributes::class.java).fileKey() }.getOrNull()
            if (key == null || seen.add(key)) total += file.length()
        }
        return total
    }

    fun freeBytes(): Long = root.usableSpace

    fun deleteTree(file: File) {
        file.listFiles()?.forEach(::deleteTree)
        file.delete()
    }
}

/** What `complete.json` says about a finished pack. */
@Serializable
data class PackCompletion(val files: List<Entry>) {
    @Serializable
    data class Entry(val name: String, val bytes: Long)

    val totalBytes: Long get() = files.sumOf { it.bytes }
}

/**
 * The work of one pack download, kept in `job.json` after every change so the
 * download survives a kill.
 */
@Serializable
data class PackJob(
    val mapVersionId: String,
    val expiresAt: String,
    val files: List<PackJobFile>,
    /** `queued`, `downloading`, `verifying` or `failed`. */
    val state: String = "queued",
    val problemCode: String? = null,
    /** Retries used per chunk key, for network and server errors. */
    val attempts: Map<String, Int> = emptyMap(),
) {
    val totalBytes: Long get() = files.sumOf { it.bytes }
}

@Serializable
data class PackJobFile(
    val name: String,
    val url: String,
    val sha256: String,
    val bytes: Long,
    /** Bytes per chunk; the whole file when it has no chunk hashes. */
    val chunkBytes: Long,
    /** One hash per chunk. A file without chunk hashes has its own hash here. */
    val chunkHashes: List<String>,
    val completedChunks: List<Int> = emptyList(),
    val done: Boolean = false,
) {
    val chunkCount: Int get() = chunkHashes.size

    fun offsetOf(chunk: Int): Long = chunk * chunkBytes

    fun lengthOf(chunk: Int): Long = maxOf(0L, minOf(chunkBytes, bytes - offsetOf(chunk)))

    val completedBytes: Long
        get() = if (done) bytes else completedChunks.sumOf { lengthOf(it) }
}
