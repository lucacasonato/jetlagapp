// SPIKE S2 (throwaway). iOS side of the offline-pack test:
//
//  - `PackSpikePlugin`: Capacitor plugin `PackSpike` with `download`, `status`
//    and `remove`. Resumable chunked download (8 MiB Range requests, sha256 per
//    chunk, whole-file sha256 at the end, atomic directory swap).
//  - `PackSchemeHandler`: a WKURLSchemeHandler that serves `/_packs/<id>/<file>`
//    from the pack directory with HTTP Range. Capacitor registers its own
//    handler for `capacitor://` and WebKit allows one handler per scheme, so
//    this handler wraps Capacitor's and forwards everything else to it.
//  - `PackViewController`: CAPBridgeViewController subclass that installs the
//    wrapper (see `PackConfiguration`) and registers the plugin.
//
// Mode switch for the measurements: `defaults write dev.lcas.jetlagapp
// s2.handler stock` makes the wrapper pass everything through and routes
// `/_packs/` to the files with Capacitor's own handler (Router override).

import Capacitor
import CryptoKit
import UIKit
import WebKit

// MARK: - Storage

enum PackStorage {
    static var root: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("packs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        var d = dir
        try? d.setResourceValues(v)
        return dir
    }

    static func dir(_ id: String) -> URL { root.appendingPathComponent(id, isDirectory: true) }
    static func partDir(_ id: String) -> URL { root.appendingPathComponent("\(id).part", isDirectory: true) }
    static func valid(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 160 && s.unicodeScalars.allSatisfy {
            CharacterSet.alphanumerics.contains($0) || $0 == "_" || $0 == "." || $0 == "-"
        } && s != "." && s != ".."
    }
}

// MARK: - Download

struct PackFileEntry {
    let path: String
    let sha256: String
    let bytes: Int
    let chunkBytes: Int
    let chunkHashes: [String]  // empty when the file is a single piece
    var name: String { String(path.split(separator: "/").last ?? "") }
}

struct PackError: Error, CustomStringConvertible {
    let description: String
}

