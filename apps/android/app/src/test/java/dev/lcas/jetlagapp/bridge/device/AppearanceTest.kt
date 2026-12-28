package dev.lcas.jetlagapp.bridge.device

import androidx.appcompat.app.AppCompatDelegate
import dev.lcas.jetlagapp.bridge.AppearanceMode
import org.junit.Assert.assertEquals
import org.junit.Test

class AppearanceTest {
    @Test
    fun eachSettingIsANightMode() {
        assertEquals(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM, Appearance.nightMode(AppearanceMode.System))
        assertEquals(AppCompatDelegate.MODE_NIGHT_NO, Appearance.nightMode(AppearanceMode.Light))
        assertEquals(AppCompatDelegate.MODE_NIGHT_YES, Appearance.nightMode(AppearanceMode.Dark))
    }
}
