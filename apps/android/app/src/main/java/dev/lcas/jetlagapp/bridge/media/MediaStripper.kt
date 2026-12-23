package dev.lcas.jetlagapp.bridge.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import kotlin.math.max

/**
 * Re-encodes captured media without metadata (05 §3.4). The server's media
 * worker strips too; this is the first line of defence, so location and EXIF
 * never leave the device and the committed hash is the hash of the stripped
 * bytes.
 */
object MediaStripper {
    const val THUMB_EDGE = 320
    const val THUMB_QUALITY = 0.7

    class ImageSize(val width: Int, val height: Int)

    class VideoInfo(val width: Int, val height: Int, val seconds: Double)

    /**
     * Decodes a JPEG, bakes in the EXIF orientation, scales the long edge down
     * to `maxEdge` (never up) and writes a JPEG. `Bitmap.compress` writes no
     * EXIF, GPS, XMP or maker-note data.
     */
    fun writeStrippedJpeg(source: File, maxEdge: Int, quality: Double, out: File): ImageSize {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(source.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw MediaException.failed("image not readable")
        var sample = 1
        // Decode no smaller than the target, then scale exactly.
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxEdge) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = BitmapFactory.decodeFile(source.path, options)
            ?: throw MediaException.failed("image not decodable")
        val orientation = ExifInterface(source.path)
            .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        val rotated = applyOrientation(decoded, orientation)
        return writeBitmapJpeg(rotated, maxEdge, quality, out)
    }

    /** Scales `bitmap` to fit `maxEdge` and writes it as a metadata-free JPEG. */
    fun writeBitmapJpeg(bitmap: Bitmap, maxEdge: Int, quality: Double, out: File): ImageSize {
        val longest = max(bitmap.width, bitmap.height)
        val scaled = if (longest > maxEdge) {
            val ratio = maxEdge.toDouble() / longest
            Bitmap.createScaledBitmap(
                bitmap,
                max(1, (bitmap.width * ratio).toInt()),
                max(1, (bitmap.height * ratio).toInt()),
                true,
            )
        } else {
            bitmap
        }
        out.outputStream().use { stream ->
            if (!scaled.compress(Bitmap.CompressFormat.JPEG, (quality * 100).toInt().coerceIn(1, 100), stream)) {
                throw MediaException.failed("image encoding failed")
            }
        }
        return ImageSize(scaled.width, scaled.height)
    }

    fun writeThumbnail(strippedJpeg: File, out: File) {
        writeStrippedJpeg(strippedJpeg, THUMB_EDGE, THUMB_QUALITY, out)
    }

    private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    /** True if the EXIF block of a JPEG still has anything sensitive in it. */
    fun remainingImageMetadata(file: File): List<String> {
        val exif = ExifInterface(file.path)
        val tags = listOf(
            ExifInterface.TAG_GPS_LATITUDE, ExifInterface.TAG_GPS_LONGITUDE, ExifInterface.TAG_MAKE,
            ExifInterface.TAG_MODEL, ExifInterface.TAG_DATETIME, ExifInterface.TAG_SOFTWARE,
            ExifInterface.TAG_USER_COMMENT, ExifInterface.TAG_ORIENTATION,
        )
        return tags.filter { exif.getAttribute(it) != null }
    }

    /**
     * Copies the tracks of a recording into a fresh MP4 without re-encoding. The
     * muxer writes the tracks and a rotation hint only: no location, no
     * creation tags, no device metadata. The recording is already capped to the
     * requested size by the camera's quality selector.
     */
    fun writeStrippedVideo(source: File, out: File): VideoInfo {
        val retriever = MediaMetadataRetriever()
        val rotation: Int
        val width: Int
        val height: Int
        val durationMs: Long
        try {
            retriever.setDataSource(source.path)
            rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0
        } finally {
            retriever.release()
        }

        val extractor = MediaExtractor()
        val muxer = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            extractor.setDataSource(source.path)
            val tracks = mutableMapOf<Int, Int>()
            for (i in 0 until extractor.trackCount) {
                val mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("video/") || mime.startsWith("audio/")) {
                    tracks[i] = muxer.addTrack(extractor.getTrackFormat(i))
                    extractor.selectTrack(i)
                }
            }
            if (tracks.isEmpty()) throw MediaException.failed("no tracks in recording")
            muxer.setOrientationHint(rotation)
            muxer.start()
            val buffer = ByteBuffer.allocate(2 shl 20)
            val info = android.media.MediaCodec.BufferInfo()
            while (true) {
                val size = extractor.readSampleData(buffer, 0)
                if (size < 0) break
                info.set(0, size, extractor.sampleTime, extractor.sampleFlags)
                muxer.writeSampleData(tracks.getValue(extractor.sampleTrackIndex), buffer, info)
                extractor.advance()
            }
            muxer.stop()
        } finally {
            extractor.release()
            muxer.release()
        }
        // The muxer adds a `meta` box with the Android version.
        blankMetadataBoxes(out)
        val swap = rotation == 90 || rotation == 270
        return VideoInfo(if (swap) height else width, if (swap) width else height, durationMs / 1000.0)
    }

    /**
     * Turns every `meta` and `udta` box under `moov` (and its tracks) into a
     * `free` box of the same size with zeroed contents. Nothing moves, so the
     * sample offsets stay valid.
     */
    fun blankMetadataBoxes(file: File) {
        RandomAccessFile(file, "rw").use { f ->
            var pos = 0L
            val length = f.length()
            while (pos + 8 <= length) {
                val box = readBox(f, pos, length) ?: break
                if (box.type == "moov") blankChildren(f, pos + box.header, pos + box.size)
                pos += box.size
            }
        }
    }

    private class Box(val type: String, val size: Long, val header: Long)

    private fun readBox(f: RandomAccessFile, pos: Long, end: Long): Box? {
        if (pos + 8 > end) return null
        f.seek(pos)
        val head = ByteArray(8)
        f.readFully(head)
        var size = ByteBuffer.wrap(head, 0, 4).int.toLong() and 0xFFFFFFFFL
        val type = String(head, 4, 4, Charsets.ISO_8859_1)
        var header = 8L
        if (size == 1L) {
            val big = ByteArray(8)
            f.readFully(big)
            size = ByteBuffer.wrap(big).long
            header = 16
        } else if (size == 0L) {
            size = end - pos
        }
        return if (size < header || pos + size > end) null else Box(type, size, header)
    }

    private fun blankChildren(f: RandomAccessFile, start: Long, end: Long) {
        var pos = start
        while (true) {
            val box = readBox(f, pos, end) ?: return
            when (box.type) {
                "meta", "udta" -> {
                    f.seek(pos + 4)
                    f.write("free".toByteArray(Charsets.ISO_8859_1))
                    f.seek(pos + box.header)
                    f.write(ByteArray((box.size - box.header).toInt()))
                }
                "trak", "mdia" -> blankChildren(f, pos + box.header, pos + box.size)
            }
            pos += box.size
        }
    }

    /** A poster frame of the stripped video, as the 320 px preview. */
    fun writeVideoPoster(video: File, out: File) {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(video.path)
            val frame = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: throw MediaException.failed("no poster frame")
            writeBitmapJpeg(frame, THUMB_EDGE, THUMB_QUALITY, out)
        } finally {
            retriever.release()
        }
    }
}
