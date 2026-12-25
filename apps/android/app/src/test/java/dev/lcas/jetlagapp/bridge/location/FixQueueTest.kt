package dev.lcas.jetlagapp.bridge.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FixQueueTest {
    private val now = 10L * FlushPolicy.MAX_AGE_MS

    private fun queue(store: FixStore = MemoryFixStore()) = FixQueue(store) { now }

    @Test
    fun batchesComeOutOldestFirstAndNeverExceedTheLimit() {
        val q = queue()
        // Written out of order: a late fix that was captured earlier.
        for (i in listOf(5, 1, 3, 2, 4)) q.enqueue(fixAt(now - 1000L * (10 - i)))
        assertEquals(listOf(1, 2, 3, 4, 5).map { now - 1000L * (10 - it) }, q.nextBatch().map { it.fix.atMs })

        val big = queue()
        for (i in 0 until 300) big.enqueue(fixAt(now - 1000L * (300 - i)))
        val batch = big.nextBatch()
        assertEquals(FlushPolicy.MAX_BATCH, batch.size)
        big.acknowledge(batch)
        assertEquals(300 - FlushPolicy.MAX_BATCH, big.size())
        // The next batch continues where the last one stopped.
        assertTrue(big.nextBatch().first().fix.atMs > batch.last().fix.atMs)
    }

    @Test
    fun anUnacknowledgedBatchComesBackAfterARestart() {
        val store = MemoryFixStore()
        queue(store).also {
            it.enqueue(fixAt(now - 2000))
            it.enqueue(fixAt(now - 1000))
        }.nextBatch()
        // A new queue over the same store is what a restarted process sees.
        assertEquals(2, queue(store).nextBatch().size)
    }

    @Test
    fun fixesOlderThanADayAreDropped() {
        val q = queue()
        q.enqueue(fixAt(now - FlushPolicy.MAX_AGE_MS - 1))
        q.enqueue(fixAt(now - FlushPolicy.MAX_AGE_MS + 1000))
        assertEquals(listOf(now - FlushPolicy.MAX_AGE_MS + 1000), q.nextBatch().map { it.fix.atMs })
        assertEquals(1, q.size())
    }

    @Test
    fun anOverlongQueueLosesItsOldestFixes() {
        val store = MemoryFixStore()
        val q = queue(store)
        for (i in 0 until FlushPolicy.MAX_QUEUED + 5) q.enqueue(fixAt(now - 100_000L + i))
        q.prune()
        assertEquals(FlushPolicy.MAX_QUEUED, q.size())
        assertEquals(now - 100_000L + 5, store.oldest(1).single().fix.atMs)
    }

    @Test
    fun wireInstantHasThreeFractionalPlacesInUtc() {
        assertEquals("2026-12-24T12:00:00.000Z", wireInstant(1_798_113_600_000))
        assertEquals("2026-12-24T12:00:00.250Z", wireInstant(1_798_113_600_250))
    }
}
