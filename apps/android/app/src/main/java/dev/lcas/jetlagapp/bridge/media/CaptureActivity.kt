package dev.lcas.jetlagapp.bridge.media

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.PendingRecording
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import dev.lcas.jetlagapp.R
import java.io.File

/**
 * Full-screen camera for answers (05 §1.7, §3.4). It always uses the default
 * back camera at 1x, with no zoom controls and the sensor's normal 4:3 aspect
 * ratio, because photo questions require exactly that.
 *
 * The raw file goes to the app's private cache and its path comes back in the
 * result; `MediaStripper` strips it and the raw file is deleted. The controls
 * are icons; their labels come from the generated string resources.
 */
class CaptureActivity : ComponentActivity() {
    companion object {
        const val EXTRA_MODE = "mode"
        const val EXTRA_MAX_SECONDS = "maxSeconds"
        const val EXTRA_MAX_EDGE = "maxEdge"
        const val EXTRA_OUTPUT = "output"
        const val EXTRA_ERROR = "error"
        const val MODE_PHOTO = "photo"
        const val MODE_VIDEO = "video"
    }

    private lateinit var previewView: PreviewView
    private lateinit var shutter: ImageButton
    private lateinit var timeLabel: TextView
    private var imageCapture: ImageCapture? = null
    private var videoCapture: VideoCapture<Recorder>? = null
    private var recording: Recording? = null
    private var recordingFile: File? = null
    private var cancelling = false
    private var finished = false
    private val mode by lazy { intent.getStringExtra(EXTRA_MODE) ?: MODE_PHOTO }
    private val ticker = object : Runnable {
        override fun run() {
            val elapsed = (SystemClock.elapsedRealtime() - recordingStartedAt) / 1000
            timeLabel.text = String.format(java.util.Locale.ROOT, "%d:%02d", elapsed / 60, elapsed % 60)
            timeLabel.postDelayed(this, 250)
        }
    }
    private var recordingStartedAt = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.BLACK
        val density = resources.displayMetrics.density
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        previewView = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FIT_CENTER }
        root.addView(previewView, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)

        shutter = ImageButton(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(if (mode == MODE_VIDEO) Color.RED else Color.WHITE)
                setStroke((4 * density).toInt(), Color.WHITE)
            }
            contentDescription = getString(
                if (mode == MODE_VIDEO) R.string.native_capture_recordStart else R.string.native_capture_shutter,
            )
            setOnClickListener { onShutter() }
        }
        val size = (72 * density).toInt()
        root.addView(
            shutter,
            FrameLayout.LayoutParams(size, size, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                bottomMargin = (32 * density).toInt()
            },
        )

        val close = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = getString(R.string.native_capture_close)
            setOnClickListener { onClose() }
        }
        root.addView(
            close,
            FrameLayout.LayoutParams((48 * density).toInt(), (48 * density).toInt(), Gravity.TOP or Gravity.START).apply {
                topMargin = (36 * density).toInt()
                marginStart = (12 * density).toInt()
            },
        )

        timeLabel = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 17f
            visibility = View.GONE
        }
        root.addView(
            timeLabel,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL,
            ).apply { topMargin = (48 * density).toInt() },
        )
        setContentView(root)
        startCamera()
    }

    private fun startCamera() {
        val providerFuture = ProcessCameraProvider.getInstance(this)
        providerFuture.addListener({
            val provider = providerFuture.get()
            val preview = Preview.Builder().build().also { it.surfaceProvider = previewView.surfaceProvider }
            // The default back camera. Zoom is never touched, so it stays at 1x.
            val selector = CameraSelector.DEFAULT_BACK_CAMERA
            try {
                provider.unbindAll()
                if (mode == MODE_VIDEO) {
                    val maxEdge = intent.getIntExtra(EXTRA_MAX_EDGE, 1280)
                    val quality = when {
                        maxEdge >= 1600 -> Quality.FHD
                        maxEdge >= 1000 -> Quality.HD
                        else -> Quality.SD
                    }
                    val recorder = Recorder.Builder()
                        .setQualitySelector(
                            QualitySelector.from(quality, androidx.camera.video.FallbackStrategy.lowerQualityOrHigherThan(quality)),
                        )
                        .setTargetVideoEncodingBitRate(targetBitRate())
                        .build()
                    val capture = VideoCapture.withOutput(recorder)
                    videoCapture = capture
                    provider.bindToLifecycle(this, selector, preview, capture)
                } else {
                    val capture = ImageCapture.Builder()
                        .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                        .build()
                    imageCapture = capture
                    provider.bindToLifecycle(this, selector, preview, capture)
                }
            } catch (e: Exception) {
                complete(error = "camera unavailable")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    /** Keeps the longest allowed recording under the server's 250 MiB limit. */
    private fun targetBitRate(): Int {
        val seconds = intent.getDoubleExtra(EXTRA_MAX_SECONDS, 60.0).coerceAtLeast(1.0)
        val budgetBits = 200.0 * 1024 * 1024 * 8
        return minOf(8_000_000.0, budgetBits / seconds).toInt()
    }

    private fun onShutter() {
        if (mode == MODE_VIDEO) {
            if (recording != null) recording?.stop() else startRecording()
        } else {
            takePhoto()
        }
    }

    private fun takePhoto() {
        val capture = imageCapture ?: return
        shutter.isEnabled = false
        val file = MediaLibrary(this).newRawFile("jpg")
        // No location is attached: the metadata object is left empty.
        capture.takePicture(
            ImageCapture.OutputFileOptions.Builder(file).build(),
            ContextCompat.getMainExecutor(this),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) = complete(output = file)
                override fun onError(exception: ImageCaptureException) = complete(error = "photo failed")
            },
        )
    }

    private fun startRecording() {
        val capture = videoCapture ?: return
        val file = MediaLibrary(this).newRawFile("mp4")
        recordingFile = file
        val seconds = intent.getDoubleExtra(EXTRA_MAX_SECONDS, 60.0)
        var pending: PendingRecording = capture.output
            .prepareRecording(this, FileOutputOptions.Builder(file).setDurationLimitMillis((seconds * 1000).toLong()).build())
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            pending = pending.withAudioEnabled()
        }
        recording = pending.start(ContextCompat.getMainExecutor(this)) { event ->
            if (event is VideoRecordEvent.Finalize) {
                timeLabel.removeCallbacks(ticker)
                when {
                    cancelling -> {
                        file.delete()
                        complete(cancelled = true)
                    }
                    // Reaching the duration limit is a normal end.
                    event.error == VideoRecordEvent.Finalize.ERROR_NONE ||
                        event.error == VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED -> complete(output = file)
                    else -> {
                        file.delete()
                        complete(error = "recording failed")
                    }
                }
            }
        }
        recordingStartedAt = SystemClock.elapsedRealtime()
        timeLabel.visibility = View.VISIBLE
        timeLabel.post(ticker)
        shutter.contentDescription = getString(R.string.native_capture_recordStop)
        (shutter.background as GradientDrawable).cornerRadius = 12 * resources.displayMetrics.density
        (shutter.background as GradientDrawable).shape = GradientDrawable.RECTANGLE
    }

    private fun onClose() {
        if (recording != null) {
            cancelling = true
            recording?.stop()
        } else {
            complete(cancelled = true)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = onClose()

    private fun complete(output: File? = null, error: String? = null, cancelled: Boolean = false) {
        if (finished) return
        finished = true
        val data = Intent().apply {
            if (output != null) putExtra(EXTRA_OUTPUT, output.path)
            if (error != null) putExtra(EXTRA_ERROR, error)
        }
        setResult(if (output != null) Activity.RESULT_OK else Activity.RESULT_CANCELED, data.apply {
            if (cancelled) putExtra(EXTRA_ERROR, "cancelled")
        })
        finish()
    }
}
