package dev.lcas.jetlagapp.bridge.auth

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * The dev OIDC issuer's account chooser (05 §17.4), for debug builds. Apple and Google
 * sign-in open it in the browser instead of the system sheet. It redirects to
 * `jetlag-dev://auth#id_token=...&code=...&state=...`, which the debug manifest sends to
 * `MainActivity`. The server verifies the token with the same code as a real one.
 */
object DevSignIn {
    const val SCHEME = "jetlag-dev"

    class Answer(val idToken: String, val code: String?)

    fun chooserUrl(host: String, provider: String, nonce: String, state: String): String {
        fun q(value: String) = URLEncoder.encode(value, "UTF-8")
        return "http://$host/$provider/authorize?nonce=${q(nonce)}&state=${q(state)}&redirect_uri=${q("$SCHEME://auth")}"
    }

    /** The token and code in the redirect's fragment. Null if it isn't ours or `state` differs. */
    fun answer(callback: String, state: String): Answer? {
        val uri = try {
            URI(callback)
        } catch (e: Exception) {
            return null
        }
        if (uri.scheme != SCHEME) return null
        val items = (uri.rawFragment ?: return null).split("&").mapNotNull { pair ->
            val at = pair.indexOf('=')
            if (at < 1) null else URLDecoder.decode(pair.substring(0, at), "UTF-8") to
                URLDecoder.decode(pair.substring(at + 1), "UTF-8")
        }.toMap()
        if (items["state"] != state) return null
        val token = items["id_token"]?.takeIf { it.isNotEmpty() } ?: return null
        return Answer(token, items["code"])
    }
}
