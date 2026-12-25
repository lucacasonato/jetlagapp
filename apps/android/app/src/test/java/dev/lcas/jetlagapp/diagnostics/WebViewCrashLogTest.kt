package dev.lcas.jetlagapp.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewCrashLogTest {
    private class MemoryStore(var value: String? = null) : LogStore {
        override fun read() = value
        override fun write(value: String) {
            this.value = value
        }
    }

    @Test
    fun startsEmpty() {
        val log = WebViewCrashLog(MemoryStore())
        assertEquals(0, log.count())
        assertEquals(emptyList<WebViewCrashLog.Entry>(), log.recent())
        assertFalse(log.awaitingRecovery())
    }

    @Test
    fun recordsTerminationsAndTheirRecovery() {
        val log = WebViewCrashLog(MemoryStore())
        log.recordTermination(1_000, crashed = true)
        assertTrue(log.awaitingRecovery())
        log.recordRecovery(2_500)
        assertFalse(log.awaitingRecovery())
        log.recordTermination(9_000, crashed = false)
        assertEquals(2, log.count())
        assertEquals(
            listOf(
                WebViewCrashLog.Entry(1_000, crashed = true, recoveredAt = 2_500),
                WebViewCrashLog.Entry(9_000, crashed = false, recoveredAt = null),
            ),
            log.recent(),
        )
    }

    @Test
    fun aRecoveryIsRecordedOnce() {
        val log = WebViewCrashLog(MemoryStore())
        log.recordTermination(1_000, crashed = true)
        log.recordRecovery(2_000)
        // Every later page load calls this too.
        log.recordRecovery(3_000)
        assertEquals(2_000L, log.recent().single().recoveredAt)
        // And with nothing recorded it does nothing.
        WebViewCrashLog(MemoryStore()).recordRecovery(1)
    }

    @Test
    fun survivesARestart() {
        val store = MemoryStore()
        WebViewCrashLog(store).recordTermination(1_000, crashed = true)
        val later = WebViewCrashLog(store)
        assertEquals(1, later.count())
        assertTrue(later.awaitingRecovery())
    }

    @Test
    fun keepsTheLastEntriesButCountsAll() {
        val log = WebViewCrashLog(MemoryStore())
        repeat(WebViewCrashLog.MAX_RECENT + 5) { log.recordTermination(it * 1_000_000L, crashed = false) }
        assertEquals(WebViewCrashLog.MAX_RECENT + 5, log.count())
        assertEquals(WebViewCrashLog.MAX_RECENT, log.recent().size)
        assertEquals(5_000_000L, log.recent().first().at)
    }

    @Test
    fun ignoresAStoredValueItCannotRead() {
        val log = WebViewCrashLog(MemoryStore("not json"))
        assertEquals(0, log.count())
        log.recordTermination(1, crashed = true)
        assertEquals(1, log.count())
    }

    @Test
    fun stopsRecoveringWhenTheRendererKeepsDying() {
        val log = WebViewCrashLog(MemoryStore())
        for (i in 0 until WebViewCrashLog.LOOP_LIMIT) {
            log.recordTermination(i * 5_000L, crashed = true)
            assertTrue("termination $i", log.shouldRecover(i * 5_000L))
        }
        log.recordTermination(20_000, crashed = true)
        assertFalse(log.shouldRecover(20_000))
        // A minute later, the earlier ones no longer count.
        log.recordTermination(120_000, crashed = true)
        assertTrue(log.shouldRecover(120_000))
    }
}