func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func sha256HexOfFile(_ url: URL) throws -> String {
    let h = try FileHandle(forReadingFrom: url)
    defer { try? h.close() }
    var hasher = SHA256()
    while let d = try h.read(upToCount: 1 << 20), !d.isEmpty { hasher.update(data: d) }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

final class PackDownloader: @unchecked Sendable {
    let base: String
    let mapVersionId: String
    let files: [PackFileEntry]
    let total: Int
    let stopAfterChunks: Int
    let progress: (Int, Int, String) -> Void
    private let session = URLSession(configuration: .ephemeral)
    private let fm = FileManager.default

    init(base: String, manifest: [String: Any], stopAfterChunks: Int, progress: @escaping (Int, Int, String) -> Void) throws {
        self.base = base
        self.progress = progress
        self.stopAfterChunks = stopAfterChunks
        guard let id = manifest["mapVersionId"] as? String, PackStorage.valid(id),
            let raw = manifest["files"] as? [[String: Any]],
            let sizes = manifest["sizes"] as? [String: Any], let total = sizes["totalBytes"] as? Int
        else { throw PackError(description: "bad manifest") }
        self.mapVersionId = id
        self.total = total
        self.files = try raw.map { f in
            guard let path = f["path"] as? String, let sha = f["sha256"] as? String, let bytes = f["bytes"] as? Int
            else { throw PackError(description: "bad file entry") }
            let chunk = f["chunk"] as? [String: Any]
            return PackFileEntry(
                path: path, sha256: sha, bytes: bytes,
                chunkBytes: (chunk?["bytes"] as? Int) ?? max(bytes, 1),
                chunkHashes: (chunk?["sha256"] as? [String]) ?? [])
        }
        for f in files where !PackStorage.valid(f.name) { throw PackError(description: "bad file name") }
    }

    func run() async throws -> [String: Any] {
        let t0 = Date()
        let final = PackStorage.dir(mapVersionId)
        if fm.fileExists(atPath: final.appendingPathComponent("complete.json").path) {
            return ["ms": 0, "fetchedBytes": 0, "resumedFromBytes": total, "verifyMs": 0]
        }
        let part = PackStorage.partDir(mapVersionId)
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        var done = 0
        var resumed = 0
        var fetched = 0
        var chunksThisRun = 0
        var verifyMs = 0.0
        for f in files {
            let finalFile = part.appendingPathComponent(f.name)
            if fm.fileExists(atPath: finalFile.path) {
                done += f.bytes
                resumed += f.bytes
                continue
            }
            let partFile = part.appendingPathComponent("\(f.name).part")
            let stateFile = part.appendingPathComponent("\(f.name).state")
            if !fm.fileExists(atPath: partFile.path) { fm.createFile(atPath: partFile.path, contents: nil) }
            let count = f.chunkHashes.isEmpty ? 1 : f.chunkHashes.count
            var verified = 0
            if let s = try? Data(contentsOf: stateFile), let n = Int(String(decoding: s, as: UTF8.self)) {
                verified = min(n, count)
            }
            let handle = try FileHandle(forUpdating: partFile)
            defer { try? handle.close() }
            // Drop anything past the verified prefix (a chunk that was in flight).
            try handle.truncate(atOffset: UInt64(min(verified * f.chunkBytes, f.bytes)))
            done += min(verified * f.chunkBytes, f.bytes)
            resumed += min(verified * f.chunkBytes, f.bytes)
            for i in verified..<count {
                let start = i * f.chunkBytes
                let end = min(start + f.chunkBytes, f.bytes) - 1
                var req = URLRequest(url: URL(string: "\(base)/\(f.path)")!)
                req.setValue("bytes=\(start)-\(end)", forHTTPHeaderField: "Range")
                let (data, resp) = try await session.data(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 206 || (code == 200 && count == 1) else {
                    throw PackError(description: "\(f.name) chunk \(i): HTTP \(code)")
                }
                guard data.count == end - start + 1 else { throw PackError(description: "\(f.name) chunk \(i): short body") }
                let v0 = Date()
                let want = f.chunkHashes.isEmpty ? f.sha256 : f.chunkHashes[i]
                guard sha256Hex(data) == want else { throw PackError(description: "\(f.name) chunk \(i): sha256 mismatch") }
                verifyMs += Date().timeIntervalSince(v0) * 1000
                try handle.seek(toOffset: UInt64(start))
                try handle.write(contentsOf: data)
                try handle.synchronize()
                try Data("\(i + 1)".utf8).write(to: stateFile, options: .atomic)
                done += data.count
                fetched += data.count
                chunksThisRun += 1
                progress(done, total, f.name)
                if stopAfterChunks > 0 && chunksThisRun >= stopAfterChunks { throw PackError(description: "interrupted") }
            }
            try handle.close()
            let v0 = Date()
            guard try sha256HexOfFile(partFile) == f.sha256 else { throw PackError(description: "\(f.name): file sha256 mismatch") }
            verifyMs += Date().timeIntervalSince(v0) * 1000
            try fm.moveItem(at: partFile, to: finalFile)
            try? fm.removeItem(at: stateFile)
        }
        try Data("{}".utf8).write(to: part.appendingPathComponent("complete.json"))
        try? fm.removeItem(at: final)
        try fm.moveItem(at: part, to: final)  // the atomic swap
        return [
            "ms": Int(Date().timeIntervalSince(t0) * 1000), "fetchedBytes": fetched,
            "resumedFromBytes": resumed, "verifyMs": Int(verifyMs),
        ]
    }
}

// MARK: - Plugin

@objc(PackSpikePlugin)
public class PackSpikePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PackSpikePlugin"
    public let jsName = "PackSpike"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]
    private var lastNotify = Date.distantPast

    @objc func status(_ call: CAPPluginCall) {
        guard let id = call.getString("mapVersionId"), PackStorage.valid(id) else { return call.reject("bad id") }
        let fm = FileManager.default
        if fm.fileExists(atPath: PackStorage.dir(id).appendingPathComponent("complete.json").path) {
            return call.resolve(["state": "complete"])
        }
        call.resolve(["state": fm.fileExists(atPath: PackStorage.partDir(id).path) ? "partial" : "none"])
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let id = call.getString("mapVersionId"), PackStorage.valid(id) else { return call.reject("bad id") }
        try? FileManager.default.removeItem(at: PackStorage.dir(id))
        try? FileManager.default.removeItem(at: PackStorage.partDir(id))
        call.resolve()
    }

    @objc func download(_ call: CAPPluginCall) {
        guard let base = call.getString("baseUrl"), let text = call.getString("manifest"),
            let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
        else { return call.reject("bad arguments") }
        let stop = call.getInt("stopAfterChunks") ?? 0
        do {
            let d = try PackDownloader(base: base, manifest: obj, stopAfterChunks: stop) { [weak self] done, total, name in
                guard let self else { return }
                let now = Date()
                if now.timeIntervalSince(self.lastNotify) < 0.25 { return }
                self.lastNotify = now
                self.notifyListeners("progress", data: ["bytesDone": done, "bytesTotal": total, "file": name])
            }
            Task.detached {
                do { call.resolve(try await d.run()) } catch { call.reject("\(error)") }
            }
        } catch {
            call.reject("\(error)")
        }
    }
}

// MARK: - Scheme handler with Range

final class PackSchemeHandler: NSObject, WKURLSchemeHandler, @unchecked Sendable {
    private let inner: WKURLSchemeHandler
    private let lock = NSLock()
    private var live = Set<ObjectIdentifier>()
    private let queue = DispatchQueue(label: "pack.read", qos: .userInitiated, attributes: .concurrent)
    private static let piece = 512 * 1024

    init(inner: WKURLSchemeHandler) { self.inner = inner }

    private var passthrough: Bool { UserDefaults.standard.string(forKey: "s2.handler") == "stock" }

