package dev.lcas.jetlagapp.bridge

import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

/**
 * The origins that `media.upload` and `packs.download` may talk to (05 §13 N1):
 * the API and the media and maps buckets, from the build configuration. The web
 * layer hands over presigned URLs, and a compromised web layer must not be able
 * to aim the native side at another host. Only `https` is accepted; in debug
 * builds the configured hosts are the local stack's, which also use https
 * (05 §17.3).
 *
 * A URL is allowed when its scheme is `https`, it has no user info, and its
 * host and port equal an allowed one exactly. Hosts are not matched by suffix.
 */
class NativeUrlPolicy(hosts: List<String>) {
    private data class Origin(val host: String, val port: Int)

    private val origins: Set<Origin> = hosts.mapNotNull(::originOf).toSet()

    companion object {
        /** The policy of this build. */
        val main: NativeUrlPolicy by lazy { of(BuildConfig.JETLAG_API_HOST, BuildConfig.JETLAG_BUCKET_HOSTS) }

        /** `apiHost` is `host[:port]`, `bucketHosts` a comma separated list of the same. */
        fun of(apiHost: String?, bucketHosts: String?): NativeUrlPolicy =
            NativeUrlPolicy(listOfNotNull(apiHost) + (bucketHosts ?: "").split(","))

        private val HOST = Regex("^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$")

        /** Entries that are not hosts are ignored, so a bad configuration allows less, never more. */
        private fun originOf(entry: String): Origin? {
            val parts = entry.trim().lowercase().split(":")
            if (parts.size > 2 || !HOST.matches(parts[0])) return null
            val port = if (parts.size == 2) parts[1].toIntOrNull()?.takeIf { it in 1..65535 } ?: return null else 443
            return Origin(parts[0], port)
        }
    }

    fun allows(text: String): Boolean {
        // Presigned URLs are plain ASCII. Anything else (spaces, control
        // characters, backslashes, non-ASCII look-alikes) is parsed differently
        // by different parsers, so it is refused outright.
        if (text.isEmpty() || text.any { it.code <= 0x20 || it.code >= 0x7F || it == '\\' }) return false
        val uri = try { URI(text) } catch (e: Exception) { return false }
        val host = uri.host?.lowercase() ?: return false
        val authority = uri.rawAuthority ?: return false
        if (uri.scheme?.lowercase() != "https" || uri.rawUserInfo != null || '%' in authority) return false
        val port = if (uri.port == -1) 443 else uri.port
        // The connection is made from a `URL`. Both parsers have to agree.
        val url = try { URL(text) } catch (e: Exception) { return false }
        if (url.userInfo != null || url.host.lowercase() != host || (if (url.port == -1) 443 else url.port) != port) return false
        return Origin(host, port) in origins
    }

    /** Throws the bridge error for a URL that is not allowed. The message never carries the URL: presigned URLs are secrets. */
    fun require(url: String) {
        if (!allows(url)) throw refusal()
    }

    fun refusal() = MediaException.failed("url not allowed")

    /** Opens a connection to an allowed URL. It never follows redirects: a 3xx answer is a failure. */
    fun open(url: String): HttpURLConnection {
        require(url)
        val http = URL(url).openConnection() as HttpURLConnection
        http.instanceFollowRedirects = false
        return http
    }

    /** Throws unless every URL of an upload plan is allowed. */
    fun validate(plan: MultipartPlan) {
        plan.thumb?.let { require(it.url) }
        when (val upload = plan.upload) {
            is MultipartPlanUpload.Single -> require(upload.value.url)
            is MultipartPlanUpload.Multipart -> upload.value.parts.forEach { require(it.url) }
        }
    }

    /** Throws unless every file URL of a pack manifest is allowed. */
    fun validate(manifest: PackManifest) {
        manifest.files.forEach { require(it.url) }
    }
}
