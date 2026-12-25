package dev.lcas.jetlagapp.diagnostics

import android.app.ApplicationExitInfo
import dev.lcas.jetlagapp.bridge.SessionEnd
import dev.lcas.jetlagapp.bridge.SessionEndKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionEndsTest {
    private fun kind(reason: Int, description: String? = null) = SessionEnds.kindForReason(reason, description)

    @Test
    fun exitReasonsMapToSessionEnds() {
        assertEquals(SessionEndKind.Clean, kind(ApplicationExitInfo.REASON_EXIT_SELF))
        assertEquals(SessionEndKind.Crash, kind(ApplicationExitInfo.REASON_CRASH))
        assertEquals(SessionEndKind.Crash, kind(ApplicationExitInfo.REASON_CRASH_NATIVE))
        assertEquals(SessionEndKind.Crash, kind(ApplicationExitInfo.REASON_INITIALIZATION_FAILURE))
        assertEquals(SessionEndKind.Anr, kind(ApplicationExitInfo.REASON_ANR))
        assertEquals(SessionEndKind.UserForceQuit, kind(ApplicationExitInfo.REASON_USER_REQUESTED))
    }

    @Test
    fun systemKillsAreKilledBySystem() {
        listOf(
            ApplicationExitInfo.REASON_LOW_MEMORY,
            ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
            ApplicationExitInfo.REASON_PERMISSION_CHANGE,
            ApplicationExitInfo.REASON_DEPENDENCY_DIED,
            ApplicationExitInfo.REASON_USER_STOPPED,
            ApplicationExitInfo.REASON_SIGNALED,
            ApplicationExitInfo.REASON_FREEZER,
            // An update of the app replaces its process.
            ApplicationExitInfo.REASON_PACKAGE_UPDATED,
            ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE,
        ).forEach { assertEquals("reason $it", SessionEndKind.KilledBySystem, kind(it)) }
    }

    @Test
    fun otherReasonsAreUnknownUnlessTheTaskWasRemoved() {
        assertEquals(SessionEndKind.Unknown, kind(ApplicationExitInfo.REASON_UNKNOWN))
        assertEquals(SessionEndKind.Unknown, kind(ApplicationExitInfo.REASON_OTHER))
        assertEquals(SessionEndKind.Unknown, kind(ApplicationExitInfo.REASON_OTHER, "something else"))
        assertEquals(SessionEndKind.UserForceQuit, kind(ApplicationExitInfo.REASON_OTHER, "remove task"))
        assertEquals(SessionEndKind.Unknown, kind(12345))
    }

    @Test
    fun theTimeIsAnInstantWithMilliseconds() {
        val end = SessionEnds.fromExit(ApplicationExitInfo.REASON_ANR, "input dispatching timed out", 1_766_657_000_123L)
        assertEquals(SessionEnd(SessionEndKind.Anr, "2025-12-25T10:03:20.123Z"), end)
    }

    @Test
    fun theDescriptionNeverLeavesTheResult() {
        val end = SessionEnds.fromExit(ApplicationExitInfo.REASON_CRASH, "/data/user/0/app/files/secret.txt", 0L)
        assertEquals(SessionEnd(SessionEndKind.Crash, "1970-01-01T00:00:00.000Z"), end)
    }

    @Test
    fun beforeApi30OnlyAJvmCrashIsKnown() {
        val crashed = SessionEnds.fromMarks(previousStartMs = 1_000, lastJvmCrashMs = 5_000)
        assertEquals(SessionEnd(SessionEndKind.Crash, "1970-01-01T00:00:05.000Z"), crashed)

        // The crash mark is from an older session.
        assertEquals(SessionEnd(SessionEndKind.Unknown), SessionEnds.fromMarks(previousStartMs = 9_000, lastJvmCrashMs = 5_000))
        // No previous session: a first launch.
        assertEquals(SessionEnd(SessionEndKind.Unknown), SessionEnds.fromMarks(previousStartMs = 0, lastJvmCrashMs = 0))
        assertNull(SessionEnds.fromMarks(0, 0).at)
    }
}
