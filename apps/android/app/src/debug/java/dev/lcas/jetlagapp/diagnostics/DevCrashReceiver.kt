package dev.lcas.jetlagapp.diagnostics

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper

/**
 * Debug builds only (05 §9.4). Forces the failures that crash capture reports:
 * `adb shell am broadcast -a app.jetlag.debug.DEV_CRASH -p <package> --es kind jvm`
 * throws on the main thread, `--es kind anr` blocks it, `--es kind exit` exits
 * the process the way `System.exit` does (a clean exit).
 * A native crash needs no code: `adb shell kill -SEGV <pid>`.
 */
class DevCrashReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getStringExtra("kind")) {
            "jvm" -> Handler(Looper.getMainLooper()).post { crashOnPurpose(2) }
            "anr" -> Handler(Looper.getMainLooper()).post { blockOnPurpose() }
            "exit" -> Handler(Looper.getMainLooper()).post { System.exit(0) }
        }
    }

    private fun crashOnPurpose(depth: Int) {
        if (depth > 0) crashOnPurpose(depth - 1)
        throw IllegalStateException("forced crash for diagnostics")
    }

    private fun blockOnPurpose() {
        Thread.sleep(60_000)
    }
}
