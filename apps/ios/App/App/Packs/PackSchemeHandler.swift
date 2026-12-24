import Foundation
import WebKit

/// Serves the files of complete packs to the web view with HTTP Range support
/// (05 §4.6.6), so MapLibre GL JS reads PMTiles and FlatGeobuf files from the
/// device exactly as it would from the network.
///
/// WebKit allows one scheme handler per scheme and Capacitor owns the one for
/// `capacitor`, so packs have a scheme of their own: `jetlag-pack://localhost/<mapVersionId>/<file>`.
/// The page is on another origin, which makes these requests cross-origin
/// fetches: the handler answers them with CORS headers, and answers the
/// preflight that a `Range` or `If-Match` header can trigger.
@MainActor
final class PackSchemeHandler: NSObject, WKURLSchemeHandler {
    nonisolated static let scheme = "jetlag-pack"
    nonisolated static let host = "localhost"
    /// Bytes handed to WebKit at a time.
    private static let piece = 512 * 1024

    private let store: PackStore
    private var reads: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(store: PackStore = .shared) {
        self.store = store
    }

    nonisolated static func baseURL(for mapVersionId: String) -> String {
        "\(scheme)://\(host)/\(mapVersionId)/"
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let method = task.request.httpMethod ?? "GET"
        if method == "OPTIONS" {
            return reply(task, url: url, status: 204, headers: [
                "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
                "Access-Control-Allow-Headers": "Range, If-Match, If-None-Match",
                "Access-Control-Max-Age": "86400",
            ])
        }
        guard method == "GET" || method == "HEAD" else {
            return reply(task, url: url, status: 405, headers: ["Allow": "GET, HEAD, OPTIONS"])
        }
        let parts = url.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard parts.count == 2, let file = store.fileURL(id: parts[0], name: parts[1]),
              let size = PackStore.size(of: file)
        else { return reply(task, url: url, status: 404, headers: [:]) }

        let etag = "\"\(parts[1].split(separator: ".").first.map(String.init) ?? parts[1])\""
        var headers = [
            "Content-Type": Self.contentType(of: parts[1]),
            "Accept-Ranges": "bytes",
            "ETag": etag,
            "Cache-Control": "no-store",
        ]
        if let match = task.request.value(forHTTPHeaderField: "If-Match"), match != "*", match != etag {
            return reply(task, url: url, status: 412, headers: headers)
        }

        var start = 0
        var end = size - 1
        var status = 200
        if let header = task.request.value(forHTTPHeaderField: "Range") {
            switch Self.parseRange(header, size: size) {
            case .range(let first, let last):
                (start, end, status) = (first, last, 206)
                headers["Content-Range"] = "bytes \(first)-\(last)/\(size)"
            case .unsatisfiable:
                headers["Content-Range"] = "bytes */\(size)"
                return reply(task, url: url, status: 416, headers: headers)
            case .ignore:
                break
            }
        }
        let length = max(0, end - start + 1)
        headers["Content-Length"] = String(length)
        for (name, value) in Self.corsHeaders { headers[name] = value }
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        if method == "HEAD" || length == 0 { return task.didFinish() }

        let id = ObjectIdentifier(task)
        nonisolated(unsafe) let boxed = task
        reads[id] = Task { [weak self] in
            var sent = 0
            do {
                let handle = try FileHandle(forReadingFrom: file)
                defer { try? handle.close() }
                try handle.seek(toOffset: UInt64(start))
                while sent < length {
                    try Task.checkCancellation()
                    let want = min(Self.piece, length - sent)
                    let data = try await Self.read(handle, count: want)
                    if data.isEmpty { break }
                    sent += data.count
                    guard let self, self.reads[id] != nil else { return }
                    boxed.didReceive(data)
                }
                guard let self, self.reads[id] != nil else { return }
                self.reads[id] = nil
                if sent == length { boxed.didFinish() } else { boxed.didFailWithError(URLError(.cannotDecodeContentData)) }
            } catch is CancellationError {
                // WebKit stopped the task; it wants no more calls.
            } catch {
                guard let self, self.reads[id] != nil else { return }
                self.reads[id] = nil
                boxed.didFailWithError(URLError(.cannotOpenFile))
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        reads[id]?.cancel()
        reads[id] = nil
    }

    /// Reads off the main actor, so a large range doesn't hold up the UI.
    private nonisolated static func read(_ handle: FileHandle, count: Int) async throws -> Data {
        return try await Task.detached(priority: .userInitiated) {
            try handle.read(upToCount: count) ?? Data()
        }.value
    }

    private func reply(_ task: any WKURLSchemeTask, url: URL, status: Int, headers: [String: String]) {
        var all = headers
        all["Content-Length"] = "0"
        for (name, value) in Self.corsHeaders { all[name] = value }
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: all)!)
        task.didFinish()
    }

    private static let corsHeaders = [
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, ETag",
    ]

    private nonisolated static func contentType(of name: String) -> String {
        switch name.split(separator: ".").last {
        case "json": "application/json"
        case "gz": "application/gzip"
        default: "application/octet-stream"
        }
    }

    enum ByteRange: Equatable {
        case range(Int, Int)
        case unsatisfiable
        /// Not a single byte range: the whole file is sent, as RFC 9110 allows.
        case ignore
    }

    /// One range, `a-b`, `a-` or `-n` (RFC 9110 §14.1.2).
    nonisolated static func parseRange(_ header: String, size: Int) -> ByteRange {
        let trimmed = header.trimmingCharacters(in: .whitespaces)
        guard trimmed.lowercased().hasPrefix("bytes=") else { return .ignore }
        let spec = trimmed.dropFirst(6)
        // Several ranges are not served: answering with the whole file is allowed.
        guard !spec.contains(",") else { return .ignore }
        let ends = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard ends.count == 2 else { return .ignore }
        let first = ends[0].trimmingCharacters(in: .whitespaces)
        let last = ends[1].trimmingCharacters(in: .whitespaces)
        if first.isEmpty {
            guard let count = Int(last), count >= 0, last.allSatisfy(\.isNumber) else { return .ignore }
            if count == 0 || size == 0 { return .unsatisfiable }
            return .range(max(0, size - count), size - 1)
        }
        guard first.allSatisfy(\.isNumber), let a = Int(first) else { return .ignore }
        if last.isEmpty {
            return a < size ? .range(a, size - 1) : .unsatisfiable
        }
        guard last.allSatisfy(\.isNumber), let b = Int(last) else { return .ignore }
        if b < a { return .ignore }
        return a < size ? .range(a, min(b, size - 1)) : .unsatisfiable
    }
}
