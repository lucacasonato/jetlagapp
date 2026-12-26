package dev.lcas.jetlagapp.bridge.auth

import android.app.Activity
import android.os.CancellationSignal
import androidx.credentials.CreateCredentialResponse
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import java.util.concurrent.Executor

/**
 * Passkeys and Google sign-in through Credential Manager (05 §5.3). The server's WebAuthn
 * options go in as the JSON they are and the JSON the platform answers with goes back, the
 * same shapes a browser's WebAuthn API gives. Results arrive on `executor` (any thread).
 */
class PlatformSignIn(private val activity: Activity, private val executor: Executor) {
    private val manager = CredentialManager.create(activity)

    fun createPasskey(optionsJson: String, done: (Result<String>) -> Unit) {
        manager.createCredentialAsync(
            activity,
            CreatePublicKeyCredentialRequest(optionsJson),
            CancellationSignal(),
            executor,
            object : CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException> {
                override fun onResult(result: CreateCredentialResponse) {
                    val json = (result as? CreatePublicKeyCredentialResponse)?.registrationResponseJson
                    done(if (json != null) Result.success(json) else Result.failure(AuthException.failed("no passkey was created")))
                }

                override fun onError(e: CreateCredentialException) = done(Result.failure(translate(e)))
            },
        )
    }

    fun getPasskey(optionsJson: String, done: (Result<String>) -> Unit) {
        get(GetCredentialRequest(listOf(GetPublicKeyCredentialOption(optionsJson)))) { result ->
            done(
                result.mapCatching { response ->
                    (response.credential as? PublicKeyCredential)?.authenticationResponseJson
                        ?: throw AuthException.failed("no passkey was chosen")
                },
            )
        }
    }

    /** `nonce` goes into the ID token's `nonce` claim as given. */
    fun signInWithGoogle(serverClientId: String, nonce: String, done: (Result<String>) -> Unit) {
        val option = GetSignInWithGoogleOption.Builder(serverClientId).setNonce(nonce).build()
        get(GetCredentialRequest(listOf(option))) { result ->
            done(
                result.mapCatching { response ->
                    val credential = response.credential
                    if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                        throw AuthException.failed("Google gave no ID token")
                    }
                    GoogleIdTokenCredential.createFrom(credential.data).idToken
                },
            )
        }
    }

    private fun get(request: GetCredentialRequest, done: (Result<GetCredentialResponse>) -> Unit) {
        manager.getCredentialAsync(
            activity,
            request,
            CancellationSignal(),
            executor,
            object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                override fun onResult(result: GetCredentialResponse) = done(Result.success(result))

                override fun onError(e: GetCredentialException) = done(Result.failure(translate(e)))
            },
        )
    }

    companion object {
        /** The user closing the sheet is `cancelled`. Anything else keeps the system's description. */
        fun translate(e: Exception): AuthException = when (e) {
            is CreateCredentialCancellationException, is GetCredentialCancellationException -> AuthException.cancelled()
            is NoCredentialException -> AuthException.notFound(e.message ?: "no credential")
            else -> AuthException.failed("${e.javaClass.simpleName}: ${e.message}")
        }
    }
}
