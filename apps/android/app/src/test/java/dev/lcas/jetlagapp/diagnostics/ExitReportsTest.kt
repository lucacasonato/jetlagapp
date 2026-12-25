package dev.lcas.jetlagapp.diagnostics

import java.io.ByteArrayOutputStream
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExitReportsTest {
    private val context = ReportContext(
        nativeBuild = 42,
        bridgeMajor = 1L,
        bridgeMinor = 0L,
        osVersion = "Android 15",
        modelClass = "phone",
    )

    // ---- A tiny protobuf writer, enough to build a tombstone ----

    private fun varint(out: ByteArrayOutputStream, value: Long) {
        var v = value
        while (v and 0x7f.inv().toLong() != 0L) {
            out.write(((v and 0x7f) or 0x80).toInt())
            v = v ushr 7
        }
        out.write(v.toInt())
    }

    private fun field(number: Int, value: Long): ByteArray {
        val out = ByteArrayOutputStream()
        varint(out, (number.toLong() shl 3))
        varint(out, value)
        return out.toByteArray()
    }

    private fun field(number: Int, bytes: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        varint(out, (number.toLong() shl 3) or 2)
        varint(out, bytes.size.toLong())
        out.write(bytes)
        return out.toByteArray()
    }

    private fun field(number: Int, text: String) = field(number, text.toByteArray())

    private fun frame(pc: Long, file: String, buildId: String?) =
        field(1, pc) + field(6, file) + (if (buildId == null) ByteArray(0) else field(8, buildId))

    private fun tombstone(): ByteArray {
        val crashing = field(1, 1234L) + field(2, "main") +
            field(4, frame(0x1a2b4, "/data/app/~~abc/dev.lcas.jetlagapp-xyz==/lib/arm64/libfoo.so", "0123456789abcdef0123456789abcdef01234567")) +
            field(4, frame(0x90, "/apex/com.android.runtime/lib64/bionic/libc.so", "aabbccddeeff00112233445566778899aabbccdd")) +
            field(4, frame(0x10, "[anon:dalvik-jit]", null))
        val other = field(1, 77L) + field(2, "worker") + field(4, frame(0x1, "/x/libbar.so", "ffffffffffffffffffff"))
        val signal = field(1, 11L) + field(2, "SIGSEGV") + field(4, "SEGV_MAPERR")
        return field(6, 1234L) + field(10, signal) +
            field(14, "failed at /home/ada/projects/x.cc token=abc123def456") +
            field(16, field(1, 77L) + field(2, other)) +
            field(16, field(1, 1234L) + field(2, crashing))
    }

    @Test
    fun nativeCrashReadsSignalAndTheCrashingThreadsFrames() {
        val report = ExitReports.nativeCrash(tombstone(), 1_700_000_000_000L)
        assertEquals("native_crash", report.kind)
        assertEquals("SIGSEGV (SEGV_MAPERR)", report.name)
        assertEquals(
            listOf(
                ReportFrame.Native("libfoo.so", "0123456789abcdef0123456789abcdef01234567", 0x1a2b4),
                ReportFrame.Native("libc.so", "aabbccddeeff00112233445566778899aabbccdd", 0x90),
            ),
            report.frames,
        )
    }

    @Test
    fun nativeCrashJsonIsScrubbedAndHasTheWireShape() {
        val json = ExitReports.nativeCrash(tombstone(), 1_700_000_000_000L).toJson(context)
        assertEquals("android", json["platform"]!!.jsonPrimitive.content)
        assertEquals("2023-11-14T22:13:20.000Z", json["occurredAt"]!!.jsonPrimitive.content)
        assertEquals(42, json["release"]!!.jsonObject["nativeBuild"]!!.jsonPrimitive.int)
        val message = json["message"]!!.jsonPrimitive.content
        assertFalse(message, message.contains("ada"))
        assertFalse(message, message.contains("abc123def456"))
        val frame = json["frames"]!!.jsonArray[0].jsonObject
        assertEquals("libfoo.so", frame["image"]!!.jsonPrimitive.content)
        assertEquals(0x1a2b4, frame["offset"]!!.jsonPrimitive.int)
    }

    @Test
    fun brokenProtobufGivesAReportWithoutFrames() {
        val report = ExitReports.nativeCrash(byteArrayOf(0x0a, 0x7f, 1, 2), 5L)
        assertEquals(emptyList<ReportFrame>(), report.frames)
        assertEquals("native crash", report.name)
    }

    @Test
    fun anrReadsTheMainThreadOfTheAppsProcess() {
        val trace = """
            ----- pid 999 at 2026-01-01 10:00:00 -----
            Cmd line: system_server
            "main" prio=5 tid=1 Runnable
              at com.android.server.Foo.bar(Foo.java:1)

            ----- pid 4242 at 2026-01-01 10:00:01 -----
            Cmd line: dev.lcas.jetlagapp

            "Signal Catcher" daemon prio=10 tid=2 Runnable
              at x.Y.z(Y.java:9)

            "main" prio=5 tid=1 Sleeping
              at java.lang.Thread.sleep(Native Method)
              at dev.lcas.jetlagapp.Foo.run(Foo.kt:30)
              at android.os.Handler.handleCallback(Handler.java:942)

            "OkHttp" prio=5 tid=9 Waiting
              at q.R.s(R.java:3)
        """.trimIndent()
        val frames = ExitReports.anrFrames(trace, "dev.lcas.jetlagapp")
        assertEquals(
            listOf(
                ReportFrame.Jvm("", 0, "java.lang.Thread.sleep"),
                ReportFrame.Jvm("Foo.kt", 30, "dev.lcas.jetlagapp.Foo.run"),
                ReportFrame.Jvm("Handler.java", 942, "android.os.Handler.handleCallback"),
            ),
            frames,
        )
    }

    @Test
    fun throwablesGiveJvmFramesWithTheCauseAfterTheTrace() {
        val cause = IllegalArgumentException("inner")
        val outer = IllegalStateException("outer at https://x.example/a?token=secret", cause)
        val report = ExitReports.fromThrowable(outer, 1L)
        assertEquals("java.lang.IllegalStateException", report.name)
        assertTrue(report.frames.first() is ReportFrame.Jvm)
        val json = report.toJson(context)
        assertEquals("outer at https://x.example/a", json["message"]!!.jsonPrimitive.content)
        assertTrue(json["frames"]!!.jsonArray.size <= ExitReports.MAX_FRAMES)
    }

    @Test
    fun idempotencyKeysAreUuidV7() {
        val key = CrashReporter.uuidV7(1_700_000_000_000L)
        assertTrue(key, Regex("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(key))
        assertEquals("018bcfe5-6800", key.take(13))
    }

    @Test
    fun scrubberRemovesWhatMustNotLeave() {
        assertEquals("at /home/[user]/x", ReportScrubber.text("at /home/ada/x"))
        assertEquals("mail [email] now", ReportScrubber.text("mail ada@example.com now"))
        assertEquals("lat=[geo]", ReportScrubber.text("lat=47.37174"))
        assertEquals("pos [geo]", ReportScrubber.text("pos 47.37174, 8.54226"))
        assertEquals("GET https://h.example/p", ReportScrubber.text("GET https://h.example/p?a=1#x"))
        assertEquals(ReportScrubber.MAX_MESSAGE, ReportScrubber.message("a ".repeat(400)).length)
    }
}
