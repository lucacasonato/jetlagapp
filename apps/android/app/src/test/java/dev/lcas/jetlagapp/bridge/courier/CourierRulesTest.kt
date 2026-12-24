package dev.lcas.jetlagapp.bridge.courier

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CourierRulesTest {
    private val id = "0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e"

    @Test
    fun onlyTheTwoRoutesAreAllowed() {
        assertTrue(CourierRules.isAllowedPath("/v1/games/gam_01/intents"))
        assertTrue(CourierRules.isAllowedPath("/v1/media/med_01/complete"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/intents/"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/locations"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/../intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/a/b/intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/intents?x=1"))
        assertFalse(CourierRules.isAllowedPath("//evil.example/v1/games/g/intents"))
        assertFalse(CourierRules.isAllowedPath("https://evil.example/v1/games/g/intents"))
    }

    @Test
    fun headersMustCarryTheRequestIdAsKeyAndNothingElseUnusual() {
        val ok = CourierRules.headers(
            mapOf("Idempotency-Key" to id, "Authorization" to "Bearer t", "Content-Type" to "application/json"),
            id,
        )
        assertEquals(id, ok!!["idempotency-key"])
        assertEquals("Bearer t", ok["authorization"])
        assertNull(CourierRules.headers(mapOf("Authorization" to "Bearer t"), id))
        assertNull(CourierRules.headers(mapOf("Idempotency-Key" to "another"), id))
        assertNull(CourierRules.headers(mapOf("Idempotency-Key" to id, "Host" to "evil.example"), id))
        assertNull(CourierRules.headers(mapOf("Idempotency-Key" to id, "X-Client" to "a\r\nb: c"), id))
    }

    @Test
    fun idsAreSafePathComponents() {
        assertTrue(CourierRules.isId(id))
        assertFalse(CourierRules.isId("../x"))
        assertFalse(CourierRules.isId(""))
    }
}
