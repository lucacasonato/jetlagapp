package dev.lcas.jetlagapp.bridge.packs

import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import dev.lcas.jetlagapp.diagnostics.WebViewRecovery
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream

/** One byte range of a file, from a `Range` header (RFC 9110 §14.1.2). */
sealed interface ByteRange {
    data class Range(val first: Long, val last: Long) : ByteRange

    /** Nothing in the file is in the range: 416. */
    data object Unsatisfiable : ByteRange

    /** Not a single byte range: the whole file is sent, as RFC 9110 allows. */
    data object Ignore : ByteRange

    companion object {
        /** `a-b`, `a-` and `-n`. */
        fun parse(header: String, size: Long): ByteRange {
            val trimmed = header.trim()
            if (!trimmed.lowercase().startsWith("bytes=")) return Ignore
            val spec = trimmed.substring(6)
            if (spec.contains(',')) return Ignore
            val dash = spec.indexOf('-')
            if (dash < 0) return Ignore
            val first = spec.substring(0, dash).trim()
            val last = spec.substring(dash + 1).trim()
            val digits = Regex("^[0-9]{1,18}$")
            if (first.isEmpty()) {
                if (!digits.matches(last)) return Ignore
                val count = last.toLong()
                if (count == 0L || size == 0L) return Unsatisfiable
                return Range(maxOf(0L, size - count), size - 1)
            }
            if (!digits.matches(first)) return Ignore
            val a = first.toLong()
            if (last.isEmpty()) return if (a < size) Range(a, size - 1) else Unsatisfiable
            if (!digits.matches(last)) return Ignore
            val b = last.toLong()
            if (b < a) return Ignore
            return if (a < size) Range(a, minOf(b, size - 1)) else Unsatisfiable
        }
    }
}

/**
 * The first `length` bytes of a file. Android's WebView applies a request's
 * Range start to the stream itself: it skips `start` bytes of whatever stream
 * it is given and sizes the response from `available()` afterwards. So the
 * stream of a range begins at byte 0 and ends after the range's last byte,
 * `skip` is a seek, and `available` is what is left. Setting Content-Length
 * as well would send the header twice.
 */
class PrefixStream(file: File, length: Long) : InputStream() {
    private val input = FileInputStream(file)
    private var left = length

    override fun read(): Int {
        if (left <= 0) return -1
        val b = input.read()
        if (b >= 0) left--
        return b
    }

    override fun read(buffer: ByteArray, offset: Int, count: Int): Int {
        if (left <= 0) return -1
        val n = input.read(buffer, offset, minOf(count.toLong(), left).toInt())
        if (n > 0) left -= n
        return n
    }

    override fun skip(n: Long): Long {
        val k = minOf(maxOf(n, 0L), left)
        val done = input.skip(k)
        left -= done
        return done
    }

    override fun available(): Int = minOf(left, Int.MAX_VALUE.toLong()).toInt()

    override fun close() {
        input.close()
    }
}

/**
 * Serves the files of complete packs at `/_packs/<mapVersionId>/<file>` with
 * HTTP Range support (05 §4.6.6), so MapLibre GL JS reads PMTiles and
 * FlatGeobuf files from the device exactly as it would from the network.
 * Everything else goes to Capacitor. It also recovers from a lost render
 * process (05 §9.4).
 */
class PackWebViewClient(private val shell: Bridge, private val store: PackStore) : BridgeWebViewClient(shell) {
    companion object {
        const val PREFIX = "/_packs/"

        fun baseUrl(scheme: String, host: String, mapVersionId: String) = "$scheme://$host$PREFIX$mapVersionId/"

        private fun contentType(name: String) = when (name.substringAfterLast('.')) {
            "json" -> "application/json"
            "gz" -> "application/gzip"
            else -> "application/octet-stream"
        }

        private fun reply(status: Int, reason: String, headers: Map<String, String> = emptyMap()) =
            WebResourceResponse(
                "text/plain", null, status, reason,
                headers + mapOf("Access-Control-Allow-Origin" to "*"),
                ByteArrayInputStream(ByteArray(0)),
            )
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        // Capacitor tells its listeners; the shell's recovery decides the answer.
        super.onRenderProcessGone(view, detail)
        return WebViewRecovery.onRenderProcessGone(shell.activity, view, detail.didCrash())
    }

    override fun onPageFinished(view: WebView, url: String?) {
        super.onPageFinished(view, url)
        WebViewRecovery.onPageFinished(shell.activity)
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val path = request.url.path
        if (path == null || !path.startsWith(PREFIX)) return super.shouldInterceptRequest(view, request)

        if (request.method == "OPTIONS") {
            return reply(
                204, "No Content",
                mapOf(
                    "Access-Control-Allow-Methods" to "GET, HEAD, OPTIONS",
                    "Access-Control-Allow-Headers" to "Range, If-Match, If-None-Match",
                    "Access-Control-Max-Age" to "86400",
                ),
            )
        }
        if (request.method != "GET" && request.method != "HEAD") {
            return reply(405, "Method Not Allowed", mapOf("Allow" to "GET, HEAD, OPTIONS"))
        }
        val parts = path.removePrefix(PREFIX).split('/')
        if (parts.size != 2) return reply(404, "Not Found")
        val file = store.fileOf(parts[0], parts[1]) ?: return reply(404, "Not Found")
        val size = file.length()

        val etag = "\"${parts[1].substringBefore('.')}\""
        val headers = HashMap<String, String>()
        headers["Accept-Ranges"] = "bytes"
        headers["ETag"] = etag
        headers["Cache-Control"] = "no-store"
        headers["Access-Control-Allow-Origin"] = "*"
        headers["Access-Control-Expose-Headers"] = "Content-Range, Content-Length, Accept-Ranges, ETag"

        // The WebView keeps the case the page used: pmtiles sends "range".
        fun header(name: String): String? =
            request.requestHeaders.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value

        val match = header("If-Match")
        if (match != null && match != "*" && match != etag) return reply(412, "Precondition Failed", headers)

        var status = 200
        var reason = "OK"
        var length = size
        header("Range")?.let { value ->
            when (val range = ByteRange.parse(value, size)) {
                is ByteRange.Range -> {
                    status = 206
                    reason = "Partial Content"
                    headers["Content-Range"] = "bytes ${range.first}-${range.last}/$size"
                    // See PrefixStream: the stream starts at 0 and the WebView skips to `first`.
                    length = range.last + 1
                }
                ByteRange.Unsatisfiable -> {
                    headers["Content-Range"] = "bytes */$size"
                    return reply(416, "Range Not Satisfiable", headers)
                }
                ByteRange.Ignore -> Unit
            }
        }
        val body: InputStream = if (request.method == "HEAD" || size == 0L) {
            ByteArrayInputStream(ByteArray(0))
        } else {
            try {
                PrefixStream(file, length)
            } catch (e: IOException) {
                return reply(404, "Not Found")
            }
        }
        return WebResourceResponse(contentType(parts[1]), null, status, reason, headers, body)
    }
}
