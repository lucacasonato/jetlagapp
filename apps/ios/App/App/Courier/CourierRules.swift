import Foundation

/// What the courier will send (05 §1.7): only already-built requests to the
/// app's own API, only on a short list of paths, with a short list of headers.
/// The web layer is trusted to build requests, not to aim them.
enum CourierRules {
    /// `/v1/games/{id}/courier/intents` (the route a courier token is accepted
    /// on; `/intents` answers it with 403) and `/v1/media/{id}/complete`. No
    /// query string. Scheme, host and port are `NativeUrlPolicy`'s to judge.
    static func isAllowedPath(_ path: String) -> Bool {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count >= 5, parts[0].isEmpty, parts[1] == "v1", isId(parts[3]) else { return false }
        switch parts[2] {
        case "games": return parts.count == 6 && parts[4] == "courier" && parts[5] == "intents"
        case "media": return parts.count == 5 && parts[4] == "complete"
        default: return false
        }
    }

    /// The URL to send a request to: the API origin plus the path, when the path
    /// is on the list and the URL passes the native allow-list. Nil otherwise.
    static func url(origin: String, path: String, policy: NativeUrlPolicy) -> URL? {
        guard isAllowedPath(path), policy.allows(origin + path) else { return nil }
        return URL(string: origin + path)
    }

    static func isId(_ text: String) -> Bool {
        !text.isEmpty && text.count <= 64 && text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }

    /// Request headers the web layer may set. Lower case.
    static let allowedHeaders: Set<String> = [
        "authorization", "content-type", "idempotency-key", "traceparent", "x-client", "accept-language",
    ]

    static let maxBodyBytes = 64 * 1024
    static let maxPending = 50

    /// Drops what is not allowed; nil when the request must be refused.
    static func headers(_ given: [String: String], id: String) -> [String: String]? {
        var out: [String: String] = [:]
        for (name, value) in given {
            let lower = name.lowercased()
            guard allowedHeaders.contains(lower), !value.contains("\n"), !value.contains("\r") else { return nil }
            out[lower] = value
        }
        // The key is the request id: the same key as the outbox's own send.
        guard out["idempotency-key"] == id else { return nil }
        return out
    }
}
