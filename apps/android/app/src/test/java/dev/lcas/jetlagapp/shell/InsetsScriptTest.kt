package dev.lcas.jetlagapp.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InsetsScriptTest {
    @Test
    fun barsRoundUpAndTheKeyboardRounds() {
        // 97 px at density 2.8125 is 34.5 CSS pixels: the bar takes 35.
        val insets = PageInsets.fromPixels(97, 0, 63, 0, keyboard = 790, density = 2.8125f)
        assertEquals(PageInsets(top = 35, right = 0, bottom = 23, left = 0, keyboard = 281), insets)
    }

    @Test
    fun anUpdateSetsEveryVariable() {
        val script = InsetsScript.update(PageInsets(24, 1, 16, 2, 300), 0.285, keyboardChanged = false)
        assertTrue(script.contains("'--wp-inset-top','24px'"))
        assertTrue(script.contains("'--wp-inset-end','1px'"))
        assertTrue(script.contains("'--wp-inset-bottom','16px'"))
        assertTrue(script.contains("'--wp-inset-start','2px'"))
        assertTrue(script.contains("'--wp-keyboard-inset','300px'"))
        assertTrue(script.contains("'--wp-keyboard-duration','0.285s'"))
        assertTrue(script.contains("'--wp-keyboard-easing','${InsetsScript.KEYBOARD_EASING}'"))
        // Animated: no forced layout, and no event without a keyboard change.
        assertFalse(script.contains("offsetHeight"))
        assertFalse(script.contains("keyboardinset"))
    }

    @Test
    fun aKeyboardChangeFiresTheEvent() {
        val script = InsetsScript.update(PageInsets(keyboard = 300), 0.0, keyboardChanged = true)
        assertTrue(script.contains("new CustomEvent('keyboardinset',{detail:{bottom:300,duration:0.000}})"))
        // A snap is laid out before the event.
        assertTrue(script.indexOf("offsetHeight") < script.indexOf("keyboardinset"))
    }

    @Test
    fun theInterfaceAnswersJson() {
        assertEquals(
            "{\"top\":24,\"right\":0,\"bottom\":16,\"left\":0,\"keyboard\":0}",
            InsetsScript.json(PageInsets(top = 24, bottom = 16)),
        )
    }
}
