package dev.lcas.jetlagapp.bridge.device

import android.content.Context
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.appcompat.app.AppCompatDelegate
import dev.lcas.jetlagapp.bridge.AppearanceMode
import dev.lcas.jetlagapp.bridge.HapticImpactStyle
import dev.lcas.jetlagapp.bridge.HapticNotifyKind

/**
 * The appearance setting (03 §2.5, P6) on the native side. The page sends it with
 * `appearance.set`; it is kept here too, because the page's own copy is in web
 * storage the shell cannot read before the first frame. AppCompat's night mode
 * carries it to the theme, the window background and the page's
 * `prefers-color-scheme`; `MainActivity` restyles the system bars when it changes.
 */
object Appearance {
    private const val PREFS = "jetlag.appearance"
    private const val KEY = "mode"

    fun stored(context: Context): AppearanceMode {
        val value = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        return AppearanceMode.entries.firstOrNull { it.name.equals(value, ignoreCase = true) } ?: AppearanceMode.System
    }

    fun nightMode(mode: AppearanceMode): Int = when (mode) {
        AppearanceMode.System -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        AppearanceMode.Light -> AppCompatDelegate.MODE_NIGHT_NO
        AppearanceMode.Dark -> AppCompatDelegate.MODE_NIGHT_YES
    }

    /** At launch, before any activity draws. */
    fun applyStored(context: Context) {
        AppCompatDelegate.setDefaultNightMode(nightMode(stored(context)))
    }

    /** Keeps the setting and applies it. On the main thread. */
    fun set(context: Context, mode: AppearanceMode) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY, mode.name.lowercase()).apply()
        val night = nightMode(mode)
        if (AppCompatDelegate.getDefaultNightMode() != night) AppCompatDelegate.setDefaultNightMode(night)
    }
}

/** The system's haptic feedback, played on a view. It follows the system's touch feedback setting. */
object Haptics {
    /**
     * An impact. With an intensity, and where the vibrator plays composition
     * primitives (Android 12 and later), the primitive is scaled to it, as
     * UIKit's `impactOccurred(intensity:)` is. Otherwise the view's own
     * feedback, which has one strength per constant.
     */
    fun impact(view: View, style: HapticImpactStyle, intensity: Double? = null) {
        if (intensity != null && scaledImpact(view, style, intensity)) return
        view.performHapticFeedback(
            when (style) {
                HapticImpactStyle.Light, HapticImpactStyle.Soft -> HapticFeedbackConstants.KEYBOARD_TAP
                HapticImpactStyle.Medium, HapticImpactStyle.Rigid -> HapticFeedbackConstants.VIRTUAL_KEY
                HapticImpactStyle.Heavy -> HapticFeedbackConstants.LONG_PRESS
            },
        )
    }

    /** Plays a scaled primitive. False when this device cannot, so the caller falls back. */
    private fun scaledImpact(view: View, style: HapticImpactStyle, intensity: Double): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
        // The vibrator does not follow the touch feedback setting by itself.
        val enabled = Settings.System.getInt(view.context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0
        if (!enabled) return true
        val vibrator = view.context.getSystemService(VibratorManager::class.java)?.defaultVibrator ?: return false
        val primitive = when (style) {
            HapticImpactStyle.Light, HapticImpactStyle.Soft -> VibrationEffect.Composition.PRIMITIVE_TICK
            HapticImpactStyle.Medium, HapticImpactStyle.Rigid -> VibrationEffect.Composition.PRIMITIVE_CLICK
            HapticImpactStyle.Heavy -> VibrationEffect.Composition.PRIMITIVE_THUD
        }
        if (!vibrator.hasVibrator() || !vibrator.areAllPrimitivesSupported(primitive)) return false
        val effect = VibrationEffect.startComposition().addPrimitive(primitive, intensity.toFloat()).compose()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // Touch usage: the system's touch feedback strength applies.
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
        } else {
            vibrator.vibrate(effect)
        }
        return true
    }

    fun notify(view: View, kind: HapticNotifyKind) {
        val constant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            when (kind) {
                HapticNotifyKind.Success -> HapticFeedbackConstants.CONFIRM
                HapticNotifyKind.Warning, HapticNotifyKind.Error -> HapticFeedbackConstants.REJECT
            }
        } else {
            HapticFeedbackConstants.LONG_PRESS
        }
        view.performHapticFeedback(constant)
    }

    fun selection(view: View) {
        view.performHapticFeedback(
            if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.SEGMENT_TICK else HapticFeedbackConstants.CLOCK_TICK,
        )
    }
}
