package dev.lcas.jetlagapp.push

import android.os.Build
import dev.lcas.jetlagapp.bridge.NotifPermissionAuthorization

/**
 * What the system says about notifications, as the bridge names it. Pure, so a
 * unit test can drive every combination; the plugin reads the inputs fresh on
 * each call, so a change made in the system settings shows at once.
 */
object NotificationPermissionState {
    /**
     * @param sdk `Build.VERSION.SDK_INT`.
     * @param runtimeGranted `POST_NOTIFICATIONS` is granted. Always true before
     *   Android 13, where the permission does not exist.
     * @param enabled `NotificationManagerCompat.areNotificationsEnabled()`: the
     *   app is not blocked in the system settings.
     * @param asked The app has shown the system prompt, or the system says it
     *   did (`shouldShowRequestPermissionRationale`).
     */
    fun of(sdk: Int, runtimeGranted: Boolean, enabled: Boolean, asked: Boolean): NotifPermissionAuthorization = when {
        runtimeGranted && enabled -> NotifPermissionAuthorization.Granted
        // Before Android 13 nobody asks: notifications are on unless turned off.
        sdk < Build.VERSION_CODES.TIRAMISU -> NotifPermissionAuthorization.Denied
        // Allowed at the permission, but blocked in the system settings.
        runtimeGranted -> NotifPermissionAuthorization.Denied
        // On Android 13+ the system has not been asked yet: it can still show the prompt.
        !asked -> NotifPermissionAuthorization.NotDetermined
        else -> NotifPermissionAuthorization.Denied
    }

    /** Whether `register` should show the system prompt, rather than reject at once. */
    fun canPrompt(sdk: Int, runtimeGranted: Boolean): Boolean =
        sdk >= Build.VERSION_CODES.TIRAMISU && !runtimeGranted
}
