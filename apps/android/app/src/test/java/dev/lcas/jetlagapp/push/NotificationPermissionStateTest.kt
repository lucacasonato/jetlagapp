package dev.lcas.jetlagapp.push

import dev.lcas.jetlagapp.bridge.NotifPermissionAuthorization.Denied
import dev.lcas.jetlagapp.bridge.NotifPermissionAuthorization.Granted
import dev.lcas.jetlagapp.bridge.NotifPermissionAuthorization.NotDetermined
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationPermissionStateTest {
    private val android12 = 32
    private val android13 = 33
    private val android16 = 36

    @Test
    fun aNeverAskedAndroid13AppCanStillAsk() {
        // Not granted is not denied: the prompt has not been shown yet.
        assertEquals(NotDetermined, NotificationPermissionState.of(android13, false, false, false))
        assertEquals(NotDetermined, NotificationPermissionState.of(android16, false, false, false))
    }

    @Test
    fun anAskedAndRefusedAppIsDenied() {
        assertEquals(Denied, NotificationPermissionState.of(android13, false, false, true))
    }

    @Test
    fun grantedNeedsThePermissionAndNotificationsOn() {
        assertEquals(Granted, NotificationPermissionState.of(android16, true, true, true))
        assertEquals(Granted, NotificationPermissionState.of(android16, true, true, false))
    }

    @Test
    fun turningThemOnInSettingsChangesTheAnswerAtOnce() {
        // Denied first, then the person allows them in the system settings.
        assertEquals(Denied, NotificationPermissionState.of(android16, false, false, true))
        assertEquals(Granted, NotificationPermissionState.of(android16, true, true, true))
    }

    @Test
    fun allowedButBlockedInSettingsIsDenied() {
        assertEquals(Denied, NotificationPermissionState.of(android16, true, false, false))
    }

    @Test
    fun beforeAndroid13ThereIsNothingToAsk() {
        assertEquals(Granted, NotificationPermissionState.of(android12, true, true, false))
        assertEquals(Denied, NotificationPermissionState.of(android12, true, false, false))
        assertFalse(NotificationPermissionState.canPrompt(android12, true))
    }

    @Test
    fun onlyAndroid13AndNewerWithoutThePermissionPrompts() {
        assertTrue(NotificationPermissionState.canPrompt(android13, false))
        assertFalse(NotificationPermissionState.canPrompt(android13, true))
    }
}
