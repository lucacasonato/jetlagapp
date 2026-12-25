package dev.lcas.jetlagapp.diagnostics

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.BridgeProtocol
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/**
 * Native crash and ANR reports (05 §9.4). Reports end up in a spool directory
 * and are sent to `POST /v1/telemetry/errors` from native code, not through the
 * courier (its allow-list is for intents).
 *
 * - JVM crashes: a default uncaught exception handler writes the report, with
 *   its stack, to the spool before the process dies. `ApplicationExitInfo` has
 *   no stack for them.
 * - Native crashes and ANRs (API 30+): on the next launch, [collectExits] reads
 *   `ApplicationExitInfo` entries newer than the last one processed, so
 *   nothing is reported twice. Native crashes carry the tombstone (API 31+),
 *   ANRs the trace.
 *
 * The upload runs as unique WorkManager work with a network constraint, so a
 * launch without a connection sends the reports later.
 */
object CrashReporter {
    private const val PREFS = "jetlag.diagnostics"
    private const val KEY_LAST_EXIT = "lastExitTimestamp"
    private const val KEY_LAST_JVM_CRASH = "lastJvmCrashAt"
    private const val KEY_DEVICE = "deviceId"
    private const val WORK = "jetlag-diagnostics-upload"
    /** A JVM crash that the handler wrote and the exit info of the same death are this close. */
    private const val SAME_CRASH_MS = 15_000L

    const val MAX_BATCH = 20
    const val MAX_BODY_BYTES = 60 * 1024
    /** Unsent reports kept on the device; the oldest are dropped. */
    const val MAX_SPOOLED = 50

