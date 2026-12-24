import Foundation

/// What the courier will send (05 §1.7): only already-built requests to the
/// app's own API, only on a short list of paths, with a short list of headers.
/// The web layer is trusted to build requests, not to aim them.
enum CourierRules {
    /// `/v1/games/{id}/intents` and `/v1/media/{id}/complete`.
    static func isAllowedPath(_ path: String) -> Bool {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 5, parts[0].isEmpty, parts[1] == "v1", isId(parts[3]) else { return false }
        return (parts[2] == "games" && parts[4] == "intents") || (parts[2] == "media" && parts[4] == "complete")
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