    private func isLive(_ t: WKURLSchemeTask) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return live.contains(ObjectIdentifier(t))
    }

    private func finish(_ t: WKURLSchemeTask) {
        lock.lock()
        live.remove(ObjectIdentifier(t))
        lock.unlock()
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.path.hasPrefix("/_packs/"), !passthrough else {
            inner.webView(webView, start: task)
            return
        }
        let parts = url.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard parts.count == 3, PackStorage.valid(parts[1]), PackStorage.valid(parts[2]) else {
            return reply(task, url, status: 404, headers: [:], body: nil)
        }
        let file = PackStorage.dir(parts[1]).appendingPathComponent(parts[2])
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: file.path),
            let size = (attrs[.size] as? NSNumber)?.intValue
        else { return reply(task, url, status: 404, headers: [:], body: nil) }
        let method = task.request.httpMethod ?? "GET"
        var headers = [
            "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
        ]
        var start = 0
        var end = size - 1
        var status = 200
        if let h = task.request.value(forHTTPHeaderField: "Range") {
            guard let r = Self.parseRange(h, size: size) else {
                headers["Content-Range"] = "bytes */\(size)"
                return reply(task, url, status: 416, headers: headers, body: nil)
            }
            (start, end) = r
            status = 206
            headers["Content-Range"] = "bytes \(start)-\(end)/\(size)"
        }
        let length = end - start + 1
        headers["Content-Length"] = String(length)
        lock.lock()
        live.insert(ObjectIdentifier(task))
        lock.unlock()
        let resp = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(resp)
        if method == "HEAD" {
            finish(task)
            return task.didFinish()
        }
        // Read off the main thread, deliver on it, one piece in flight.
        queue.async { [self] in
            guard let h = try? FileHandle(forReadingFrom: file) else {
                DispatchQueue.main.async {
                    if self.isLive(task) { self.finish(task); task.didFailWithError(URLError(.cannotOpenFile)) }
                }
                return
            }
            defer { try? h.close() }
            try? h.seek(toOffset: UInt64(start))
            var left = length
            let gate = DispatchSemaphore(value: 0)
            while left > 0 && isLive(task) {
                let data = (try? h.read(upToCount: min(Self.piece, left))) ?? Data()
                if data.isEmpty { break }
                left -= data.count
                DispatchQueue.main.async {
                    if self.isLive(task) { task.didReceive(data) }
                    gate.signal()
                }
                gate.wait()
            }
            DispatchQueue.main.async {
                guard self.isLive(task) else { return }
                self.finish(task)
                if left == 0 { task.didFinish() } else { task.didFailWithError(URLError(.cannotDecodeContentData)) }
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        finish(task)
        inner.webView(webView, stop: task)
    }

    private func reply(_ task: WKURLSchemeTask, _ url: URL, status: Int, headers: [String: String], body: Data?) {
        var h = headers
        h["Content-Length"] = String(body?.count ?? 0)
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: h)!)
        if let body { task.didReceive(body) }
        task.didFinish()
    }

    /// Single range only: `a-b`, `a-` and `-n`. Anything else is unsatisfiable.
    static func parseRange(_ header: String, size: Int) -> (Int, Int)? {
        guard header.hasPrefix("bytes="), size > 0 else { return nil }
        let spec = header.dropFirst(6)
        let ends = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard ends.count == 2, !spec.contains(",") else { return nil }
        if ends[0].isEmpty {
            guard let n = Int(ends[1]), n > 0 else { return nil }
            return (max(0, size - n), size - 1)
        }
        guard let a = Int(ends[0]), a < size else { return nil }
        if ends[1].isEmpty { return (a, size - 1) }
        guard let b = Int(ends[1]), b >= a else { return nil }
        return (a, min(b, size - 1))
    }
}

/// WebKit allows one handler per scheme and Capacitor installs its own for
/// `capacitor`. Capacitor calls `setURLSchemeHandler` on the configuration it
/// gets from `webViewConfiguration(for:)`; this subclass wraps that handler.
final class PackConfiguration: WKWebViewConfiguration {
    override func setURLSchemeHandler(_ handler: WKURLSchemeHandler?, forURLScheme scheme: String) {
        if let handler, scheme == "capacitor" {
            super.setURLSchemeHandler(PackSchemeHandler(inner: handler), forURLScheme: scheme)
        } else {
            super.setURLSchemeHandler(handler, forURLScheme: scheme)
        }
    }
}

/// For the "stock" comparison: Capacitor's own handler serves any file the
/// router names, and it implements Range, so `/_packs/...` can point at the pack.
struct PackRouter: Router {
    var basePath: String = ""
    func route(for path: String) -> String {
        if path.hasPrefix("/_packs/") {
            return PackStorage.root.path + String(path.dropFirst("/_packs".count))
        }
        return CapacitorRouter(basePath: basePath).route(for: path)
    }
}

extension CapacitorRouter {
    init(basePath: String) {
        self.init()
        self.basePath = basePath
    }
}

public final class PackViewController: CAPBridgeViewController {
    override public func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let base = super.webViewConfiguration(for: instanceConfiguration)
        // Same object, subclass: no state of its own, so swapping the class is safe.
        object_setClass(base, PackConfiguration.self)
        return base
    }

    override public func router() -> Router { PackRouter() }

    override public func capacitorDidLoad() {
        bridge?.registerPluginInstance(PackSpikePlugin())
    }
}
