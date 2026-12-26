package dev.lcas.jetlagapp.bridge.courier

import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CourierRulesTest {
    private val id = "0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e"

    private val policy = NativeUrlPolicy(listOf("api.example.com", "media.example.com"))

    @Test
    fun onlyTheCourierRouteAndMediaCompleteAreAllowed() {
        assertTrue(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents"))
        assertTrue(CourierRules.isAllowedPath("/v1/games/$id/courier/intents"))
        assertTrue(CourierRules.isAllowedPath("/v1/media/med_01/complete"))
    }

    @Test
    fun theIntentsRouteAndOtherPathsAreRefused() {
        // A courier token on `/intents` gets 403.
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents/"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/locations"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/locations"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/../courier/intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games//courier/intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/a/b/courier/intents"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents/x"))
        assertFalse(CourierRules.isAllowedPath("/v1/media/med_01/courier/intents"))
        assertFalse(CourierRules.isAllowedPath("/v2/games/gam_01/courier/intents"))
        assertFalse(CourierRules.isAllowedPath("//evil.example/v1/games/g/courier/intents"))
        assertFalse(CourierRules.isAllowedPath("https://evil.example/v1/games/g/courier/intents"))
        assertFalse(CourierRules.isAllowedPath(""))
    }

    @Test
    fun queryStringsAndFragmentsAreRefused() {
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents?x=1"))
        assertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents#x"))
        assertNull(CourierRules.url("api.example.com", "/v1/games/gam_01/courier/intents?x=1", policy))
    }

    @Test
    fun theUrlIsBuiltOnlyForTheConfiguredApiHost() {
        val path = "/v1/games/gam_01/courier/intents"
        assertEquals("https://api.example.com$path", CourierRules.url("api.example.com", path, policy))
        assertEquals("https://api.example.com:443$path", CourierRules.url("api.example.com:443", path, policy))
        assertNull(CourierRules.url("evil.example.com", path, policy))
        assertNull(CourierRules.url("api.example.com:8443", path, policy))
        assertNull(CourierRules.url("api.example.com@evil.example.com", path, policy))
        assertNull(CourierRules.url("api.example.com", "/v1/games/gam_01/intents", policy))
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
