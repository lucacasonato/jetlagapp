package dev.lcas.jetlagapp.bridge.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The debug-only dev issuer flow (05 §17.4). */
class DevSignInTest {
    @Test
    fun chooserUrlCarriesTheNonceAndTheCallback() {
        val url = DevSignIn.chooserUrl("localhost:8444", "apple", "ab/cd", "s1")
        assertEquals(
            "http://localhost:8444/apple/authorize?nonce=ab%2Fcd&state=s1&redirect_uri=jetlag-dev%3A%2F%2Fauth",
            url,
        )
    }

    @Test
    fun answerReadsTheFragmentAndChecksState() {
        val answer = DevSignIn.answer("jetlag-dev://auth#id_token=a.b.c&state=s1&code=dev-code-1", "s1")!!
        assertEquals("a.b.c", answer.idToken)
        assertEquals("dev-code-1", answer.code)
        assertNull(DevSignIn.answer("jetlag-dev://auth#id_token=a.b.c&state=s1", "other"))
        assertNull(DevSignIn.answer("jetlag-dev://auth#id_token=a.b.c&state=s1", "s1")!!.code)
    }

    @Test
    fun answerRefusesOtherSchemesAndMissingTokens() {
        assertNull(DevSignIn.answer("https://jetlag.example/#id_token=t&state=s", "s"))
        assertNull(DevSignIn.answer("jetlag-dev://auth", "s"))
        assertNull(DevSignIn.answer("jetlag-dev://auth#state=s", "s"))
        assertNull(DevSignIn.answer("jetlag-dev://auth#id_token=&state=s", "s"))
        assertNull(DevSignIn.answer("not a url", "s"))
    }
}
