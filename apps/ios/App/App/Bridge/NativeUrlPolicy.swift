import Foundation

/// The origins that `media.upload` and `packs.download` may talk to (05 §13 N1):
/// the API and the media and maps buckets, from the build configuration. The
/// web layer hands over presigned URLs, and a compromised web layer must not be
/// able to aim the native side at another host. Only `https` is accepted; in
/// Debug builds the configured hosts are the local stack's, which also use
/// https (05 §17.3).
///
/// A URL is allowed when its scheme is `https`, it has no user info, and its
/// host and port equal an allowed one exactly. Hosts are not matched by suffix.
struct NativeUrlPolicy: Sendable {
    private struct Origin: Hashable, Sendable {
        let host: String
        let port: Int
    }

    private let origins: Set<Origin>

    /// The policy of this build: `JetlagApiHost` and `JetlagBucketHosts` from Info.plist.
    static let main = NativeUrlPolicy(bundle: .main)

    /// `hosts` are `host` or `host:port` entries. Entries that are not hosts are ignored,
    /// so a bad configuration allows less, never more.
    init(hosts: [String]) {
        origins = Set(hosts.compactMap(Self.origin(of:)))
    }

    init(apiHost: String?, bucketHosts: String?) {
        let buckets = (bucketHosts ?? "").split(separator: ",").map(String.init)
        self.init(hosts: [apiHost].compactMap { $0 } + buckets)
    }

    init(bundle: Bundle) {
        self.init(
            apiHost: bundle.object(forInfoDictionaryKey: "JetlagApiHost") as? String,
            bucketHosts: bundle.object(forInfoDictionaryKey: "JetlagBucketHosts") as? String
        )
    }

    func allows(_ text: String) -> Bool {
        // Presigned URLs are plain ASCII. Anything else (spaces, control
        // characters, backslashes, non-ASCII look-alikes) is parsed differently
        // by different parsers, so it is refused outright.
        guard !text.isEmpty, text.utf8.allSatisfy({ $0 > 0x20 && $0 < 0x7F && $0 != 0x5C }),
              let url = URL(string: text)
        else { return false }
        return allows(url)
    }

    func allows(_ url: URL) -> Bool {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https",
              parts.user == nil, parts.password == nil,
              let host = parts.percentEncodedHost, !host.contains("%"), !host.isEmpty
        else { return false }
        return origins.contains(Origin(host: host.lowercased(), port: parts.port ?? 443))
    }

    /// A redirect is followed only when it stays inside the allowed origins.
    func allowsRedirect(to url: URL?) -> Bool {
        url.map(allows) ?? false
    }

    /// Throws unless every URL of an upload plan is allowed.
    func validate(_ plan: MultipartPlan) throws {
        var urls = [plan.thumb?.url].compactMap { $0 }
        switch plan.upload {
        case .single(let single): urls.append(single.url)
        case .multipart(let multipart): urls += multipart.parts.map(\.url)
        }
        guard urls.allSatisfy(allows) else { throw Self.refusal }
    }

    /// Throws unless every file URL of a pack manifest is allowed.
    func validate(_ manifest: PackManifest) throws {
        guard manifest.files.allSatisfy({ allows($0.url) }) else { throw Self.refusal }
    }

    /// The thing to throw when the web layer hands over a URL that is not allowed.
    /// The message never carries the URL: presigned URLs are secrets.
    static var refusal: MediaError { .failed("url not allowed") }

    private static func origin(of entry: String) -> Origin? {
        let text = entry.trimmingCharacters(in: .whitespaces).lowercased()
        guard !text.isEmpty else { return nil }
        let pieces = text.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard pieces.count <= 2, let host = pieces.first,
              host.range(of: "^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$", options: .regularExpression) != nil
        else { return nil }
        if pieces.count == 2 {
            guard let port = Int(pieces[1]), (1...65535).contains(port) else { return nil }
            return Origin(host: host, port: port)
        }
        return Origin(host: host, port: 443)
    }
}
