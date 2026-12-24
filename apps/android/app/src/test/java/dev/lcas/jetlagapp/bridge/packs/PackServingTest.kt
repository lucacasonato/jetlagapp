package dev.lcas.jetlagapp.bridge.packs

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PackServingTest {
    @Test
    fun rangesFollowRfc9110() {
        assertEquals(ByteRange.Range(0, 9), ByteRange.parse("bytes=0-9", 100))
        assertEquals(ByteRange.Range(90, 99), ByteRange.parse("bytes=90-", 100))
        assertEquals(ByteRange.Range(95, 99), ByteRange.parse("bytes=-5", 100))
        // A suffix longer than the file is the whole file.
        assertEquals(ByteRange.Range(0, 99), ByteRange.parse("bytes=-500", 100))
        // The end is clamped to the file.
        assertEquals(ByteRange.Range(50, 99), ByteRange.parse("bytes=50-500", 100))
        assertEquals(ByteRange.Range(0, 0), ByteRange.parse("Bytes=0-0", 100))
    }

    @Test
    fun rangesPastTheEndAreUnsatisfiable() {
        assertEquals(ByteRange.Unsatisfiable, ByteRange.parse("bytes=100-", 100))
        assertEquals(ByteRange.Unsatisfiable, ByteRange.parse("bytes=100-200", 100))
        assertEquals(ByteRange.Unsatisfiable, ByteRange.parse("bytes=-0", 100))
        assertEquals(ByteRange.Unsatisfiable, ByteRange.parse("bytes=0-0", 0))
    }

    @Test
    fun unusableRangesAreIgnored() {
        assertEquals(ByteRange.Ignore, ByteRange.parse("bytes=0-1,5-6", 100))
        assertEquals(ByteRange.Ignore, ByteRange.parse("bytes=9-3", 100))
        assertEquals(ByteRange.Ignore, ByteRange.parse("items=0-1", 100))
        assertEquals(ByteRange.Ignore, ByteRange.parse("bytes=a-b", 100))
        assertEquals(ByteRange.Ignore, ByteRange.parse("bytes=5", 100))
    }

    @Test
    fun theStreamOfARangeStartsAtByteZero() {
        val file = File.createTempFile("pack", ".bin")
        try {
            file.writeBytes(ByteArray(100) { it.toByte() })
            // A range of bytes 10-19: the stream is bytes 0-19 and the WebView skips 10.
            PrefixStream(file, 20).use { stream ->
                assertEquals(20, stream.available())
                assertEquals(10L, stream.skip(10))
                assertEquals(10, stream.available())
                assertEquals(10, stream.read())
                val rest = stream.readBytes()
                assertEquals(9, rest.size)
                assertEquals(19.toByte(), rest.last())
                assertEquals(-1, stream.read())
                assertEquals(0, stream.available())
            }
        } finally {
            file.delete()
        }
    }

    @Test
    fun skipNeverPassesTheEndOfTheRange() {
        val file = File.createTempFile("pack", ".bin")
        try {
            file.writeBytes(ByteArray(100))
            PrefixStream(file, 20).use { stream ->
                assertEquals(20L, stream.skip(50))
                assertEquals(0L, stream.skip(1))
                assertEquals(-1, stream.read(ByteArray(4), 0, 4))
            }
        } finally {
            file.delete()
        }
    }

    @Test
    fun namesAreSafePathComponents() {
        assertTrue(PackStore.isSafeName("mv_0f3a"))
        assertTrue(PackStore.isSafeName("${"a".repeat(64)}.pmtiles"))
        assertFalse(PackStore.isSafeName(".."))
        assertFalse(PackStore.isSafeName("a/b"))
        assertFalse(PackStore.isSafeName(""))
    }

    @Test
    fun filesOfTheSameNameAreReusedAcrossPacks() {
        val root = kotlin.io.path.createTempDirectory("packs").toFile()
        try {
            val store = PackStore(root)
            val old = store.directory("mv_old").also { it.mkdirs() }
            File(old, "aa.pmtiles").writeBytes(ByteArray(10))
            File(old, "complete.json").writeText(PackStore.json.encodeToString(PackCompletion.serializer(), PackCompletion(listOf(PackCompletion.Entry("aa.pmtiles", 10)))))
            assertEquals(File(old, "aa.pmtiles"), store.reusableFile("aa.pmtiles", 10))
            // Another size is another file.
            assertEquals(null, store.reusableFile("aa.pmtiles", 11))
            // A file that the pack doesn't list is not served.
            File(old, "stray.bin").writeBytes(ByteArray(1))
            assertEquals(null, store.fileOf("mv_old", "stray.bin"))
            assertEquals(File(old, "aa.pmtiles"), store.fileOf("mv_old", "aa.pmtiles"))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun jobsKeepTrackOfChunks() {
        val file = PackJobFile(
            name = "x.pmtiles", url = "https://b/x", sha256 = "0".repeat(64), bytes = 25,
            chunkBytes = 10, chunkHashes = listOf("a", "b", "c"), completedChunks = listOf(0, 2),
        )
        assertEquals(10L, file.lengthOf(0))
        assertEquals(5L, file.lengthOf(2))
        assertEquals(15L, file.completedBytes)
        assertEquals(25L, file.copy(done = true).completedBytes)
    }
}
