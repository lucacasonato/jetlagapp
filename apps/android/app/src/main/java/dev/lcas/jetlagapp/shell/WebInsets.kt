package dev.lcas.jetlagapp.shell

import android.app.Activity
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * The one place the Android shell handles window insets, as the iOS shell does
 * (NAT-10): the window is edge to edge, the web view keeps its size, and the
 * page lays out around the system bars and the keyboard from CSS variables
 * (`--wp-inset-*`, `--wp-keyboard-*`, see [InsetsScript]).
 *
 * The web view never resizes for the keyboard: a resize re-rasterises the page
 * and moves its content once, before or after the keyboard has moved, which
 * showed as a jump and a blank frame. Instead the keyboard's final height goes
 * to the page when its animation starts: at once while it opens, and with the
 * animation's duration while it closes, so the page's padding follows with a
 * CSS transition on the IME's curve.
 *
 * The web view gets the bar and cutout insets as they are, so on WebView 140+
 * `env(safe-area-inset-*)` agrees with the variables. It gets no IME insets
 * (zero, not consumed, so its inset state stays current): otherwise it shrinks
 * its visual viewport for the keyboard.
 */
class WebInsets(
    private val activity: Activity,
    private val webView: WebView,
    private val origin: String,
    private val evaluate: (String) -> Unit,
) {
    @Volatile
    private var current = PageInsets()

    /** The IME animation in progress, between `onPrepare` and `onEnd`. */
    private var imeAnimation: WindowInsetsAnimationCompat? = null

    /** Before the first page load: the page reads the insets at document start. */
    fun install() {
        webView.addJavascriptInterface(Bridge(), InsetsScript.INTERFACE)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, InsetsScript.DOCUMENT_START, setOf(origin))
        }
        val decor = activity.window.decorView
        ViewCompat.setOnApplyWindowInsetsListener(decor, ::onApply)
        ViewCompat.setWindowInsetsAnimationCallback(decor, ImeFollower())
        ViewCompat.requestApplyInsets(decor)
    }

    /** After a page has loaded without the document-start script (an old WebView). */
    fun republish() {
        evaluate(InsetsScript.update(current, 0.0, keyboardChanged = true))
    }

    private fun onApply(view: View, insets: WindowInsetsCompat): WindowInsetsCompat {
        view.setPadding(0, 0, 0, 0)
        // During an IME animation `onStart` publishes, with its duration.
        if (imeAnimation == null) publish(insets, 0.0)
        return WindowInsetsCompat.Builder(insets)
            .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
            .setVisible(WindowInsetsCompat.Type.ime(), false)
            .build()
    }

    private fun publish(insets: WindowInsetsCompat, duration: Double) {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val ime = if (insets.isVisible(WindowInsetsCompat.Type.ime())) {
            insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
        } else 0
        val next = PageInsets.fromPixels(
            bars.top, bars.right, bars.bottom, bars.left, ime,
            activity.resources.displayMetrics.density,
        )
        val previous = current
        if (next == previous) return
        current = next
        val keyboardChanged = next.keyboard != previous.keyboard
        // As on iOS: a keyboard that opens is taken at once, so actions pinned
        // above it are never behind it while it rises (the script reaches the
        // page a frame or two after the IME starts moving). A keyboard that
        // closes, or changes height while open, is followed with its animation.
        val opening = previous.keyboard == 0 && next.keyboard > 0
        val keyboardDuration = if (keyboardChanged && !opening) duration else 0.0
        evaluate(InsetsScript.update(next, keyboardDuration, keyboardChanged))
    }

    private inner class ImeFollower :
        WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
        override fun onPrepare(animation: WindowInsetsAnimationCompat) {
            if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) imeAnimation = animation
        }

        override fun onStart(
            animation: WindowInsetsAnimationCompat,
            bounds: WindowInsetsAnimationCompat.BoundsCompat,
        ): WindowInsetsAnimationCompat.BoundsCompat {
            if (animation === imeAnimation) {
                // The hierarchy has the end state now: the keyboard's final height.
                ViewCompat.getRootWindowInsets(activity.window.decorView)?.let {
                    publish(it, animation.durationMillis / 1000.0)
                }
            }
            return bounds
        }

        override fun onProgress(
            insets: WindowInsetsCompat,
            running: MutableList<WindowInsetsAnimationCompat>,
        ): WindowInsetsCompat = insets

        override fun onEnd(animation: WindowInsetsAnimationCompat) {
            if (animation !== imeAnimation) return
            imeAnimation = null
            // A cancelled animation ends somewhere else than it was going.
            ViewCompat.getRootWindowInsets(activity.window.decorView)?.let { publish(it, 0.0) }
        }
    }

    /** Read by [InsetsScript.DOCUMENT_START], on WebView's own thread. */
    private inner class Bridge {
        @JavascriptInterface
        fun current(): String = InsetsScript.json(current)
    }
}
