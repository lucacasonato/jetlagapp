import Foundation

/// One position as the shell keeps it. Times are milliseconds since the Unix
/// epoch on the device clock; the server offset is added when the fix is sent.
struct LocationSample: Equatable, Sendable {
    enum Source: String, Sendable { case foreground = "fg", background = "bg" }

    var at: Int64
    var lat: Double
    var lng: Double
    var accuracy: Double
    var speed: Double?
    var heading: Double?
    var altitude: Double?
    var altitudeAccuracy: Double?
    var source: Source
}

/// How the shell samples for a server profile (05 §8.1, 02 §6.1). `nil` means
/// the profile wants no updates at all: the sessions are released.
struct SamplingPlan: Equatable, Sendable {
    /// The `CLLocationUpdate.LiveConfiguration` that suits the profile.
    enum Mode: Equatable, Sendable { case otherNavigation, fitness }

    var mode: Mode
    /// A fix closer than this to the last kept one is dropped...
    var minDistance: Double
    /// ...unless this long has passed since it. The server's gap detection
    /// reads silence as a stopped phone, so a standing player still reports.
    var heartbeat: TimeInterval
    /// Seconds between uploads while the player moves and while they stand still (05 §8.1).
    var movingUploadInterval: TimeInterval
    var idleUploadInterval: TimeInterval

    static func plan(for profile: LocationProfile) -> SamplingPlan? {
        switch profile {
        case .active:
            SamplingPlan(mode: .otherNavigation, minDistance: 15, heartbeat: 60, movingUploadInterval: 5, idleUploadInterval: 60)
        case .endgameHider:
            SamplingPlan(mode: .fitness, minDistance: 5, heartbeat: 60, movingUploadInterval: 5, idleUploadInterval: 60)
        case .paused, .rest, .off:
            nil
        }
    }
}

/// Decides which fixes go into the queue. A value type with no clock of its
/// own, so a test can feed it any route.
struct SampleFilter: Sendable {
    /// The server ignores fixes worse than this (`IGNORE_ACCURACY_M`).
    static let worstAccuracy = 200.0

    enum Verdict: Equatable, Sendable {
        /// Keep it. `moved` is false for a heartbeat.
        case keep(moved: Bool)
        case drop(Reason)
    }

    enum Reason: Equatable, Sendable {
        case invalid, inaccurate, notNewer, tooClose
    }

    let plan: SamplingPlan
    private(set) var lastKept: LocationSample?

    init(plan: SamplingPlan, lastKept: LocationSample? = nil) {
        self.plan = plan
        self.lastKept = lastKept
    }

    mutating func evaluate(_ sample: LocationSample) -> Verdict {
        guard (-90...90).contains(sample.lat), (-180...180).contains(sample.lng), sample.accuracy >= 0 else {
            return .drop(.invalid)
        }
        guard sample.accuracy <= Self.worstAccuracy else { return .drop(.inaccurate) }
        guard let last = lastKept else {
            lastKept = sample
            return .keep(moved: true)
        }
        guard sample.at > last.at else { return .drop(.notNewer) }
        let moved = Self.meters(from: last, to: sample) >= plan.minDistance
        let quiet = Double(sample.at - last.at) / 1000
        guard moved || quiet >= plan.heartbeat else { return .drop(.tooClose) }
        lastKept = sample
        return .keep(moved: moved)
    }

    /// Great-circle distance in meters.
    static func meters(from a: LocationSample, to b: LocationSample) -> Double {
        let radians = Double.pi / 180
        let h = pow(sin((b.lat - a.lat) * radians / 2), 2)
            + cos(a.lat * radians) * cos(b.lat * radians) * pow(sin((b.lng - a.lng) * radians / 2), 2)
        return 2 * 6_371_008.8 * asin(min(1, sqrt(h)))
    }
}
