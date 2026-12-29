import CoreLocation
import Foundation

/// The page's own position (05 §8.1): the my-location dot, following, distances
/// and the position of a radar or thermometer answer. It is the app's one
/// position source, the one the run's background session samples from, so the
/// OS asks once, in the app's name. The web view's `navigator.geolocation` is
/// not used in the shell: WKWebView would ask again, for "localhost".
///
/// A watch holds a `CLServiceSession` (*When In Use*) and reports through
/// `locationFix` events. One call reads one position. Both need the permission
/// the web layer asked for through `location.requestPermission`.
actor ForegroundLocation {
    static let shared = ForegroundLocation()

    enum LocationError: Error {
        case permission, unavailable
    }

    /// How long `getCurrent` waits for the first position.
    static let waitForFix: Duration = .seconds(10)

    private var serviceSession: CLServiceSession?
    private var updates: Task<Void, Never>?
    private var last: (fix: Fix, at: Int64)?
    private var onFix: (@Sendable (Fix) -> Void)?

    func setFixHandler(_ handler: (@Sendable (Fix) -> Void)?) {
        onFix = handler
    }

    // MARK: Calls from the bridge

    func startWatch() async throws {
        try await requireAllowed()
        guard updates == nil else {
            // Already running: the page gets the held position again.
            if let held = last?.fix { onFix?(held) }
            return
        }
        serviceSession = CLServiceSession(authorization: .whenInUse, fullAccuracyPurposeKey: LocationPermissions.preciseKey)
        updates = Task { [weak self] in
            do {
                for try await update in CLLocationUpdate.liveUpdates(.default) {
                    guard let self, !Task.isCancelled else { return }
                    await self.received(update)
                }
            } catch {
                // The stream ends when the session is released. Nothing to report.
            }
        }
    }

    func stopWatch() {
        updates?.cancel()
        updates = nil
        serviceSession?.invalidate()
        serviceSession = nil
    }

    /// One position at most `maxAgeMs` old (`0`: one taken now). Waits up to
    /// `waitForFix` for the system, then settles for the watch's newest, if
    /// there is one.
    func current(maxAgeMs: Int64) async throws -> Fix {
        try await requireAllowed()
        let wanted = max(maxAgeMs, Self.freshSlackMs)
        if let held = last, Self.nowMs() - held.at <= wanted, maxAgeMs > 0 { return held.fix }

        // The watch is running: its next position is the answer.
        let session = serviceSession == nil
            ? CLServiceSession(authorization: .whenInUse, fullAccuracyPurposeKey: LocationPermissions.preciseKey)
            : nil
        defer { session?.invalidate() }

        let newest = await Self.firstFix(within: wanted)
        guard let found = newest ?? last?.fix else { throw LocationError.unavailable }
        return found
    }

    // MARK: Fixes

    private func received(_ update: CLLocationUpdate) {
        guard let location = update.location, let fix = Self.fix(of: location) else { return }
        last = (fix, Self.nowMs())
        onFix?(fix)
    }

    private func requireAllowed() async throws {
        let permission = await MainActor.run { LocationPermissions.shared.status() }
        guard permission.authorization == .whenInUse else { throw LocationError.permission }
    }

    /// The first position the system gives that is no older than `maxAgeMs`.
    /// `nil` when the wait ran out.
    private static func firstFix(within maxAgeMs: Int64) async -> Fix? {
        await withTaskGroup(of: Fix?.self) { group in
            group.addTask {
                do {
                    for try await update in CLLocationUpdate.liveUpdates(.default) {
                        guard let location = update.location, let fix = Self.fix(of: location) else { continue }
                        let age = Self.nowMs() - Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded())
                        if age <= maxAgeMs { return fix }
                    }
                } catch {}
                return nil
            }
            group.addTask {
                try? await Task.sleep(for: Self.waitForFix)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    /// The bridge's fix of a location, or `nil` when the system had none (a negative accuracy).
    static func fix(of location: CLLocation) -> Fix? {
        let sample = LocationRunSession.sample(of: location, foreground: true)
        guard sample.accuracy >= 0 else { return nil }
        return LocationRunSession.event(of: sample)
    }

    /// A position this old counts as one taken now.
    static let freshSlackMs: Int64 = 2000

    private static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
}
