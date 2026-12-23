package dev.lcas.jetlagapp.bridge.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaUploadsTest {
    private val mib = 1024L * 1024

    @Test
    fun durationsRoundTrip() {
        assertEquals("PT2.971S", isoDuration(2.971))
        assertEquals("PT5M", isoDuration(300.0).replace(".000S", ""))
        assertEquals(300.0, parseIsoSeconds("PT5M")!!, 0.0)
        assertEquals(3723.5, parseIsoSeconds("PT1H2M3.5S")!!, 0.0)
        assertNull(parseIsoSeconds("P1D"))
        assertNull(parseIsoSeconds("PT5"))
    }

    @Test
    fun idsAreSafePathComponents() {
        assertTrue(MediaLibrary.isSafeId("med_0f3a-12"))
        assertFalse(MediaLibrary.isSafeId("../x"))
        assertFalse(MediaLibrary.isSafeId("a/b"))
        assertFalse(MediaLibrary.isSafeId(""))
    }

    private fun box(type: String, payload: ByteArray = ByteArray(0)): ByteArray {
        val size = 8 + payload.size
        return byteArrayOf((size shr 24).toByte(), (size shr 16).toByte(), (size shr 8).toByte(), size.toByte()) +
            type.toByteArray(Charsets.ISO_8859_1) + payload
    }

    @Test
    fun metadataBoxesInAnMp4AreBlankedInPlace() {
        val secret = "com.android.version".toByteArray()
        val moov = box("moov", box("mvhd", ByteArray(8)) + box("meta", secret) + box("trak", box("udta", secret)))
        val mdat = box("mdat", ByteArray(16) { 7 })
        val original = box("ftyp", ByteArray(4)) + moov + mdat
        val file = java.io.File.createTempFile("strip", ".mp4")
        try {
            file.writeBytes(original)
            MediaStripper.blankMetadataBoxes(file)
            val result = file.readBytes()
            assertEquals(original.size, result.size)
            assertFalse(String(result, Charsets.ISO_8859_1).contains("com.android"))
            assertTrue(String(result, Charsets.ISO_8859_1).contains("free"))
            // The media data and the other boxes are untouched.
            assertEquals(String(mdat, Charsets.ISO_8859_1), String(result, Charsets.ISO_8859_1).takeLast(mdat.size))
            assertTrue(String(result, Charsets.ISO_8859_1).contains("mvhd"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun partsCoverTheFileExactly() {
        val record = UploadRecord(mediaId = "m", fileId = "f", bytes = 12 * mib, partSize = 5 * mib)
        assertEquals(3, record.partCount)
        assertEquals(5 * mib, record.partLength(1))
        assertEquals(2 * mib, record.partLength(3))
        assertEquals(12 * mib, (1..3).sumOf { record.partLength(it) })
    }

    @Test
    fun completeNeedsEveryPartAndThePreview() {
        var record = UploadRecord(
            mediaId = "m", fileId = "f", bytes = 12 * mib, partSize = 5 * mib,
            thumbUrl = "https://b/t", completed = mapOf(1 to "a", 2 to "b"),
        )
        assertFalse(record.isComplete)
        record = record.copy(completed = record.completed + (3 to "c"))
        assertFalse(record.isComplete)
        record = record.copy(thumbUploaded = true)
        assertTrue(record.isComplete)
    }
}
