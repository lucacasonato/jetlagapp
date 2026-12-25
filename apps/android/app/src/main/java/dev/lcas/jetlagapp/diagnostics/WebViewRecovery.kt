package dev.lcas.jetlagapp.diagnostics

import android.app.Activity
import android.webkit.WebView

/**
 * The shell's answer to a lost render process (05 §9.4): record it, recreate
 * the activity (and with it the web view, which can't be used any more), load
 * the route the page was on, and record when the page is back.
 */
object WebViewRecovery {
    /** The page the web view was on when its renderer went. Held in memory only. */
    @Volatile
    private var pendingRoute: String? = null

    /**
     * Called from `onRenderProcessGone`. Returns true if the shell recovers,
     * which tells Android not to kill the app. It doesn't when the renderer
     * keeps dying: recreating would loop.
     */
    fun onRenderProcessGone(
        activity: Activity?,
        view: WebView,
        crashed: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        val log = WebViewCrashLog.of(view.context)
        log.recordTermination(nowMs, crashed)
        if (activity == null || !log.shouldRecover(nowMs)) return false
        pendingRoute = runCatching { view.url }.getOrNull()
        activity.runOnUiThread { activity.recreate() }
        return true
    }

    /** The route to open in the recreated web view, once. */
    fun takeRoute(): String? = pendingRoute.also { pendingRoute = null }

    /** Called when a page has loaded. */
    fun onPageFinished(activity: Activity?, nowMs: Long = System.currentTimeMillis()) {
        val context = activity ?: return
        val log = WebViewCrashLog.of(context)
        if (log.awaitingRecovery()) log.recordRecovery(nowMs)
    }
}
