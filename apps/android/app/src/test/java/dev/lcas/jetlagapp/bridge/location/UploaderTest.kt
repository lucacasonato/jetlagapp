package dev.lcas.jetlagapp.bridge.location

import java.io.IOException
import java.util.zip.GZIPInputStream
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UploaderTest {
    private val now = 1_800_000_000_000L
    private val host = "localhost:8443"

    private class Fake(private val replies: ArrayDeque<() -> HttpReply>) : HttpPost {
        val requests = ArrayList<Pair<Map<String, String>, String>>()

        override fun post(url: String, headers: Map<String, String>, body: ByteArray): HttpReply {
            requests += headers to GZIPInputStream(body.inputStream()).readBytes().decodeToString()
            return replies.removeFirst()()
        }
    }

    private fun ok(sharing: Boolean = true) = { HttpReply(200, """{"accepted":1,"dropped":0,"sharing":$sharing}""", null) }

    private fun setup(replies: List<() -> HttpReply>, count: Int = 3, record: SessionRecord? = session()): Triple<LocationUploader, Fake, FixQueue> {
        val queue = FixQueue(MemoryFixStore()) { now }
        for (i in 0 until count) queue.enqueue(fixAt(now - 1000L * (count - i)))
        val http = Fake(ArrayDeque(replies))
        return Triple(LocationUploader(queue, MemorySessionStore(record), http, host, { null }) { now }, http, queue)
    }

    @Test
    fun sendsOneGzippedBatchInOrderWithTheBearerToken() {
        val (uploader, http, queue) = setup(listOf(ok()))
        val result = uploader.flush()
        assertEquals(FlushResult.Done(3, true), result)
        assertEquals(0, queue.size())
        val (headers, body) = http.requests.single()
        assertEquals("Bearer tok", headers["authorization"])
        assertEquals("gzip", headers["content-encoding"])
        val json = Json.parseToJsonElement(body).jsonObject
        val fixes: JsonArray = json["fixes"]!!.jsonArray
        val times = fixes.map { it.jsonObject["at"]!!.jsonPrimitive.content }
        assertEquals(times.sorted(), times)
        assertEquals(3, times.size)
        assertEquals("0", json["batchSeq"]!!.jsonPrimitive.content)
        assertEquals("bg", fixes[0].jsonObject["src"]!!.jsonPrimitive.content)
        assertNull(fixes[0].jsonObject["spd"])
    }

    @Test
    fun aFailedSendKeepsTheBatchAndTheNextOneRepeatsIt() {
        val (uploader, http, queue) = setup(
            listOf({ throw IOException("offline") }, { HttpReply(503, null, "7") }, ok()),
        )
        assertEquals(FlushResult.Retry(null), uploader.flush())
        assertEquals(FlushResult.Retry(7_000), uploader.flush())
        assertEquals(3, queue.size())
        assertEquals(FlushResult.Done(3, true), uploader.flush())
        assertEquals(0, queue.size())
        // The same three fixes went out three times.
        assertEquals(1, http.requests.map { it.second }.toSet().size)
    }

    @Test
    fun theBatchSequenceCountsAcceptedBatchesOnly() {
        val (uploader, http, _) = setup(listOf({ HttpReply(500, null, null) }, ok(), ok()), count = 130)
        uploader.flush()
        uploader.flush()
        val seqs = http.requests.map { Json.parseToJsonElement(it.second).jsonObject["batchSeq"]!!.jsonPrimitive.content }
        assertEquals(listOf("0", "0", "1"), seqs)
        // 130 fixes make two batches of 120 and 10.
        val sizes = http.requests.drop(1).map { Json.parseToJsonElement(it.second).jsonObject["fixes"]!!.jsonArray.size }
        assertEquals(listOf(120, 10), sizes)
    }

    @Test
    fun sharingFalseIsReportedAfterTheBacklogWasStillSent() {
        val (uploader, _, queue) = setup(listOf(ok(sharing = false)))
        assertEquals(FlushResult.Done(3, false), uploader.flush())
        assertEquals(0, queue.size())
    }

    @Test
    fun anInvalidBatchIsDroppedSoItDoesNotBlockTheQueue() {
        val (uploader, _, queue) = setup(listOf({ HttpReply(422, null, null) }))
        assertEquals(FlushResult.Done(0, true), uploader.flush())
        assertEquals(0, queue.size())
    }

    @Test
    fun unauthorizedKeepsTheQueueAndForbiddenClearsIt() {
        val (a, _, qa) = setup(listOf({ HttpReply(401, null, null) }))
        assertEquals(FlushResult.Unauthorized, a.flush())
        assertEquals(3, qa.size())
        val (b, _, qb) = setup(listOf({ HttpReply(403, null, null) }))
        assertEquals(FlushResult.Forbidden, b.flush())
        assertEquals(0, qb.size())
    }

    @Test
    fun nothingLeavesWithoutASessionOrToAnAddressThatIsNotAllowed() {
        val (none, httpNone, _) = setup(emptyList(), record = null)
        assertEquals(FlushResult.NoSession, none.flush())
        assertTrue(httpNone.requests.isEmpty())
        val (evil, httpEvil, _) = setup(emptyList(), record = session(url = "https://evil.example/v1/games/g1/locations"))
        assertEquals(FlushResult.NoSession, evil.flush())
        assertTrue(httpEvil.requests.isEmpty())
    }

    @Test
    fun anEmptyQueueSendsNothing() {
        val (uploader, http, _) = setup(emptyList(), count = 0)
        assertEquals(FlushResult.Done(0, true), uploader.flush())
        assertTrue(http.requests.isEmpty())
    }

    @Test
    fun theUploadAddressMustBeTheApiHostAndTheGamesRoute() {
        val good = "https://localhost:8443/v1/games/g1/locations"
        assertTrue(UploadTarget.allows(good, "g1", host))
        assertFalse(UploadTarget.allows(good, "g2", host))
        assertFalse(UploadTarget.allows("http://localhost:8443/v1/games/g1/locations", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8444/v1/games/g1/locations", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8443@evil.example/v1/games/g1/locations", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8443/v1/games/g1/locations?x=1", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8443/v1/games/g1/locations#f", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8443/v1/games/g1/intents", "g1", host))
        assertFalse(UploadTarget.allows("https://localhost:8443/v1/games/../locations", "g1", host))
        assertFalse(UploadTarget.allows(good, "g/1", host))
        assertFalse(UploadTarget.allows(good, "g1", ""))
    }

    @Test
    fun responsesAreClassified() {
        assertEquals(UploadOutcome.Accepted(true), Classify.response(200, null, null))
        assertEquals(UploadOutcome.Accepted(false), Classify.response(200, """{"sharing":false}""", null))
        assertEquals(UploadOutcome.Accepted(true), Classify.response(200, "not json", null))
        assertEquals(UploadOutcome.Retry(null), Classify.response(500, null, null))
        assertEquals(UploadOutcome.Retry(2_000), Classify.response(429, null, "2"))
        assertEquals(UploadOutcome.Retry(null), Classify.response(429, null, "soon"))
        assertEquals(UploadOutcome.Invalid, Classify.response(400, null, null))
        assertEquals(UploadOutcome.Unauthorized, Classify.response(401, null, null))
        assertEquals(UploadOutcome.Forbidden, Classify.response(404, null, null))
    }
}
