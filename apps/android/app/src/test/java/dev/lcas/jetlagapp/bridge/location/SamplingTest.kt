package dev.lcas.jetlagapp.bridge.location

import dev.lcas.jetlagapp.bridge.LocationPermissionAccuracy
import dev.lcas.jetlagapp.bridge.LocationPermissionAuthorization
import dev.lcas.jetlagapp.bridge.LocationProfile
import dev.lcas.jetlagapp.bridge.LocationSessionConfigPatch
import dev.lcas.jetlagapp.bridge.media.MediaException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class SamplingTest {
    @Test
    fun profilesMapToProviderSettings() {
        val active = Sampling.of(LocationProfile.Active)!!
        assertTrue(active.highAccuracy)
        assertEquals(5_000L, active.intervalMs)
        assertEquals(15f, active.minDistanceM)
        val hider = Sampling.of(LocationProfile.EndgameHider)!!
        assertFalse(hider.highAccuracy)
        assertEquals(5f, hider.minDistanceM)
        assertEquals(60_000L, hider.heartbeatMs)
    }

    @Test
    fun clockOffsetIsSigned() {
        assertEquals(-2_000L, parseOffsetMs("-PT2S"))
        assertEquals(1_500L, parseOffsetMs("PT1.5S"))
        assertEquals(-90_000L, parseOffsetMs("-PT1M30S"))
        assertEquals(0L, parseOffsetMs("PT0S"))
        assertNull(parseOffsetMs("soon"))
        assertNull(parseOffsetMs(null))
    }

    @Test
    fun pausesRestsAndOffDoNotSample() {
        for (p in listOf(LocationProfile.Paused, LocationProfile.Rest, LocationProfile.Off)) assertNull(Sampling.of(p))
        assertEquals(SessionRecord.RUNNING, stateFor(LocationProfile.Active))
        assertEquals(SessionRecord.PAUSED, stateFor(LocationProfile.Rest))
        assertEquals(SessionRecord.STOPPED, stateFor(LocationProfile.Off))
        assertNull(session().copy(profile = "paused").sampling)
        assertNull(session(state = SessionRecord.PAUSED).sampling)
        assertEquals(Sampling.ACTIVE, session().sampling)
    }

    @Test
    fun fixesAreSentAtOnceWhenStillAndInShortBatchesWhenMoving() {
        assertEquals(0L, FlushPolicy.delayAfterFix(moving = false))
        assertTrue(FlushPolicy.delayAfterFix(moving = true) in 5_000L..10_000L)
    }

    @Test
    fun motionComesFromSpeedOrDistance() {
        val a = fixAt(0, 47.0, 8.0)
        assertTrue(Motion.isMoving(1.5, null, a))
        assertFalse(Motion.isMoving(0.1, null, a))
        assertFalse(Motion.isMoving(null, a, fixAt(1, 47.00001, 8.0)))
        // About 110 m north.
        assertTrue(Motion.isMoving(null, a, fixAt(1, 47.001, 8.0)))
        assertEquals(111_195.0, Motion.distanceM(47.0, 8.0, 48.0, 8.0), 200.0)
    }

    @Test
    fun backoffGrowsToACapAndHonoursRetryAfter() {
        assertEquals(2_000L, Backoff.delayMs(1))
        assertEquals(4_000L, Backoff.delayMs(2))
        assertEquals(8_000L, Backoff.delayMs(3))
        assertEquals(Backoff.CAP_MS, Backoff.delayMs(20))
        assertEquals(30_000L, Backoff.delayMs(1, retryAfterMs = 30_000))
        assertTrue(Backoff.delayMs(3, jitter = 0.99) in 8_000L..10_000L)
    }

    @Test
    fun permissionsMapWithoutABackgroundLevel() {
        val full = PermissionMapper.map(fine = true, coarse = true, asked = true, canAskAgain = false)
        assertEquals(LocationPermissionAuthorization.WhenInUse, full.authorization)
        assertEquals(LocationPermissionAccuracy.Full, full.accuracy)
        val approx = PermissionMapper.map(fine = false, coarse = true, asked = true, canAskAgain = false)
        assertEquals(LocationPermissionAccuracy.Reduced, approx.accuracy)
        assertEquals(
            LocationPermissionAuthorization.NotDetermined,
            PermissionMapper.map(false, false, asked = false, canAskAgain = false).authorization,
        )
        assertEquals(
            LocationPermissionAuthorization.NotDetermined,
            PermissionMapper.map(false, false, asked = true, canAskAgain = true).authorization,
        )
        assertEquals(
            LocationPermissionAuthorization.Denied,
            PermissionMapper.map(false, false, asked = true, canAskAgain = false).authorization,
        )
    }

    @Test
    fun aPatchChangesTheRecordAndKeepsTheRules() {
        val host = "localhost:8443"
        val paused = SessionChange.apply(session(), LocationSessionConfigPatch(profile = LocationProfile.Rest), host)
        assertEquals(SessionRecord.PAUSED, paused.state)
        assertEquals("server", paused.reason)
        val back = SessionChange.apply(paused, LocationSessionConfigPatch(profile = LocationProfile.EndgameHider), host)
        assertEquals(SessionRecord.RUNNING, back.state)
        assertNull(back.reason)
        assertEquals("endgame-hider", back.profile)
        val token = SessionChange.apply(back, LocationSessionConfigPatch(uploadToken = "new", clockOffset = "-PT0.5S"), host)
        assertEquals("new", token.uploadToken)
        assertEquals(-500L, token.clockOffsetMs)

        for (bad in listOf(
            LocationSessionConfigPatch(gameId = "g2"),
            LocationSessionConfigPatch(uploadUrl = "https://evil.example/v1/games/g1/locations"),
            LocationSessionConfigPatch(until = "tomorrow"),
            LocationSessionConfigPatch(clockOffset = "soon"),
        )) {
            try {
                SessionChange.apply(session(), bad, host)
                fail("should have been refused")
            } catch (e: MediaException) {
                assertEquals("failed", e.code)
            }
        }
    }
}
