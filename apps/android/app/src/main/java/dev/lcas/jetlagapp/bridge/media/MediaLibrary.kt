package dev.lcas.jetlagapp.bridge.media

import android.content.Context
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

/** Why a media call failed. `code` is one of the bridge's error codes. */
class MediaException(val code: String, message: String) : Exception(message) {
    companion object {
        fun permissionDenied(what: String) = MediaException("permissionDenied", what)
        fun cancelled() = MediaException("cancelled", "cancelled")
        fun notFound(what: String) = MediaException("notFound", what)
        fun busy(what: String) = MediaException("busy", what)
        fun failed(what: String) = MediaException("failed", what)
        fun unsupported(what: String) = MediaException("unsupported", what)
    }
}

/**
 * Where captured files live (05 §3.4, §13): the app's private files directory,
 * which no other app can read and which is not backed up here. Nothing is ever
 * written to shared storage, and only files that went through `MediaStripper`
 * end up here. Raw camera output sits in the private cache directory until it
 * has been stripped, then it is deleted.
 *
 * Layout: `files/<fileId>/main.<ext>` and `thumb.jpg`, and
 * `uploads/<mediaId>.json` for upload state.
 */
class MediaLibrary(context: Context) {
    val root: File = File(context.applicationContext.filesDir, "jetlag-media")
    val filesDirectory = File(root, "files")
    val uploadsDirectory = File(root, "uploads")
    val rawDirectory: File = File(context.applicationContext.cacheDir, "jetlag-capture")

    companion object {
        private val SAFE_ID = Regex("^[A-Za-z0-9_-]{1,64}$")

        /** Ids come from the web layer and become path components. */
        fun isSafeId(id: String) = SAFE_ID.matches(id)

        fun newFileId(): String = UUID.randomUUID().toString()
    }

    fun directory(fileId: String): File {
        if (!isSafeId(fileId)) throw MediaException.notFound("bad file id")
        return File(filesDirectory, fileId)
    }

    fun makeDirectory(fileId: String): File = directory(fileId).also { it.mkdirs() }

    fun thumbFile(fileId: String) = File(directory(fileId), "thumb.jpg")

    fun mainFile(fileId: String, ext: String) = File(directory(fileId), "main.$ext")

    fun existingMainFile(fileId: String): File {
        val dir = directory(fileId)
        return dir.listFiles()?.firstOrNull { it.name.startsWith("main.") }
            ?: throw MediaException.notFound("no file $fileId")
    }

    fun uploadRecordFile(mediaId: String): File {
        if (!isSafeId(mediaId)) throw MediaException.notFound("bad media id")
        return File(uploadsDirectory, "$mediaId.json")
    }

    fun newRawFile(extension: String): File {
        rawDirectory.mkdirs()
        return File(rawDirectory, "raw-${UUID.randomUUID()}.$extension")
    }

    fun remove(fileId: String) {
        if (!isSafeId(fileId)) return
        File(filesDirectory, fileId).deleteRecursively()
    }
}

fun File.sha256(): String = inputStream().use { it.sha256() }

fun InputStream.sha256(): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(1 shl 20)
    while (true) {
        val n = read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

/** ISO 8601 duration with exact units, e.g. `PT12.500S`. */
fun isoDuration(seconds: Double): String {
    val total = maxOf(0.001, Math.round(seconds * 1000) / 1000.0)
    val whole = total.toLong()
    val hours = whole / 3600
    val minutes = (whole % 3600) / 60
    val rest = total - (hours * 3600 + minutes * 60)
    return buildString {
        append("PT")
        if (hours > 0) append("${hours}H")
        if (minutes > 0) append("${minutes}M")
        if (rest > 0 || (hours == 0L && minutes == 0L)) append(String.format(java.util.Locale.ROOT, "%.3fS", rest))
    }
}

/** Seconds in an ISO 8601 duration like `PT5M` or `PT1H2M3.5S`. */
fun parseIsoSeconds(text: String): Double? {
    if (!text.startsWith("PT")) return null
    var total = 0.0
    val number = StringBuilder()
    for (ch in text.drop(2)) {
        if (ch.isDigit() || ch == '.') {
            number.append(ch)
        } else {
            val value = number.toString().toDoubleOrNull() ?: return null
            total += when (ch) {
                'H' -> value * 3600
                'M' -> value * 60
                'S' -> value
                else -> return null
            }
            number.clear()
        }
    }
    return if (number.isEmpty()) total else null
}
