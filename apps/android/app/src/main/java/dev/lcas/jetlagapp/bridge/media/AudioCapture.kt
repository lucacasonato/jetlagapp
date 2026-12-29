package dev.lcas.jetlagapp.bridge.media

import android.content.Context
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import dev.lcas.jetlagapp.bridge.AudioRecording
import dev.lcas.jetlagapp.bridge.AudioRecordingKind

/**
 * One AAC-LC mono recording in an M4A (05 §3.4). Calls must come from the
 * main thread. The result goes to `onDone` exactly once.
 */
class AudioCapture(
    context: Context,
    private val library: MediaLibrary,
    private val maxSeconds: Double,
    private val onLevel: (Double) -> Unit,
    private val onDone: (Result<AudioRecording>) -> Unit,
) {
    private val fileId = MediaLibrary.newFileId()
    private val file = library.makeDirectory(fileId).resolve("main.m4a")
    private val handler = Handler(Looper.getMainLooper())
    private val recorder: MediaRecorder = MediaRecorder(context)
    private var finished = false
    private var cancelled = false
    private var paused = false

    private val meter = object : Runnable {
        override fun run() {
            if (finished) return
            // Paused: no levels, so the live waveform stands still.
            if (paused) return run { handler.postDelayed(this, 100) }
            val amplitude = runCatching { recorder.maxAmplitude }.getOrDefault(0)
            onLevel((amplitude / 32767.0).coerceIn(0.0, 1.0))
            handler.postDelayed(this, 100)
        }
    }

    fun start() {
        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            recorder.setAudioChannels(1)
            recorder.setAudioSamplingRate(44_100)
            recorder.setAudioEncodingBitRate(48_000)
            recorder.setMaxDuration((maxSeconds * 1000).toInt())
            recorder.setOutputFile(file.path)
            recorder.setOnInfoListener { _, what, _ ->
                if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) stop()
            }
            recorder.prepare()
            recorder.start()
            handler.post(meter)
        } catch (e: Exception) {
            fail(MediaException.failed("recorder did not start"))
        }
    }

    fun stop() = end()

    /**
     * Pauses into the same file; `resume()` appends to it. The duration
     * limit counts recorded time only.
     */
    fun pause() {
        if (finished || paused) return
        if (runCatching { recorder.pause() }.isSuccess) paused = true
    }

    fun resume() {
        if (finished || !paused) return
        if (runCatching { recorder.resume() }.isSuccess) paused = false
    }

    fun cancel() {
        cancelled = true
        end()
    }

    private fun end() {
        if (finished) return
        finished = true
        handler.removeCallbacks(meter)
        val stopped = runCatching { recorder.stop() }.isSuccess
        recorder.release()
        if (cancelled) {
            library.remove(fileId)
            return onDone(Result.failure(MediaException.cancelled()))
        }
        if (!stopped) {
            library.remove(fileId)
            return onDone(Result.failure(MediaException.failed("recording failed")))
        }
        onDone(runCatching {
            val retriever = MediaMetadataRetriever()
            val seconds = try {
                retriever.setDataSource(file.path)
                (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) / 1000.0
            } finally {
                retriever.release()
            }
            AudioRecording(
                id = fileId,
                kind = AudioRecordingKind.Audio,
                mime = "audio/mp4",
                bytes = file.length(),
                sha256 = file.sha256(),
                duration = isoDuration(seconds),
            )
        })
    }

    private fun fail(error: MediaException) {
        finished = true
        recorder.release()
        library.remove(fileId)
        onDone(Result.failure(error))
    }
}
