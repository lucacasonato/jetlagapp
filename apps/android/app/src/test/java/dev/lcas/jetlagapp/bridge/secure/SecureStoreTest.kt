package dev.lcas.jetlagapp.bridge.secure

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `bridge.secureStore` on Android (05 §4.6.2), with a software key in place of the Keystore. */
class SecureStoreTest {
    private class MapValues : SealedValues {
        val map = mutableMapOf<String, String>()

        override fun get(key: String) = map[key]

        override fun put(key: String, value: String) {
            map[key] = value
        }

        override fun remove(key: String) {
            map.remove(key)
        }
    }

    /** The same sealing as `KeystoreCipher`, with a key in memory. */
    private class SoftwareCipher(private val key: SecretKey = newKey()) : SecretCipher {
        override fun seal(plain: ByteArray): ByteArray {
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
            return iv + cipher.doFinal(plain)
        }

        override fun open(sealed: ByteArray): ByteArray {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, 12))
            return cipher.doFinal(sealed, 12, sealed.size - 12)
        }

        companion object {
            fun newKey(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        }
    }

    private val values = MapValues()
    private val cipher = SoftwareCipher()
    private val store = SecureStore(values, cipher)

    @Test
    fun missingKeyIsNull() {
        assertNull(store.get("session"))
    }

    @Test
    fun setThenGet() {
        store.set("session", """{"userId":"u1"}""")
        assertEquals("""{"userId":"u1"}""", store.get("session"))
    }

    @Test
    fun keepsNoPlainText() {
        store.set("session", "refresh-token-secret")
        assertFalse(values.map.getValue("session").contains("refresh-token-secret"))
    }

    @Test
    fun setReplacesAndSealsFresh() {
        store.set("session", "same")
        val first = values.map.getValue("session")
        store.set("session", "same")
        assertNotEquals(first, values.map.getValue("session"))
        assertEquals("same", store.get("session"))
    }

    @Test
    fun anotherInstanceReadsTheSameValue() {
        store.set("session", "kept")
        assertEquals("kept", SecureStore(values, cipher).get("session"))
    }

    @Test
    fun deleteRemovesAndIsIdempotent() {
        store.set("session", "a")
        store.delete("session")
        assertNull(store.get("session"))
        store.delete("session")
    }

    @Test
    fun aValueTheKeyCannotOpenIsDropped() {
        store.set("session", "a")
        val otherKey = SecureStore(values, SoftwareCipher())
        assertNull(otherKey.get("session"))
        assertFalse(values.map.containsKey("session"))
    }

    @Test
    fun aDamagedValueIsDropped() {
        values.map["session"] = "not base64 !"
        assertNull(store.get("session"))
        assertFalse(values.map.containsKey("session"))
    }

    @Test
    fun unicodeRoundTrips() {
        store.set("session", "Zürich 🚆")
        assertEquals("Zürich 🚆", store.get("session"))
    }

    @Test
    fun keyRuleMatchesTheBridgeSchema() {
        assertTrue(SecureStore.isKey("session"))
        assertTrue(SecureStore.isKey("a.b-c_D9"))
        assertFalse(SecureStore.isKey(""))
        assertFalse(SecureStore.isKey("Session"))
        assertFalse(SecureStore.isKey("has space"))
        assertFalse(SecureStore.isKey("a" + "b".repeat(64)))
    }
}
