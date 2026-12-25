package dev.lcas.jetlagapp.diagnostics

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** What a report needs to know about this install. */
data class ReportContext(
    val nativeBuild: Long,
    val bridgeMajor: Long,
    val bridgeMinor: Long,
    val osVersion: String,
    /** `phone` or `tablet`. Never the exact model. */
    val modelClass: String,
)

/** A frame: a JVM method, or a native image with its build id and offset into it. */
sealed interface ReportFrame {
    data class Jvm(val file: String, val line: Int, val method: String) : ReportFrame
    data class Native(val image: String, val buildId: String, val offset: Long) : ReportFrame
}

/** One report in the wire shape of `POST /v1/telemetry/errors` (`zErrorReport` in `@jetlag/api`). */
data class ErrorReport(
    /** `native_crash` or `anr`. */
    val kind: String,
    val occurredAtMs: Long,
    val name: String,
    val message: String,
    val frames: List<ReportFrame>,
) {
    fun toJson(context: ReportContext): JsonObject = buildJsonObject {
        put("kind", kind)
        put("platform", "android")
        putJsonObject("release") {
            put("bundleId", "native")
            put("nativeBuild", context.nativeBuild)
            putJsonObject("bridge") {
                put("major", context.bridgeMajor)
                put("minor", context.bridgeMinor)
            }
        }
        put("os", ReportScrubber.text(context.osVersion).take(64))
        putJsonObject("device") { put("modelClass", context.modelClass.take(32)) }
        put("occurredAt", instant(occurredAtMs))
        put("name", ReportScrubber.text(name).take(100))
        put("message", ReportScrubber.message(message))
        put("frames", JsonArray(frames.take(ExitReports.MAX_FRAMES).map(::frameJson)))
        putJsonArray("breadcrumbs") {}
        put("count", 1)
    }

    private fun frameJson(frame: ReportFrame): JsonObject = buildJsonObject {
        when (frame) {
            is ReportFrame.Jvm -> {
                put("file", ReportScrubber.text(frame.file).take(500))
                put("line", frame.line.coerceAtLeast(0))
                put("col", 0)
                put("fn", ReportScrubber.text(frame.method).take(200))
            }
            is ReportFrame.Native -> {
                put("image", ReportScrubber.text(frame.image).take(200))
                put("uuid", frame.buildId)
                put("offset", frame.offset.coerceAtLeast(0))
            }
        }
    }

    companion object {
        /** RFC 3339 with milliseconds and `Z`, as `zInstant` wants. */
        fun instant(ms: Long): String = INSTANT.format(Instant.ofEpochMilli(ms))

        private val INSTANT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
    }
}

/**
 * Builds reports from what Android keeps about an ended process (05 §9.4).
 * Everything here is pure so it runs in unit tests.
 */
object ExitReports {
    const val MAX_FRAMES = 50
    /** A build id the server accepts for frames that have none (JIT code, anonymous maps). */
    const val NO_BUILD_ID = "0000000000000000"

    // ---- JVM crashes (uncaught exception handler) ----

    fun fromThrowable(throwable: Throwable, atMs: Long): ErrorReport {
        val frames = ArrayList<ReportFrame>()
        var current: Throwable? = throwable
        var depth = 0
        while (current != null && depth < 4 && frames.size < MAX_FRAMES) {
            for (element in current.stackTrace) frames.add(jvmFrame(element))
            current = current.cause.takeIf { it !== current }
            depth++
        }
        return ErrorReport(
            kind = "native_crash",
            occurredAtMs = atMs,
            name = throwable.javaClass.name,
            message = throwable.message.orEmpty(),
            frames = frames,
        )
    }

    private fun jvmFrame(element: StackTraceElement) =
        ReportFrame.Jvm(element.fileName.orEmpty(), element.lineNumber, "${element.className}.${element.methodName}")

    // ---- ANR (ApplicationExitInfo trace, text) ----

    private val AT_LINE = Regex("""^\s+at (\S+)\((.*)\)\s*$""")
    private val THREAD_LINE = Regex("""^"([^"]*)" .*""")

