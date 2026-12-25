import Foundation

/// What the app knew about its session the last time something changed (05 §9.4).
/// iOS says nothing about why a process ended, so the app writes down what it
/// was doing and the next launch works out the rest.
struct SessionMarker: Codable, Equatable, Sendable {
    enum State: String, Codable, Sendable {
        /// In the foreground and receiving events.
        case active
        /// In the foreground but not receiving events: the app switcher, a call, a system sheet.
        case inactive
        case background
        /// `applicationWillTerminate` ran.
        case terminated
    }

    var state: State
    /// When the state last changed. After the process dies this is the last time it was seen alive.
    var at: Date
    var build: String
    var osVersion: String
    /// When the device booted, to tell a restart from a kill.
    var bootedAt: Date
    /// The system asked for memory in this session.
    var memoryWarning: Bool
}

/// A diagnostic that MetricKit delivered about an earlier session.
struct SessionRefinement: Equatable, Sendable {
    var kind: SessionEndKind
    /// The period the payload covers.
    var from: Date
    var to: Date
}

/// Works out how the previous session ended (`diagnostics.lastSessionEnd`, 05 §9.4).
enum SessionEndInference {
    /// Boot times of one boot differ by clock adjustments, never by this much.
    static let bootTolerance: TimeInterval = 10

    /// - Parameters:
    ///   - previous: the marker the previous session left, nil on the first launch.
    ///   - crashedAt: when the crash signal handler wrote its mark, if it did.
    static func infer(
        previous: SessionMarker?,
        crashedAt: Date?,
        build: String,
        osVersion: String,
        bootedAt: Date
    ) -> SessionEnd {
        guard let previous else {
            return SessionEnd(kind: crashedAt == nil ? .unknown : .crash, at: crashedAt.map(instant))
        }
        if let crashedAt { return SessionEnd(kind: .crash, at: instant(crashedAt)) }
        let at = instant(previous.at)
        // The app was told to terminate: a normal exit.
        if previous.state == .terminated { return SessionEnd(kind: .clean, at: at) }
        // A restart or an update ended the process, whatever it was doing.
        if abs(previous.bootedAt.timeIntervalSince(bootedAt)) > bootTolerance
            || previous.build != build || previous.osVersion != osVersion {
            return SessionEnd(kind: .killedBySystem, at: at)
        }
        switch previous.state {
        // Dying in the foreground without a crash mark: the system ran out of
        // memory or a watchdog fired. MetricKit may later say it was a crash
        // that the handler missed, or a hang.
        case .active: return SessionEnd(kind: .killedBySystem, at: at)
        // Gone from the background or the app switcher. The system kills
        // suspended apps without a word, so this can't be told from the user
        // swiping the app away, except after a memory warning, which makes a
        // system kill the likelier cause.
        case .inactive, .background:
            return SessionEnd(kind: previous.memoryWarning ? .killedBySystem : .userForceQuit, at: at)
        case .terminated: return SessionEnd(kind: .clean, at: at)
        }
    }

    /// RFC 3339 with milliseconds and `Z`, the bridge's `InstantString`.
    static func instant(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    // MARK: MetricKit

    /// The crashes and watchdog kills that a MetricKit payload (`jsonRepresentation()`) reports.
    /// A termination reason of `0x8badf00d` is the watchdog: the app hung.
    static func refinements(fromPayload json: Data) -> [SessionRefinement] {
        guard let root = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any],
              let from = MetricKitReports.date(root["timeStampBegin"] as? String),
              let to = MetricKitReports.date(root["timeStampEnd"] as? String)
        else { return [] }
        return (root["crashDiagnostics"] as? [[String: Any]] ?? []).map { entry in
            let detail = entry["diagnosticMetaData"] as? [String: Any] ?? [:]
            let reason = (detail["terminationReason"] as? String ?? "").lowercased()
            return SessionRefinement(kind: reason.contains("8badf00d") ? .anr : .crash, from: from, to: to)
        }
    }

    /// Applies what MetricKit found to the session end that was inferred. Only
    /// the guesses (`killedBySystem`, `userForceQuit`, `unknown`) give way: a
    /// crash the handler saw, or a normal exit, is more exact.
    static func refine(_ end: SessionEnd, with refinements: [SessionRefinement]) -> SessionEnd {
        guard [.killedBySystem, .userForceQuit, .unknown].contains(end.kind) else { return end }
        guard let at = end.at.flatMap(MetricKitReports.date) else { return end }
        // MetricKit payloads cover a day; the guessed time is when the session was last seen.
        let slack: TimeInterval = 60
        guard let match = refinements.last(where: { $0.from.addingTimeInterval(-slack) <= at && at <= $0.to.addingTimeInterval(slack) })
        else { return end }
        return SessionEnd(kind: match.kind, at: end.at)
    }
}

/// Keeps the marker of the running session and the answer for the previous one.
/// Everything is in `UserDefaults`, so it survives the process.
final class SessionRecorder: @unchecked Sendable {
    static let markerKey = "jetlag.diagnostics.sessionMarker"
    static let lastKey = "jetlag.diagnostics.lastSessionEnd"

    private let defaults: UserDefaults
    private let now: @Sendable () -> Date
    private let build: String
    private let osVersion: String
    private let bootedAt: Date
    private let lock = NSLock()
    private var marker: SessionMarker?
    private var last = SessionEnd(kind: .unknown)

    init(
        defaults: UserDefaults = .standard,
        build: String,
        osVersion: String,
        bootedAt: Date,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.defaults = defaults
        self.build = build
        self.osVersion = osVersion
        self.bootedAt = bootedAt
        self.now = now
    }

    /// Resolves the previous session from the marker it left, then starts this
    /// one in `state`. Call once, at launch.
    @discardableResult
    func begin(state: SessionMarker.State, crashedAt: Date?) -> SessionEnd {
        lock.lock()
        defer { lock.unlock() }
        let previous = defaults.data(forKey: Self.markerKey).flatMap { try? JSONDecoder().decode(SessionMarker.self, from: $0) }
        last = SessionEndInference.infer(
            previous: previous, crashedAt: crashedAt, build: build, osVersion: osVersion, bootedAt: bootedAt
        )
        defaults.set(try? JSONEncoder().encode(last), forKey: Self.lastKey)
        write(SessionMarker(
            state: state, at: now(), build: build, osVersion: osVersion, bootedAt: bootedAt, memoryWarning: false
        ))
        return last
    }

    /// How the previous session ended. `unknown` before `begin`.
    var lastSessionEnd: SessionEnd {
        lock.lock()
        defer { lock.unlock() }
        return last
    }

    func update(_ state: SessionMarker.State) {
        lock.lock()
        defer { lock.unlock() }
        guard var current = marker, current.state != state else { return }
        current.state = state
        current.at = now()
        write(current)
    }

    func noteMemoryWarning() {
        lock.lock()
        defer { lock.unlock() }
        guard var current = marker, !current.memoryWarning else { return }
        current.memoryWarning = true
        write(current)
    }

    /// Applies a MetricKit payload about an earlier session.
    func refine(withPayload json: Data) {
        let refinements = SessionEndInference.refinements(fromPayload: json)
        if refinements.isEmpty { return }
        lock.lock()
        defer { lock.unlock() }
        let refined = SessionEndInference.refine(last, with: refinements)
        if refined == last { return }
        last = refined
        defaults.set(try? JSONEncoder().encode(last), forKey: Self.lastKey)
    }

    private func write(_ value: SessionMarker) {
        marker = value
        defaults.set(try? JSONEncoder().encode(value), forKey: Self.markerKey)
    }
}
