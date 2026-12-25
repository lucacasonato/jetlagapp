package dev.lcas.jetlagapp.diagnostics

/**
 * The client side of the PII scrubbing for error reports (05 §9.4). The server
 * scrubs again on receipt with the full rule set (`@jetlag/api` `scrub.ts`);
 * this is the part that must hold before anything leaves the device: URLs lose
 * query and fragment, tokens, emails, phone numbers, IP addresses, coordinates
 * and the user name in home paths are replaced. Over-scrubbing is fine.
 * Leaking is not.
 */
object ReportScrubber {
    /** Characters kept of a message, after scrubbing. */
    const val MAX_MESSAGE = 500

    private val SCHEME_URL = Regex("""[a-z][a-z0-9+.-]*://[^\s"'<>`)\]}]+""", RegexOption.IGNORE_CASE)
    private val BARE_QUERY = Regex("""[?#](?=[^\s"'<>]*=)[^\s"'<>]*""")
    private val HOME_PATH = Regex("""(?<![\w.])(/(?:Users|home)/|[A-Za-z]:\\Users\\)[^/\\\s"'<>:]+""")
    private val GEO_PAIR = Regex(
        """(?<![\d.])[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?\s*(?:,|;|/|\||\s)\s*[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?(?!\d)""",
        RegexOption.IGNORE_CASE,
    )
    private val GEO_KV = Regex("""\b(lat|lng|lon|long|latitude|longitude)\b(["']?\s*[:=]\s*)[-+]?\d+(?:\.\d+)?""", RegexOption.IGNORE_CASE)
    private val LONG_DECIMAL = Regex("""[-+]?\d+\.\d{5,}""")
    private val EMAIL = Regex("""[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}""")
    private val IPV4 = Regex("""(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)""")
    private val IPV6 = Regex("""(?<![\w:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![\w:])""", RegexOption.IGNORE_CASE)
    private val PREFIXED_ID = Regex("""(?<![\w])([a-z][a-z0-9]{1,5})_[A-Za-z0-9-]{16,}(?![\w-])""")
    private val JWT = Regex("""\bey[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*)?""")
    private val AUTH_SCHEME = Regex("""\b(Bearer|Basic|Token|Digest)\s+[A-Za-z0-9._~+/=-]{6,}""", RegexOption.IGNORE_CASE)
    private val SECRET_KV = Regex(
        """\b(access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|api[_-]?key|apikey|authorization|auth|otp|pin|magic|signature|sig|session|sid|cookie)\b(["']?\s*[:=]\s*["']?)(?!\[)[^\s"'&,;}]+""",
        RegexOption.IGNORE_CASE,
    )
    private val LONG_RUN = Regex("""[A-Za-z0-9_-]{20,}""")
    private val PHONE = Regex("""(?<![\w.])\+?\(?\d[\d\s().-]{6,}\d(?!\w)""")

    /** `https://user:pw@host/path?q#f` becomes `https://host/path`. */
    private fun stripUrl(url: String): String {
        val cut = url.indexOfFirst { it == '?' || it == '#' }.let { if (it < 0) url.length else it }
        val out = url.substring(0, cut)
        val scheme = out.indexOf("://")
        if (scheme < 0) return out
        val hostStart = scheme + 3
        val pathStart = out.indexOf('/', hostStart).let { if (it < 0) out.length else it }
        val at = out.substring(hostStart, pathStart).lastIndexOf('@')
        return if (at < 0) out else out.substring(0, hostStart) + out.substring(hostStart + at + 1)
    }

    /** Looks like a random token: has a digit, or mixes upper and lower case. */
    private fun looksRandom(run: String): Boolean {
        if (run.any { it.isDigit() } || run.length >= 40) return true
        val letters = run.filter { it.isLetter() }
        val upper = letters.count { it.isUpperCase() }
        if (upper == 0 || upper == letters.length) return false
        val ratio = upper.toDouble() / letters.length
        return ratio in 0.3..0.7
    }

    /** Scrubs free text such as an error message. */
    fun text(input: String): String {
        var out = SCHEME_URL.replace(input) { stripUrl(it.value) }
        out = BARE_QUERY.replace(out, "")
        out = HOME_PATH.replace(out, "$1[user]")
        out = GEO_KV.replace(out, "$1$2[geo]")
        out = GEO_PAIR.replace(out, "[geo]")
        out = LONG_DECIMAL.replace(out, "[num]")
        out = EMAIL.replace(out, "[email]")
        out = IPV4.replace(out, "[ip]")
        out = IPV6.replace(out, "[ip]")
        out = PREFIXED_ID.replace(out, "$1_*")
        out = JWT.replace(out, "[token]")
        out = AUTH_SCHEME.replace(out, "$1 [token]")
        out = SECRET_KV.replace(out, "$1$2[redacted]")
        out = LONG_RUN.replace(out) { if (looksRandom(it.value)) "[token]" else it.value }
        out = PHONE.replace(out) { if (it.value.count { c -> c.isDigit() } >= 8) "[phone]" else it.value }
        return out
    }

    /** A message: scrubbed, then cut to [MAX_MESSAGE] characters. */
    fun message(input: String): String = text(input).take(MAX_MESSAGE)
}
