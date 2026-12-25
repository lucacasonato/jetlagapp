import Foundation

/// One report in the wire shape of `POST /v1/telemetry/errors` (`zErrorReport`
/// in `@jetlag/api`).
struct DiagnosticReport: Codable, Sendable, Equatable {
    struct Release: Codable, Sendable, Equatable {
        struct Bridge: Codable, Sendable, Equatable {
            var major: Int
            var minor: Int
        }
        var bundleId: String
        var nativeBuild: Int
        var bridge: Bridge
    }

    struct Device: Codable, Sendable, Equatable {
        var modelClass: String
    }

    /// `{image, uuid, offset}`: the binary, its UUID and the offset into its text segment.
    struct Frame: Codable, Sendable, Equatable {
        var image: String
        var uuid: String
        var offset: Int
    }

    var kind: String
    var platform: String
    var release: Release
    var os: String
    var device: Device
    var occurredAt: String
    var name: String
    var message: String
    var frames: [Frame]
    var breadcrumbs: [String]
    var count: Int
}

/// Turns the JSON of an `MXDiagnosticPayload` (`jsonRepresentation()`) into
/// reports (05 §9.4). Pure, so it runs on a sample payload in tests.
///
/// Kinds: a crash is `native_crash` and a hang is `hang`. CPU and disk write
/// exceptions are resource problems, not crashes; the wire format has no kind
/// for them, so they are `hang` with their own `name`.
enum MetricKitReports {
    /// The most frames kept per report (the server keeps 50).
    static let maxFrames = 50

    static func reports(
        fromPayload json: Data,
        bridge: DiagnosticReport.Release.Bridge,
        currentBuild: Int
    ) -> [DiagnosticReport] {
        guard let root = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any] else { return [] }
        let meta = root["metaData"] as? [String: Any] ?? [:]
        let occurredAt = instant(root["timeStampEnd"] as? String ?? root["timeStampBegin"] as? String)

        func make(_ entry: [String: Any], kind: String, name: String, message: String) -> DiagnosticReport {
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            // The crashed build, which is not always the one running now.
            let build = Int(string(detail["appBuildVersion"]) ?? string(meta["appBuildVersion"]) ?? "") ?? currentBuild
            let device = string(detail["deviceType"]) ?? string(meta["deviceType"]) ?? ""
            let os = string(detail["osVersion"]) ?? string(meta["osVersion"]) ?? ""
            return DiagnosticReport(
                kind: kind,
                platform: "ios",
                release: .init(bundleId: "native", nativeBuild: build, bridge: bridge),
                os: String(ReportScrubber.text(osName(os)).prefix(64)),
                device: .init(modelClass: modelClass(device)),
                occurredAt: occurredAt,
                name: String(ReportScrubber.text(name).prefix(100)),
                message: ReportScrubber.message(message),
                frames: frames(from: entry["callStackTree"]),
                breadcrumbs: [],
                count: 1
            )
        }