    /**
     * The main thread's Java stack from an ANR trace. The trace can hold other
     * processes (`----- pid N -----` sections); the one whose `Cmd line` is the
     * app's is used, or the first if none is.
     */
    fun anrFrames(trace: String, packageName: String): List<ReportFrame> {
        val sections = trace.split(Regex("""(?m)^----- pid \d+ at .* -----$""")).filter { it.isNotBlank() }
        val section = sections.firstOrNull { Regex("""(?m)^Cmd line: ${Regex.escape(packageName)}\s*$""").containsMatchIn(it) }
            ?: sections.firstOrNull() ?: return emptyList()
        val frames = ArrayList<ReportFrame>()
        var inMain = false
        for (line in section.lineSequence()) {
            val thread = THREAD_LINE.matchEntire(line)
            if (thread != null) {
                if (inMain) break
                inMain = thread.groupValues[1] == "main"
                continue
            }
            if (!inMain) continue
            val at = AT_LINE.matchEntire(line) ?: continue
            val where = at.groupValues[2]
            val colon = where.lastIndexOf(':')
            val file = if (colon > 0 && where.substring(colon + 1).all { it.isDigit() }) where.substring(0, colon) else ""
            val number = if (file.isEmpty()) 0 else where.substring(colon + 1).toInt()
            frames.add(ReportFrame.Jvm(file, number, at.groupValues[1]))
            if (frames.size >= MAX_FRAMES) break
        }
        return frames
    }

    fun anr(trace: String?, description: String?, packageName: String, atMs: Long) = ErrorReport(
        kind = "anr",
        occurredAtMs = atMs,
        name = "ApplicationNotResponding",
        message = description.orEmpty(),
        frames = if (trace == null) emptyList() else anrFrames(trace, packageName),
    )

    // ---- Native crashes (ApplicationExitInfo tombstone, protobuf) ----

    /** A protobuf message: its fields by number, repeated fields in order. */
    class Message(private val fields: List<Pair<Int, Any>>) {
        fun all(number: Int): List<Any> = fields.filter { it.first == number }.map { it.second }
        fun long(number: Int): Long? = all(number).firstOrNull() as? Long
        fun string(number: Int): String? = (all(number).firstOrNull() as? ByteArray)?.toString(Charsets.UTF_8)
        fun message(number: Int): Message? = (all(number).firstOrNull() as? ByteArray)?.let(::parseMessage)
        fun messages(number: Int): List<Message> = all(number).filterIsInstance<ByteArray>().map(::parseMessage)
    }

    /** Reads the wire format: varints and length-delimited fields. Anything else ends the message. */
    fun parseMessage(bytes: ByteArray): Message {
        val fields = ArrayList<Pair<Int, Any>>()
        var i = 0
        fun varint(): Long? {
            var result = 0L
            var shift = 0
            while (i < bytes.size && shift < 64) {
                val b = bytes[i++].toInt()
                result = result or ((b and 0x7f).toLong() shl shift)
                if (b and 0x80 == 0) return result
                shift += 7
            }
            return null
        }
        while (i < bytes.size) {
            val key = varint() ?: break
            val number = (key shr 3).toInt()
            when ((key and 7).toInt()) {
                0 -> fields.add(number to (varint() ?: break))
                1 -> { if (i + 8 > bytes.size) break; i += 8 }
                2 -> {
                    val length = varint() ?: break
                    if (length < 0 || i + length > bytes.size) break
                    fields.add(number to bytes.copyOfRange(i, i + length.toInt()))
                    i += length.toInt()
                }
                5 -> { if (i + 4 > bytes.size) break; i += 4 }
                else -> break
            }
        }
        return Message(fields)
    }

    /**
     * Reads `Tombstone` (AOSP `system/core/debuggerd/proto/tombstone.proto`):
     * `signal_info` = 10 with `number` = 1, `name` = 2, `code_name` = 4;
     * `abort_message` = 14; `tid` = 6; `threads` = 16, a map from thread id (1)
     * to `Thread` (2) whose `current_backtrace` = 4 holds frames with
     * `rel_pc` = 1, `file_name` = 6 and `build_id` = 8.
     * Memory contents and registers are never read.
     */
    fun nativeCrash(tombstone: ByteArray, atMs: Long): ErrorReport {
        val root = parseMessage(tombstone)
        val signal = root.message(10)
        val signalName = signal?.string(2) ?: "native crash"
        val code = signal?.string(4)
        val tid = root.long(6)
        val threads = root.messages(16).mapNotNull { entry ->
            val id = entry.long(1)
            val thread = entry.message(2)
            if (id != null && thread != null) id to thread else null
        }
        val crashed = threads.firstOrNull { it.first == tid }?.second ?: threads.firstOrNull()?.second
        val frames = crashed?.messages(4).orEmpty().mapNotNull { frame ->
            val file = frame.string(6) ?: return@mapNotNull null
            if (file.isEmpty() || file.startsWith("[")) return@mapNotNull null
            ReportFrame.Native(
                image = file.substringAfterLast('/'),
                buildId = frame.string(8)?.takeIf { Regex("^[0-9A-Fa-f]{16,64}$").matches(it) } ?: NO_BUILD_ID,
                offset = frame.long(1) ?: 0L,
            )
        }
        return ErrorReport(
            kind = "native_crash",
            occurredAtMs = atMs,
            name = if (code.isNullOrEmpty()) signalName else "$signalName ($code)",
            message = root.string(14).orEmpty(),
            frames = frames,
        )
    }
}
