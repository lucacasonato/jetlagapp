package dev.lcas.jetlagapp.bridge.secure

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Seals and opens values. On a device the key never leaves the Android Keystore. */
interface SecretCipher {
    /** The IV followed by the ciphertext and tag. */
    fun seal(plain: ByteArray): ByteArray

    fun open(sealed: ByteArray): ByteArray
}

/** Where the sealed values are kept. */
interface SealedValues {
    fun get(key: String): String?

    fun put(key: String, value: String)

    fun remove(key: String)
}

/**
 * `bridge.secureStore` on Android (05 §4.6.2): small secrets, such as the
 * session, encrypted with AES-GCM under a Keystore key and kept in app-private
 * preferences. The app has no backup, so nothing leaves the device.
 */
class SecureStore(private val values: SealedValues, private val cipher: SecretCipher) {
    fun get(key: String): String? {
        val stored = values.get(key) ?: return null
        return try {
            String(cipher.open(Base64.getDecoder().decode(stored)), Charsets.UTF_8)
        } catch (e: Exception) {
            // A value the key can't open (the key was lost, or the entry is
            // damaged) is as good as none.
            values.remove(key)
            null
        }
    }

    fun set(key: String, value: String) {
        values.put(key, Base64.getEncoder().encodeToString(cipher.seal(value.toByteArray(Charsets.UTF_8))))
    }

    fun delete(key: String) {
        values.remove(key)
    }

    companion object {
        private val KEY = Regex("^[a-z][A-Za-z0-9._-]{0,63}$")

        /** The same rule as `SecureKey` in `@jetlag/bridge`. */
        fun isKey(key: String): Boolean = KEY.matches(key)

        @Volatile private var shared: SecureStore? = null

        fun shared(context: Context): SecureStore =
            shared ?: synchronized(this) {
                shared ?: SecureStore(
                    PreferenceValues(context.getSharedPreferences("jetlag-secure-store", Context.MODE_PRIVATE)),
                    KeystoreCipher("dev.lcas.jetlagapp.secureStore"),
                ).also { shared = it }
            }
    }
}

class PreferenceValues(private val prefs: SharedPreferences) : SealedValues {
    override fun get(key: String): String? = prefs.getString(key, null)

    // `commit`: the caller's promise resolves once the value is on disk.
    override fun put(key: String, value: String) {
        check(prefs.edit().putString(key, value).commit()) { "secure store write failed" }
    }

    override fun remove(key: String) {
        check(prefs.edit().remove(key).commit()) { "secure store write failed" }
    }
}

/** AES-256-GCM with a key generated in, and never exported from, the Android Keystore. */
class KeystoreCipher(private val alias: String) : SecretCipher {
    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    override fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = cipher.iv
        check(iv.size == IV_BYTES) { "unexpected IV size" }
        return iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray {
        require(sealed.size > IV_BYTES) { "sealed value too short" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
        return cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