        var out: [DiagnosticReport] = []
        for entry in root["crashDiagnostics"] as? [[String: Any]] ?? [] {
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            var name = exceptionName(int(detail["exceptionType"]))
            if let signal = signalName(int(detail["signal"])) { name += " (\(signal))" }
            let reason = [string(detail["terminationReason"]), string(detail["objectiveCexceptionReason"])]
                .compactMap { $0 }.joined(separator: " ")
            out.append(make(entry, kind: "native_crash", name: name, message: reason))
        }
        for entry in root["hangDiagnostics"] as? [[String: Any]] ?? [] {
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            let duration = string(detail["hangDuration"]).map { "hang \($0)" } ?? "hang"
            out.append(make(entry, kind: "hang", name: "MXHangDiagnostic", message: duration))
        }
        for entry in root["cpuExceptionDiagnostics"] as? [[String: Any]] ?? [] {
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            let used = string(detail["totalCPUTime"]).map { "cpu \($0)" } ?? "cpu exception"
            out.append(make(entry, kind: "hang", name: "MXCPUExceptionDiagnostic", message: used))
        }
        for entry in root["diskWriteExceptionDiagnostics"] as? [[String: Any]] ?? [] {
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            let written = string(detail["writesCaused"]).map { "writes \($0)" } ?? "disk write exception"
            out.append(make(entry, kind: "hang", name: "MXDiskWriteExceptionDiagnostic", message: written))
        }
        return out
    }

    // MARK: Call stacks

    /// The thread to report: the one the diagnostic is attributed to, else the first.
    /// In it, the path from the root to the leaf that has the most samples, innermost
    /// frame first. A crash has one path; a hang's tree branches.
    static func frames(from tree: Any?) -> [DiagnosticReport.Frame] {
        guard let tree = tree as? [String: Any],
              let stacks = tree["callStacks"] as? [[String: Any]], !stacks.isEmpty
        else { return [] }
        let stack = stacks.first { ($0["threadAttributed"] as? Bool) == true } ?? stacks[0]
        var chain: [DiagnosticReport.Frame] = []
        var level = stack["callStackRootFrames"]
        // The root frames are an array in some payloads and a single object in others.
        while chain.count < 512 {
            let candidates = (level as? [[String: Any]]) ?? (level as? [String: Any]).map { [$0] } ?? []
            guard let node = candidates.max(by: { (int($0["sampleCount"]) ?? 0) < (int($1["sampleCount"]) ?? 0) }) else { break }
            if let uuid = string(node["binaryUUID"]), let offset = int(node["offsetIntoBinaryTextSegment"]) {
                chain.append(.init(
                    image: String(ReportScrubber.text(string(node["binaryName"]) ?? "?").prefix(200)),
                    uuid: uuid.uppercased(),
                    offset: max(0, offset)
                ))
            }
            level = node["subFrames"]
        }
        return Array(chain.reversed().prefix(maxFrames))
    }

    // MARK: Fields

    private static func string(_ value: Any?) -> String? {
        if let text = value as? String, !text.isEmpty { return text }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
    }

    private static func int(_ value: Any?) -> Int? {
        if let number = value as? NSNumber { return number.intValue }
        if let text = value as? String { return Int(text) }
        return nil
    }

    /// RFC 3339 with milliseconds and `Z`, as `zInstant` wants. MetricKit writes
    /// `2025-01-02 03:04:05 +0000`.
    static func instant(_ text: String?) -> String {
        let output = ISO8601DateFormatter()
        output.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return output.string(from: date(text) ?? Date())
    }

    /// The time MetricKit or ISO 8601 wrote, or nil if it is neither.
    static func date(_ text: String?) -> Date? {
        guard let text else { return nil }
        let metricKit = DateFormatter()
        metricKit.locale = Locale(identifier: "en_US_POSIX")
        metricKit.dateFormat = "yyyy-MM-dd HH:mm:ss Z"
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return metricKit.date(from: text) ?? iso.date(from: text) ?? plain.date(from: text)
    }

    /// `iPhone OS 18.2 (22C152)` gives `iOS 18.2`.
    static func osName(_ text: String) -> String {
        guard let match = text.range(of: #"\d+(\.\d+)*"#, options: .regularExpression) else { return "iOS" }
        return "iOS \(text[match])"
    }

    /// `iPhone16,2` gives `iPhone`: the family only, never the exact model.
    static func modelClass(_ identifier: String) -> String {
        let family = identifier.prefix { $0.isLetter }
        return family.isEmpty ? "unknown" : String(family.prefix(32))
    }

    static func exceptionName(_ type: Int?) -> String {
        switch type {
        case 1: "EXC_BAD_ACCESS"
        case 2: "EXC_BAD_INSTRUCTION"
        case 3: "EXC_ARITHMETIC"
        case 4: "EXC_EMULATION"
        case 5: "EXC_SOFTWARE"
        case 6: "EXC_BREAKPOINT"
        case 7: "EXC_SYSCALL"
        case 8: "EXC_MACH_SYSCALL"
        case 9: "EXC_RPC_ALERT"
        case 10: "EXC_CRASH"
        case 11: "EXC_RESOURCE"
        case 12: "EXC_GUARD"
        default: "MXCrashDiagnostic"
        }
    }

    static func signalName(_ signal: Int?) -> String? {
        switch signal {
        case 4: "SIGILL"
        case 5: "SIGTRAP"
        case 6: "SIGABRT"
        case 8: "SIGFPE"
        case 9: "SIGKILL"
        case 10: "SIGBUS"
        case 11: "SIGSEGV"
        default: nil
        }
    }
}
