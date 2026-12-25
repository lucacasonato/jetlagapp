import Foundation

/// The client side of the PII scrubbing for error reports (05 §9.4). The
/// server scrubs again on receipt with the full rule set (`@jetlag/api`
/// `scrub.ts`); this is the part that must hold before anything leaves the
/// device: URLs lose query and fragment, tokens, emails, phone numbers, IP
/// addresses, coordinates and the user name in home paths are replaced.
/// Over-scrubbing is fine. Leaking is not.
enum ReportScrubber {
    /// Characters kept of a message, after scrubbing.
    static let maxMessage = 500

    private static func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
        // The patterns are literals in this file.
        try! NSRegularExpression(pattern: pattern, options: options)
    }

    private static let schemeURL = regex(#"[a-z][a-z0-9+.-]*://[^\s"'<>`)\]}]+"#, .caseInsensitive)
    private static let bareQuery = regex(#"[?#](?=[^\s"'<>]*=)[^\s"'<>]*"#)
    private static let homePath = regex(#"(?<![\w.])(/(?:Users|home)/|[A-Za-z]:\\Users\\)[^/\\\s"'<>:]+"#)
    private static let appContainer = regex(
        #"/(?:private/)?var/mobile/Containers/(?:Data|Shared)/[A-Za-z]+/[0-9A-Fa-f-]{36}"#
    )
    private static let geoPair = regex(
        #"(?<![\d.])[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?\s*(?:,|;|/|\||\s)\s*[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?(?!\d)"#,
        .caseInsensitive
    )
    private static let geoKeyValue = regex(
        #"\b(lat|lng|lon|long|latitude|longitude)\b(["']?\s*[:=]\s*)[-+]?\d+(?:\.\d+)?"#,
        .caseInsensitive
    )
    private static let longDecimal = regex(#"[-+]?\d+\.\d{5,}"#)
    private static let email = regex(#"[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}"#)
    private static let ipv4 = regex(#"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)"#)
    private static let ipv6 = regex(#"(?<![\w:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![\w:])"#, .caseInsensitive)
    private static let jwt = regex(#"\bey[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*)?"#)
    private static let authScheme = regex(#"\b(Bearer|Basic|Token|Digest)\s+[A-Za-z0-9._~+/=-]{6,}"#, .caseInsensitive)
    private static let secretKeyValue = regex(
        #"\b(access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|api[_-]?key|apikey|authorization|auth|otp|pin|magic|signature|sig|session|sid|cookie)\b(["']?\s*[:=]\s*["']?)(?!\[)[^\s"'&,;}]+"#,
        .caseInsensitive
    )
    private static let longRun = regex(#"[A-Za-z0-9_-]{20,}"#)
    private static let phone = regex(#"(?<![\w.])\+?\(?\d[\d\s().-]{6,}\d(?!\w)"#)
    private static let prefixedId = regex(#"(?<![\w])([a-z][a-z0-9]{1,5})_[A-Za-z0-9-]{16,}(?![\w-])"#)

    private static func replace(_ expression: NSRegularExpression, in text: String, with template: String) -> String {
        let range = NSRange(text.startIndex..., in: text)
        return expression.stringByReplacingMatches(in: text, range: range, withTemplate: template)
    }

    /// `https://user:pw@host/path?q#f` becomes `https://host/path`.
    private static func stripURL(_ url: String) -> String {
        let cut = url.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? url.endIndex
        var out = String(url[..<cut])
        if let scheme = out.range(of: "://"), let at = out[scheme.upperBound...].prefix(while: { $0 != "/" }).lastIndex(of: "@") {
            out.removeSubrange(scheme.upperBound...at)
        }
        return out
    }

    /// Looks like a random token: has a digit, or mixes upper and lower case.
    private static func looksRandom(_ run: String) -> Bool {
        if run.contains(where: \.isNumber) || run.count >= 40 { return true }
        let letters = run.filter(\.isLetter)
        let upper = letters.filter(\.isUppercase).count
        guard upper > 0, upper < letters.count else { return false }
        let ratio = Double(upper) / Double(letters.count)
        return ratio >= 0.3 && ratio <= 0.7
    }

    /// Scrubs free text such as an error message.
    static func text(_ input: String) -> String {
        var out = input
        let range = NSRange(out.startIndex..., in: out)
        let urls = schemeURL.matches(in: out, range: range).reversed()
        for match in urls {
            guard let r = Range(match.range, in: out) else { continue }
            out.replaceSubrange(r, with: stripURL(String(out[r])))
        }
        out = replace(bareQuery, in: out, with: "")
        out = replace(appContainer, in: out, with: "[container]")
        out = replace(homePath, in: out, with: "$1[user]")
        out = replace(geoKeyValue, in: out, with: "$1$2[geo]")
        out = replace(geoPair, in: out, with: "[geo]")
        out = replace(longDecimal, in: out, with: "[num]")
        out = replace(email, in: out, with: "[email]")
        out = replace(ipv4, in: out, with: "[ip]")
        out = replace(ipv6, in: out, with: "[ip]")
        out = replace(prefixedId, in: out, with: "$1_*")
        out = replace(jwt, in: out, with: "[token]")
        out = replace(authScheme, in: out, with: "$1 [token]")
        out = replace(secretKeyValue, in: out, with: "$1$2[redacted]")
        let runs = longRun.matches(in: out, range: NSRange(out.startIndex..., in: out)).reversed()
        for match in runs {
            guard let r = Range(match.range, in: out), looksRandom(String(out[r])) else { continue }
            out.replaceSubrange(r, with: "[token]")
        }
        let phones = phone.matches(in: out, range: NSRange(out.startIndex..., in: out)).reversed()
        for match in phones {
            guard let r = Range(match.range, in: out) else { continue }
            if out[r].filter(\.isNumber).count >= 8 { out.replaceSubrange(r, with: "[phone]") }
        }
        return out
    }

    /// A message: scrubbed, then cut to `maxMessage` characters.
    static func message(_ input: String) -> String {
        String(text(input).prefix(maxMessage))
    }
}
