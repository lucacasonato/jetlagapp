package dev.lcas.jetlagapp.bridge.location

import dev.lcas.jetlagapp.bridge.NativeUrlPolicy
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.zip.GZIPOutputStream
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Where location uploads may go (05 §1.7): the app's own API host, the route of
 * the session's game, nothing else. The web layer is trusted to say what to
 * upload, not where to send it.
 */
object UploadTarget {
    private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")

    fun isGameId(text: String) = ID.matches(text)

    /**
     * `host` or `host:port`, as in `BuildConfig.JETLAG_API_HOST`. The origin is
     * checked by [NativeUrlPolicy], the one allow-list of native network
     * targets, restricted here to the API host; this adds the route.
     */
    fun allows(url: String, gameId: String, apiHost: String): Boolean {
        if (apiHost.isEmpty() || !isGameId(gameId)) return false
        if (!NativeUrlPolicy.of(apiHost, null).allows(url)) return false
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        return uri.rawQuery == null &&
            uri.rawFragment == null &&
            uri.rawPath == "/v1/games/$gameId/locations"
    }
}

@Serializable
data class WireFix(
    val at: String,
    val lat: Double,
    val lng: Double,
    val acc: Double,
    val spd: Double? = null,
    val hdg: Double? = null,
    val alt: Double? = null,
    val altAcc: Double? = null,
    val src: String,
)

@Serializable
data class WireBattery(val level: Double, val charging: Boolean)

/** `zLocUpload` of `@jetlag/api`, without the game (it is in the path). */
@Serializable
data class WireBatch(val batchSeq: Int, val fixes: List<WireFix>, val battery: WireBattery? = null)

object BatchBody {
    private val json = Json { explicitNulls = false }

    fun wire(fix: QueuedFix) = WireFix(
        at = wireInstant(fix.atMs),
        lat = fix.lat,
        lng = fix.lng,
        acc = fix.acc.coerceAtLeast(0.0),
        spd = fix.spd?.takeIf { it >= 0 && it.isFinite() },
        hdg = fix.hdg?.takeIf { it in 0.0..360.0 },
        alt = fix.alt?.takeIf { it.isFinite() },
        altAcc = fix.altAcc?.takeIf { it >= 0 && it.isFinite() },
        src = fix.src,
    )

    fun encode(batchSeq: Int, fixes: List<QueuedFix>, battery: WireBattery?): String =
        json.encodeToString(WireBatch(batchSeq, fixes.map(::wire), battery))

    fun gzip(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(text.toByteArray()) }
        return out.toByteArray()
    }
}

/** What the server's answer means for the queue. */
sealed interface UploadOutcome {
    /** The batch is kept by the server (or dropped by it for good reasons). `sharing: false` says to stop sampling. */
    data class Accepted(val sharing: Boolean) : UploadOutcome

    /** Try again later, not sooner than `afterMs` if given. */
    data class Retry(val afterMs: Long?) : UploadOutcome

    /** This batch can never be accepted: remove it and go on. */
    data object Invalid : UploadOutcome

    /** The token is no good (401): keep the queue, the web layer can issue a new one. */
    data object Unauthorized : UploadOutcome

    /** The sender is not a player here (403, 404): nothing in the queue is wanted. */
    data object Forbidden : UploadOutcome
}

object Classify {
    fun response(status: Int, body: String?, retryAfter: String?): UploadOutcome = when {
        status in 200..299 -> UploadOutcome.Accepted(sharingOf(body))
        status == 401 -> UploadOutcome.Unauthorized
        status == 403 || status == 404 -> UploadOutcome.Forbidden
        status == 408 || status == 425 || status == 429 || status >= 500 ->
            UploadOutcome.Retry(retryAfter?.trim()?.toLongOrNull()?.takeIf { it in 0..3600 }?.times(1000))
        else -> UploadOutcome.Invalid
    }

    private fun sharingOf(body: String?): Boolean {
        if (body.isNullOrBlank()) return true
        return runCatching {
            Json.parseToJsonElement(body).jsonObject["sharing"]?.jsonPrimitive?.boolean
        }.getOrNull() ?: true
    }
}

class HttpReply(val status: Int, val body: String?, val retryAfter: String?)

/** One POST. Throws `IOException` when there is no answer. */
fun interface HttpPost {
    fun post(url: String, headers: Map<String, String>, body: ByteArray): HttpReply
}

/** [HttpPost] over `HttpURLConnection`, as the courier and the media uploads do. */
object UrlConnectionPost : HttpPost {
    override fun post(url: String, headers: Map<String, String>, body: ByteArray): HttpReply {
        val http = try {
            URL(url).openConnection() as HttpURLConnection
        } catch (e: ClassCastException) {
            throw IOException("not an HTTP connection")
        }
        try {
            http.requestMethod = "POST"
            http.doOutput = true
            http.instanceFollowRedirects = false
            http.connectTimeout = 15_000
            http.readTimeout = 30_000
            http.setFixedLengthStreamingMode(body.size)
            for ((name, value) in headers) http.setRequestProperty(name, value)
            http.outputStream.use { it.write(body) }
            val status = http.responseCode
            val text = (if (status in 200..299) http.inputStream else http.errorStream)
                ?.use { it.readBytes().take(16 * 1024).toByteArray().decodeToString() }
            return HttpReply(status, text, http.getHeaderField("Retry-After"))
        } finally {
            http.disconnect()
        }
    }
}
