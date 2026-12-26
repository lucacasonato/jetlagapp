package dev.lcas.jetlagapp.bridge.auth

import dev.lcas.jetlagapp.BuildConfig

/** A failure of a sign-in method. `code` is a bridge error code (`BridgeErrorCode` in `@jetlag/bridge`). */
class AuthException(val code: String, message: String) : Exception(message) {
    companion object {
        fun cancelled() = AuthException("cancelled", "cancelled")
        fun notFound(what: String) = AuthException("notFound", what)
        fun failed(what: String) = AuthException("failed", what)
        fun unsupported(what: String) = AuthException("unsupported", what)
    }
}

/** Where the sign-in ids come from. Both are Gradle properties (`gradle.properties`). */
object AuthConfig {
    /**
     * The Web OAuth client id of the Google Cloud project. Android ID tokens carry it as
     * their `aud` (05 §5.3), so the server lists it in GOOGLE_CLIENT_IDS_ANDROID. Null while
     * the product owner hasn't created it.
     */
    val googleServerClientId: String? =
        BuildConfig.JETLAG_GOOGLE_SERVER_CLIENT_ID.takeIf { it.endsWith(".apps.googleusercontent.com") }

    /** `host:port` of the dev OIDC issuer (05 §17.4). Debug builds only. */
    val devIssuerHost: String? = BuildConfig.JETLAG_DEV_IDP_HOST.takeIf { it.isNotBlank() }

    /**
     * Apple has no native sign-in on Android: release builds use Sign in with Apple JS in the
     * page (05 §5.3). A debug build with a dev issuer answers `signInWithApple` from its chooser.
     */
    val extraCapabilities: List<String> = if (devIssuerHost != null) listOf("auth.apple.v1") else emptyList()
}