    /** Called from `Application.onCreate`, before anything else runs. */
    fun install(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                recordJvmCrash(app, throwable)
            } catch (_: Throwable) {
                // Never make a crash worse.
            }
            previous?.uncaughtException(thread, throwable)
        }
        schedule(app)
    }

    /** Queues the collection and upload. Safe to call again. */
    fun schedule(context: Context) {
        val request = OneTimeWorkRequestBuilder<DiagnosticsWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(androidx.work.BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(WORK, ExistingWorkPolicy.KEEP, request)
    }

    // ---- Spool ----

    private fun spoolDir(context: Context): File =
        File(context.noBackupFilesDir, "jetlag-diagnostics").also { it.mkdirs() }

    private fun spooled(context: Context): List<File> =
        spoolDir(context).listFiles { f -> f.extension == "json" }.orEmpty().sortedBy { it.name }

    internal fun reportContext(context: Context): ReportContext {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val tablet = context.resources.configuration.smallestScreenWidthDp >= 600
        return ReportContext(
            nativeBuild = info.longVersionCode,
            bridgeMajor = BridgeProtocol.VERSION.major,
            bridgeMinor = BridgeProtocol.VERSION.minor,
            osVersion = "Android ${Build.VERSION.RELEASE}",
            modelClass = if (tablet) "tablet" else "phone",
        )
    }

    private fun spool(context: Context, report: ErrorReport) {
        val dir = spoolDir(context)
        val file = File(dir, "${report.occurredAtMs}-${UUID.randomUUID().toString().take(8)}.json")
        val temp = File(dir, "${file.name}.tmp")
        temp.writeText(report.toJson(reportContext(context)).toString())
        temp.renameTo(file)
        spooled(context).dropLast(MAX_SPOOLED).forEach { it.delete() }
    }

    private fun recordJvmCrash(context: Context, throwable: Throwable) {
        val now = System.currentTimeMillis()
        // Marks the death, so its exit info is not reported again.
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(KEY_LAST_JVM_CRASH, now).commit()
        spool(context, ExitReports.fromThrowable(throwable, now))
    }

    // ---- ApplicationExitInfo ----

    /** Spools native crashes and ANRs that ended earlier runs. API 30+. */
    fun collectExits(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val last = prefs.getLong(KEY_LAST_EXIT, 0L)
        val lastJvm = prefs.getLong(KEY_LAST_JVM_CRASH, 0L)
        val exits = manager.getHistoricalProcessExitReasons(context.packageName, 0, 0)
            .filter { it.timestamp > last && it.processName == context.packageName }
            .sortedBy { it.timestamp }
        for (exit in exits) {
            val report = reportFor(context, exit, lastJvm) ?: continue
            spool(context, report)
        }
        exits.lastOrNull()?.let { prefs.edit().putLong(KEY_LAST_EXIT, it.timestamp).apply() }
    }

    private fun reportFor(context: Context, exit: ApplicationExitInfo, lastJvmCrashAt: Long): ErrorReport? {
        val at = exit.timestamp
        return when (exit.reason) {
            // The handler already wrote the stack. Without one (the handler
            // never ran), the exit info still says that it happened.
            ApplicationExitInfo.REASON_CRASH ->
                if (kotlin.math.abs(at - lastJvmCrashAt) < SAME_CRASH_MS) {
                    null
                } else {
                    ErrorReport("native_crash", at, "JvmCrash", exit.description.orEmpty(), emptyList())
                }
            ApplicationExitInfo.REASON_CRASH_NATIVE -> {
                val tombstone = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    runCatching { exit.traceInputStream?.use { it.readBytes() } }.getOrNull()
                } else {
                    null
                }
                if (tombstone == null) {
                    ErrorReport("native_crash", at, "NativeCrash", exit.description.orEmpty(), emptyList())
                } else {
                    ExitReports.nativeCrash(tombstone, at)
                }
            }
            ApplicationExitInfo.REASON_ANR -> {
                val trace = runCatching { exit.traceInputStream?.use { it.readBytes().decodeToString() } }.getOrNull()
                ExitReports.anr(trace, exit.description, context.packageName, at)
            }
            else -> null
        }
    }

    // ---- Upload ----

    /** A random id for this install, only used by the server to rate-limit. */
    private fun deviceId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.getString(KEY_DEVICE, null) ?: UUID.randomUUID().toString().replace("-", "").also {
            prefs.edit().putString(KEY_DEVICE, it).apply()
        }
    }

    enum class Outcome { DONE, RETRY }

    /** Sends the spool in batches. A batch the server accepts, or refuses as invalid, is deleted. */
    fun upload(context: Context, host: String = BuildConfig.JETLAG_API_HOST): Outcome {
        if (host.isEmpty()) return Outcome.DONE
        val id = deviceId(context)
        while (true) {
            val files = ArrayList<File>()
            val bodies = ArrayList<String>()
            var size = 64
            for (file in spooled(context)) {
                val text = runCatching { file.readText() }.getOrNull()
                if (text == null || runCatching { Json.parseToJsonElement(text).jsonObject }.isFailure) {
                    file.delete()
                    continue
                }
                if (size + text.length + 1 > MAX_BODY_BYTES && files.isNotEmpty()) break
                files.add(file)
                bodies.add(text)
                size += text.length + 1
                if (files.size == MAX_BATCH) break
            }
            if (files.isEmpty()) return Outcome.DONE
            val body = """{"deviceId":"$id","reports":[${bodies.joinToString(",")}]}""".toByteArray()
            val status = try {
                post("https://$host/v1/telemetry/errors", body)
            } catch (_: IOException) {
                return Outcome.RETRY
            }
            // Accepted, or refused as invalid (it will never be accepted).
            // Anything else, such as 429, 5xx or a proxy's error page, stays
            // spooled for a later run.
            if (status !in 200..299 && status != 400 && status != 413 && status != 422) return Outcome.RETRY
            files.forEach { it.delete() }
        }
    }

    /** A UUID v7: 48 bits of Unix milliseconds, then random bits. */
    internal fun uuidV7(nowMs: Long = System.currentTimeMillis()): String {
        val bytes = ByteArray(16)
        java.security.SecureRandom().nextBytes(bytes)
        for (i in 0 until 6) bytes[i] = (nowMs shr (8 * (5 - i))).toByte()
        bytes[6] = ((bytes[6].toInt() and 0x0f) or 0x70).toByte()
        bytes[8] = ((bytes[8].toInt() and 0x3f) or 0x80).toByte()
        val hex = bytes.joinToString("") { "%02x".format(it) }
        return "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}"
    }

    private fun post(url: String, body: ByteArray): Int {
        val http = URL(url).openConnection() as HttpURLConnection
        try {
            http.requestMethod = "POST"
            http.doOutput = true
            http.connectTimeout = 15_000
            http.readTimeout = 30_000
            http.setFixedLengthStreamingMode(body.size)
            http.setRequestProperty("content-type", "application/json")
            // Every non-GET request takes one, a UUID v7.
            http.setRequestProperty("idempotency-key", uuidV7())
            http.outputStream.use { it.write(body) }
            val status = http.responseCode
            (if (status in 200..299) http.inputStream else http.errorStream)?.use { it.readBytes() }
            return status
        } finally {
            http.disconnect()
        }
    }
}

/** Collects the exit reasons of earlier runs and sends the spool. */
class DiagnosticsWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        runCatching { CrashReporter.collectExits(applicationContext) }
        return when (CrashReporter.upload(applicationContext)) {
            CrashReporter.Outcome.DONE -> Result.success()
            CrashReporter.Outcome.RETRY -> Result.retry()
        }
    }
}
