package dev.lcas.jetlagapp.shell

import java.util.Locale
import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * What the page lays out around, in CSS pixels: the system bars and cutout on
 * each edge, and how far the on-screen keyboard reaches up from the bottom.
 */
data class PageInsets(
    val top: Int = 0,
    val right: Int = 0,
    val bottom: Int = 0,
    val left: Int = 0,
    val keyboard: Int = 0,
) {
    companion object {
        /**
         * From physical pixels. Bars round up like Chromium does for
         * `env(safe-area-inset-*)`, so nothing slips under them.
         */
        fun fromPixels(
            top: Int, right: Int, bottom: Int, left: Int, keyboard: Int, density: Float,
        ): PageInsets {
            fun bar(px: Int) = ceil(px / density).toInt()
            return PageInsets(bar(top), bar(right), bar(bottom), bar(left), (keyboard / density).roundToInt())
        }
    }
}

/**
 * The page's side of the insets: the CSS variables the iOS shell sets too
 * (`--wp-inset-*`, `--wp-keyboard-*`) and its `keyboardinset` event.
 */
object InsetsScript {
    /**
     * The IME's own curve while an app follows its animation (InsetsController's
     * SYNC_IME_INTERPOLATOR): the page's padding then moves with the keyboard's edge.
     */
    const val KEYBOARD_EASING = "cubic-bezier(0.2,0,0,1)"

    /** The name of the JavaScript interface that answers the current insets. */
    const val INTERFACE = "JetlagInsets"

    private fun setters(insets: PageInsets, keyboardDuration: Double): String = String.format(
        Locale.US,
        "var s=r.style;" +
            "s.setProperty('--wp-inset-top','%dpx');" +
            "s.setProperty('--wp-inset-end','%dpx');" +
            "s.setProperty('--wp-inset-bottom','%dpx');" +
            "s.setProperty('--wp-inset-start','%dpx');" +
            "s.setProperty('--wp-keyboard-duration','%.3fs');" +
            "s.setProperty('--wp-keyboard-easing','%s');" +
            "s.setProperty('--wp-keyboard-inset','%dpx');",
        insets.top, insets.right, insets.bottom, insets.left,
        keyboardDuration, KEYBOARD_EASING, insets.keyboard,
    )

    /**
     * Sets the variables on `<html>`. A change of the keyboard also fires
     * `keyboardinset` on `window`. A snap is laid out at once, so a change that
     * follows before the next frame moves on from the snapped place.
     */
    fun update(insets: PageInsets, keyboardDuration: Double, keyboardChanged: Boolean): String {
        val commit = if (keyboardDuration == 0.0) "void r.offsetHeight;" else ""
        val event = if (keyboardChanged) {
            String.format(
                Locale.US,
                "window.dispatchEvent(new CustomEvent('keyboardinset',{detail:{bottom:%d,duration:%.3f}}));",
                insets.keyboard, keyboardDuration,
            )
        } else ""
        return "(function(){var r=document.documentElement;if(!r)return;" +
            setters(insets, keyboardDuration) + commit + event + "})();"
    }

    /**
     * Runs at document start: the page's first layout already has the insets,
     * and the page learns that the shell reports the keyboard, so it does not
     * measure the visual viewport itself. `<html>` may not exist yet.
     */
    const val DOCUMENT_START = "(function(){var i=window.$INTERFACE;if(!i)return;" +
        "function apply(){var r=document.documentElement;if(!r)return false;" +
        "var v=JSON.parse(i.current()),s=r.style;" +
        "s.setProperty('--wp-inset-top',v.top+'px');" +
        "s.setProperty('--wp-inset-end',v.right+'px');" +
        "s.setProperty('--wp-inset-bottom',v.bottom+'px');" +
        "s.setProperty('--wp-inset-start',v.left+'px');" +
        "s.setProperty('--wp-keyboard-duration','0s');" +
        "s.setProperty('--wp-keyboard-easing','$KEYBOARD_EASING');" +
        "s.setProperty('--wp-keyboard-inset',v.keyboard+'px');return true;}" +
        "if(!apply()){new MutationObserver(function(_,o){if(apply())o.disconnect();})" +
        ".observe(document,{childList:true});}})();"

    /** The answer of [INTERFACE]'s `current()`. */
    fun json(insets: PageInsets): String = String.format(
        Locale.US,
        "{\"top\":%d,\"right\":%d,\"bottom\":%d,\"left\":%d,\"keyboard\":%d}",
        insets.top, insets.right, insets.bottom, insets.left, insets.keyboard,
    )
}
