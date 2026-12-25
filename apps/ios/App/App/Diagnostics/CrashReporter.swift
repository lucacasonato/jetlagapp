import CryptoKit
import Foundation
import MetricKit

/// Native crash, hang and resource-exception reports (05 §9.4). MetricKit hands
/// the app `MXDiagnosticPayload`s on the launch after the problem. This turns
/// them into reports in the shape of `POST /v1/telemetry/errors`, scrubs them,
/// keeps them in a spool directory until the server accepts them, and sends
/// them from native code, before the web view has loaded. They don't go through
/// the courier: its allow-list is for intents.
///
/// The spec keeps the spool in the App Group. The app has no App Group yet and
/// no extension that needs one, so the spool is in Application Support (not
/// backed up). Only a MetricKit payload for this app's own process arrives
/// here, so nothing else needs to read it.
final class CrashReporter: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = CrashReporter()
    /// 05 §9.4: at most 20 reports per request and a 64 KB body.
    static let maxBatch = 20
    static let maxBodyBytes = 60 * 1024
    /// Unsent reports kept on the device; the oldest are dropped.
    static let maxSpooled = 50

    private let directory: URL
    private let queue = DispatchQueue(label: "dev.lcas.jetlagapp.diagnostics")
    private let defaults: UserDefaults
    private let origin: URL?
    private let session: URLSession
    private let bridge: DiagnosticReport.Release.Bridge
    private let currentBuild: Int
    // Touched on `queue` only.
    private var flushing = false

    init(bundle: Bundle = .main, defaults: UserDefaults = .standard) {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = base.appendingPathComponent("jetlag-diagnostics", isDirectory: true)
        self.defaults = defaults
        origin = (bundle.object(forInfoDictionaryKey: "JetlagApiHost") as? String).flatMap { URL(string: "https://\($0)") }
        bridge = .init(major: BridgeProtocol.version.major, minor: BridgeProtocol.version.minor)
        currentBuild = Int(bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration)
        super.init()
        var url = directory
        try? FileManager.default.createDirectory(
            at: url, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    /// Called at launch, before the web view loads: subscribes, takes what
    /// MetricKit already has, and sends what is spooled.
    func start() {
        MXMetricManager.shared.add(self)
        let past = MXMetricManager.shared.pastDiagnosticPayloads
        let documents = past.map { $0.jsonRepresentation() }
        queue.async {
            for json in documents { self.collect(json) }
            #if DEBUG
            self.collectDebugPayload()
            #endif
            self.flush()
        }
    }

    // MARK: MXMetricManagerSubscriber

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let documents = payloads.map { $0.jsonRepresentation() }
        queue.async {
            for json in documents { self.collect(json) }
            self.flush()
        }
    }

    // MARK: Spool

    /// Spools the reports of one payload, unless this payload was seen before:
    /// `pastDiagnosticPayloads` can hand over the same ones again.
    func collect(_ payload: Data) {
        // A crash that the mark missed, or a watchdog kill, changes how the session ended.
        SessionTracker.shared.recorder.refine(withPayload: payload)
        let digest = SHA256.hash(data: payload).map { String(format: "%02x", $0) }.joined()
        var seen = defaults.stringArray(forKey: Self.seenKey) ?? []
        if seen.contains(digest) { return }
        seen.append(digest)
        defaults.set(Array(seen.suffix(50)), forKey: Self.seenKey)
        let reports = MetricKitReports.reports(fromPayload: payload, bridge: bridge, currentBuild: currentBuild)
        for report in reports { spool(report) }
    }

    private static let seenKey = "jetlag.diagnostics.seenPayloads"
    private static let deviceKey = "jetlag.diagnostics.deviceId"

    private func spool(_ report: DiagnosticReport) {
        guard let data = try? JSONEncoder().encode(report) else { return }
        let name = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(8)).json"
        try? data.write(to: directory.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        let files = spooledFiles()
        for old in files.dropLast(Self.maxSpooled) { try? FileManager.default.removeItem(at: old) }
    }

    private func spooledFiles() -> [URL] {
        let all = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return all.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    /// A random id for this install, only used by the server to rate-limit.
    private func deviceId() -> String {
        if let id = defaults.string(forKey: Self.deviceKey) { return id }
        let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        defaults.set(id, forKey: Self.deviceKey)
        return id
    }

    // MARK: Upload

    /// Sends the spool in batches. A batch that the server accepts, or that it
    /// refuses as invalid, is deleted; anything else stays for the next launch.
    func flush() {
        guard !flushing, let origin else { return }
        flushing = true
        let id = deviceId()
        Task.detached { [self] in
            await send(to: origin.appendingPathComponent("v1/telemetry/errors"), deviceId: id)
            queue.async { self.flushing = false }
        }
    }

    private func send(to url: URL, deviceId: String) async {
        while true {
            let batch = queue.sync { nextBatch() }
            if batch.files.isEmpty { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            // Every non-GET request takes one, a UUID v7.
            request.setValue(Self.uuidV7(), forHTTPHeaderField: "idempotency-key")
            request.httpBody = Data("{\"deviceId\":\"\(deviceId)\",\"reports\":[".utf8)
                + Data(batch.bodies.joined(separator: [UInt8(ascii: ",")])) + Data("]}".utf8)
            let status: Int
            do {
                let (_, response) = try await session.data(for: request)
                status = (response as? HTTPURLResponse)?.statusCode ?? 0
            } catch {
                return
            }
            // Accepted, or refused as invalid (it will never be accepted).
            // Anything else, such as 429, 5xx or a proxy's error page, stays
            // spooled for the next launch.
            guard (200..<300).contains(status) || [400, 413, 422].contains(status) else { return }
            queue.sync { for file in batch.files { try? FileManager.default.removeItem(at: file) } }
        }
    }

    /// A UUID v7: 48 bits of Unix milliseconds, then random bits.
    static func uuidV7(now: Date = Date()) -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        let milliseconds = UInt64(now.timeIntervalSince1970 * 1000)
        for i in 0..<6 { bytes[i] = UInt8((milliseconds >> UInt64(8 * (5 - i))) & 0xff) }
        for i in 6..<16 { bytes[i] = UInt8.random(in: 0...255) }
        bytes[6] = (bytes[6] & 0x0f) | 0x70
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        let hex = bytes.map { String(format: "%02x", $0) }.joined()
        let a = hex.prefix(8), b = hex.dropFirst(8).prefix(4), c = hex.dropFirst(12).prefix(4)
        let d = hex.dropFirst(16).prefix(4), e = hex.dropFirst(20)
        return "\(a)-\(b)-\(c)-\(d)-\(e)"
    }

    private func nextBatch() -> (files: [URL], bodies: [[UInt8]]) {
        var files: [URL] = []
        var bodies: [[UInt8]] = []
        var size = 64
        for file in spooledFiles() {
            guard let data = try? Data(contentsOf: file) else { continue }
            if size + data.count + 1 > Self.maxBodyBytes && !files.isEmpty { break }
            files.append(file)
            bodies.append(Array(data))
            size += data.count + 1
            if files.count == Self.maxBatch { break }
        }
        return (files, bodies)
    }

    #if DEBUG
    /// Debug builds only. MetricKit delivers nothing on the simulator, so
    /// `-jetlag-debug-payload <file>` feeds a payload through the same path.
    /// `-jetlag-debug-crash` crashes the app a moment after launch.
    private func collectDebugPayload() {
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: "-jetlag-debug-payload"), index + 1 < arguments.count,
           let data = try? Data(contentsOf: URL(fileURLWithPath: arguments[index + 1])) {
            collect(data)
        }
        if arguments.contains("-jetlag-debug-crash") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { Self.crashNow() }
        }
    }

    @inline(never)
    private static func crashNow() {
        let values: [Int] = []
        _ = values[Int(Date().timeIntervalSince1970) | 1]
    }
    #endif
}
