package dev.lcas.jetlagapp.diagnostics

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import dev.lcas.jetlagapp.bridge.SessionEnd
import dev.lcas.jetlagapp.bridge.SessionEndKind

/**
 * How the previous session ended (`diagnostics.lastSessionEnd`, 05 §9.4).
 *
 * API 30+ asks `ApplicationExitInfo`, which records why the system ended the
 * last process. Before that, only the JVM crash handler leaves a mark, so a
 * session is a crash or unknown. Only the kind and the time leave this class:
 * exit descriptions can hold paths and are never kept.
 */
object SessionEnds {
    private const val PREFS = "jetlag.diagnostics"
    private const val KEY_STARTED = "sessionStartedAt"
    private const val KEY_JVM_CRASH = "lastJvmCrashAt"

    /** The previous session's end, resolved once per process. */
    @Volatile
    private var resolved: SessionEnd? = null

    /**
     * Called from `Application.onCreate`. Reads the previous session's marks
     * before this session overwrites them.
     */
    fun start(context: Context, nowMs: Long = System.currentTimeMillis()) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previousStart = prefs.getLong(KEY_STARTED, 0L)
        val lastCrash = prefs.getLong(KEY_JVM_CRASH, 0L)
        prefs.edit().putLong(KEY_STARTED, nowMs).apply()
        resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fromExits(context)
        } else {
            fromMarks(previousStart, lastCrash)
        }
    }

    /** What `start` resolved. `unknown` if it never ran. */
    fun last(): SessionEnd = resolved ?: SessionEnd(SessionEndKind.Unknown)

    private fun fromExits(context: Context): SessionEnd {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val exit = runCatching {
            manager.getHistoricalProcessExitReasons(context.packageName, 0, 0)
                .filter { it.processName == context.packageName }
                .maxByOrNull { it.timestamp }
        }.getOrNull() ?: return SessionEnd(SessionEndKind.Unknown)
        return fromExit(exit.reason, exit.description, exit.timestamp)
    }

    /** The kind for an `ApplicationExitInfo` reason. */
    fun kindForReason(reason: Int, description: String?): SessionEndKind = when (reason) {
        ApplicationExitInfo.REASON_EXIT_SELF -> SessionEndKind.Clean
        ApplicationExitInfo.REASON_CRASH,
        ApplicationExitInfo.REASON_CRASH_NATIVE,
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> SessionEndKind.Crash
        ApplicationExitInfo.REASON_ANR -> SessionEndKind.Anr
        ApplicationExitInfo.REASON_USER_REQUESTED -> SessionEndKind.UserForceQuit
        // Swiping the app away from recents: some builds report it as OTHER.
        ApplicationExitInfo.REASON_OTHER ->
            if (description?.contains("remove task", ignoreCase = true) == true) {
                SessionEndKind.UserForceQuit
            } else {
                SessionEndKind.Unknown
            }
        // Low memory kills, resource limits, permission revocation, a freezer
        // kill, and an app update or state change all end the process on the
        // system's initiative.
        ApplicationExitInfo.REASON_LOW_MEMORY,
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
        ApplicationExitInfo.REASON_PERMISSION_CHANGE,
        ApplicationExitInfo.REASON_DEPENDENCY_DIED,
        ApplicationExitInfo.REASON_USER_STOPPED,
        ApplicationExitInfo.REASON_SIGNALED,
        ApplicationExitInfo.REASON_FREEZER,
        ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE,
        ApplicationExitInfo.REASON_PACKAGE_UPDATED -> SessionEndKind.KilledBySystem
        else -> SessionEndKind.Unknown
    }

    fun fromExit(reason: Int, description: String?, atMs: Long) =
        SessionEnd(kindForReason(reason, description), ErrorReport.instant(atMs))

    /**
     * Before API 30: a crash if the handler wrote its mark during the
     * previous session, otherwise nothing is known.
     */
    fun fromMarks(previousStartMs: Long, lastJvmCrashMs: Long): SessionEnd =
        if (previousStartMs > 0 && lastJvmCrashMs >= previousStartMs) {
            SessionEnd(SessionEndKind.Crash, ErrorReport.instant(lastJvmCrashMs))
        } else {
            SessionEnd(SessionEndKind.Unknown)
        }
}
