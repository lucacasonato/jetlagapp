import CoreLocation
import Foundation
import Network

/// The location session of one run (05 §8.1): *When In Use* with a background
/// activity session, no *Always*. It holds a `CLServiceSession` and a
/// `CLBackgroundActivitySession` while the profile wants positions, samples
/// with `CLLocationUpdate.liveUpdates`, queues what passes the filter and lets
/// the uploader send it. Pauses and rests release both sessions. The run's
/// `until` ends everything, with or without the web view.
actor LocationRunSession {
    static let shared = LocationRunSession()

    enum SessionError: Error {
        case permission, badConfig(String)
    }

    private let store: SessionStore
    private let queue: LocationQueue
    private let uploader: LocationUploader
    private let apiHost: String?
    private var monitor: NWPathMonitor?

    private var config: LocationSessionConfig?
    private var state: LocationSessionStatusState = .idle
    private var reason: LocationStopReason?
    private var filter: SampleFilter?
    private var serviceSession: CLServiceSession?
    private var backgroundSession: CLBackgroundActivitySession?
    private var updates: Task<Void, Never>?
    private var updatesMode: SamplingPlan.Mode?
    private var untilTimer: Task<Void, Never>?
    private var lastFixAt: Int64?

    /// Called for every valid position, for the own-position dot while the web view is alive.
    private var onFix: (@Sendable (Fix) -> Void)?
    /// Called when the state or the reason changes, for `location.status` events.
    private var onStatus: (@Sendable (LocationSessionStatus) -> Void)?

    init(store: SessionStore = .shared, bundle: Bundle = .main, queueURL: URL? = nil, transport: UploadTransport = URLSessionTransport()) {
        self.store = store
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = queueURL ?? base.appendingPathComponent("jetlag-location/queue.sqlite")
        // A queue that cannot be opened must not stop sharing: fall back to memory.
        let opened = (try? LocationQueue(url: url)) ?? (try! LocationQueue(url: URL(fileURLWithPath: ":memory:")))
        queue = opened
        uploader = LocationUploader(queue: opened, transport: transport)
        apiHost = bundle.object(forInfoDictionaryKey: "JetlagApiHost") as? String
    }

    func setFixHandler(_ handler: (@Sendable (Fix) -> Void)?) {
        onFix = handler
    }

    func setStatusHandler(_ handler: (@Sendable (LocationSessionStatus) -> Void)?) {
        onStatus = handler
    }

    /// Moves to `next` and tells the page when that changes what it knows.
    private func transition(to next: LocationSessionStatusState, reason nextReason: LocationStopReason?) async {
        let changed = next != state || nextReason != reason
        state = next
        reason = nextReason
        guard changed, let onStatus else { return }
        onStatus(await status())
    }

    // MARK: Calls from the bridge

    func start(_ config: LocationSessionConfig) async throws {
        let permission = await MainActor.run { LocationPermissions.shared.status() }
        guard permission.authorization == .whenInUse else { throw SessionError.permission }
        try validate(config)
        if let previous = self.config, previous.gameId != config.gameId { try? queue.removeAll() }
        await teardownSampling()
        self.config = config
        filter = nil
        store.save(config)
        await apply()
    }

    func update(_ patch: LocationSessionConfigPatch) async throws {
        guard var merged = config else { throw SessionError.badConfig("no session") }
        if let gameId = patch.gameId { merged.gameId = gameId }
        if let url = patch.uploadUrl { merged.uploadUrl = url }
        if let token = patch.uploadToken { merged.uploadToken = token }
        if let profile = patch.profile { merged.profile = profile }
        if let until = patch.until { merged.until = until }
        if let offset = patch.clockOffset { merged.clockOffset = offset }
        try validate(merged)
        if merged.gameId != config?.gameId { try? queue.removeAll() }
        config = merged
        store.save(merged)
        await apply()
    }

    func stop() async {
        await end(.stopped, reason: .stopped)
        store.clear()
        config = nil
    }

    func status() async -> LocationSessionStatus {
        let queued = (try? queue.count()) ?? 0
        let battery = AppActivity.shared.batterySnapshot.map {
            LocationSessionStatusBattery(level: $0.level, lowPower: AppActivity.shared.isLowPower)
        }
        return LocationSessionStatus(
            state: state, reason: reason, profile: config?.profile,
            lastFixAt: lastFixAt.map(LocationWire.instant(ms:)),
            lastUploadAt: await uploader.lastUploadAt.map(LocationWire.instant(ms:)),
            queued: queued, battery: battery
        )
    }

    /// At launch. When Core Location relaunches the app in the background, or
    /// the user opens it after the system ended it, sharing resumes at once.
    func resumeAfterLaunch() async {
        guard config == nil, let saved = store.load() else { return }
        guard let until = LocationWire.milliseconds(ofInstant: saved.until), until > Self.nowMs() else {
            store.clear()
            return
        }
        config = saved
        await apply()
    }

    // MARK: Applying the profile

    private func validate(_ config: LocationSessionConfig) throws {
        guard UploadTarget.make(uploadUrl: config.uploadUrl, gameId: config.gameId, apiHost: apiHost) != nil else {
            throw SessionError.badConfig("upload url not allowed")
        }
        guard let until = LocationWire.milliseconds(ofInstant: config.until), until > Self.nowMs() else {
            throw SessionError.badConfig("until is over")
        }
        if let offset = config.clockOffset, LocationWire.milliseconds(ofSignedDuration: offset) == nil {
            throw SessionError.badConfig("bad clock offset")
        }
    }

    private func apply() async {
        guard let config else { return }
        let offset = config.clockOffset.flatMap(LocationWire.milliseconds(ofSignedDuration:)) ?? 0
        let target = UploadTarget.make(uploadUrl: config.uploadUrl, gameId: config.gameId, apiHost: apiHost)
        await uploader.configure(
            target: target, token: config.uploadToken, offsetMs: offset,
            battery: { AppActivity.shared.batterySnapshot },
            onSharing: { [weak self] wanted in
                guard !wanted else { return }
                Task { await self?.serverWantsNoPositions() }
            },
            onRejected: { [weak self] in
                Task { await self?.serverRejectedSender() }
            }
        )
        startMonitoring()
        await uploader.start()
        armUntilTimer()

        guard let plan = SamplingPlan.plan(for: config.profile) else {
            await teardownSampling()
            await RunActivityController.shared.endAll()
            if config.profile == .off {
                await transition(to: .stopped, reason: .stopped)
            } else {
                await transition(to: .paused, reason: .server)
            }
            return
        }
        if updates == nil || updatesMode != plan.mode {
            await teardownSampling()
            acquireSessions(plan)
        }
        if filter?.plan != plan { filter = SampleFilter(plan: plan, lastKept: filter?.lastKept) }
        await uploader.setInterval(plan.movingUploadInterval)
        await transition(to: .running, reason: nil)
    }

    /// The server refused the token. Sampling stops and the queue stays; a new
    /// token from the web layer (`updateSession`) starts it again.
    private func serverRejectedSender() async {
        guard state == .running else { return }
        await teardownSampling()
        await RunActivityController.shared.endAll()
        await transition(to: .stopped, reason: .rejected)
    }

    /// The server's ack says nobody wants positions now (a pause or a rest).
    /// Sampling stops and the activity ends. The web layer starts it again, in
    /// the foreground, when the game resumes.
    private func serverWantsNoPositions() async {
        guard state == .running, var current = config else { return }
        current.profile = .paused
        config = current
        store.save(current)
        await apply()
    }

    private func acquireSessions(_ plan: SamplingPlan) {
        serviceSession = CLServiceSession(authorization: .whenInUse, fullAccuracyPurposeKey: LocationPermissions.preciseKey)
        backgroundSession = CLBackgroundActivitySession()
        updatesMode = plan.mode
        let configuration: CLLocationUpdate.LiveConfiguration = plan.mode == .fitness ? .fitness : .otherNavigation
        updates = Task { [weak self] in
            do {
                for try await update in CLLocationUpdate.liveUpdates(configuration) {
                    guard let self, !Task.isCancelled else { return }
                    await self.handle(update)
                }
            } catch {
                // The stream ends when the sessions are released. Nothing to report.
            }
        }
    }

    private func teardownSampling() async {
        updates?.cancel()
        updates = nil
        updatesMode = nil
        backgroundSession?.invalidate()
        backgroundSession = nil
        serviceSession?.invalidate()
        serviceSession = nil
    }

    private func end(_ final: LocationSessionStatusState, reason: LocationStopReason) async {
        untilTimer?.cancel()
        untilTimer = nil
        await teardownSampling()
        // One last try for what is queued. Whatever stays waits in the queue.
        _ = await uploader.flush()
        await uploader.stop()
        monitor?.cancel()
        monitor = nil
        await RunActivityController.shared.endAll()
        await transition(to: final, reason: reason)
    }

    private func armUntilTimer() {
        untilTimer?.cancel()
        guard let until = config.flatMap({ LocationWire.milliseconds(ofInstant: $0.until) }) else { return }
        untilTimer = Task { [weak self] in
            let wait = Double(until - Self.nowMs()) / 1000
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return }
            await self?.runEnded()
        }
    }

    private func runEnded() async {
        await end(.stopped, reason: .until)
        store.clear()
        config = nil
    }

    // MARK: Fixes

    private func handle(_ update: CLLocationUpdate) async {
        guard state == .running, let location = update.location else { return }
        let sample = Self.sample(of: location, foreground: AppActivity.shared.isForeground)
        guard sample.accuracy >= 0 else { return }
        onFix?(Self.event(of: sample))
        guard var current = filter else { return }
        let verdict = current.evaluate(sample)
        filter = current
        guard case .keep(let moved) = verdict else { return }
        lastFixAt = sample.at
        try? queue.append(sample)
        if let plan = SamplingPlan.plan(for: config?.profile ?? .off) {
            await uploader.setInterval(moved ? plan.movingUploadInterval : plan.idleUploadInterval)
        }
        if let until = config.flatMap({ LocationWire.milliseconds(ofInstant: $0.until) }), sample.at >= until {
            await runEnded()
        }
    }

    static func sample(of location: CLLocation, foreground: Bool) -> LocationSample {
        LocationSample(
            at: Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded()),
            lat: location.coordinate.latitude, lng: location.coordinate.longitude,
            accuracy: location.horizontalAccuracy,
            speed: location.speed >= 0 ? location.speed : nil,
            heading: location.course >= 0 ? location.course : nil,
            altitude: location.verticalAccuracy >= 0 ? location.altitude : nil,
            altitudeAccuracy: location.verticalAccuracy >= 0 ? location.verticalAccuracy : nil,
            source: foreground ? .foreground : .background
        )
    }

    static func event(of sample: LocationSample) -> Fix {
        Fix(
            at: LocationWire.instant(ms: sample.at), lat: sample.lat, lon: sample.lng, acc: sample.accuracy,
            speed: sample.speed, heading: sample.heading
        )
    }

    // MARK: Network

    private func startMonitoring() {
        guard monitor == nil else { return }
        // A monitor cannot be started twice, so each session makes its own.
        let monitor = NWPathMonitor()
        self.monitor = monitor
        // The link coming back sends what waited, at once (05 §8.1).
        monitor.pathUpdateHandler = { [uploader] path in
            guard path.status == .satisfied else { return }
            Task { await uploader.networkRestored() }
        }
        monitor.start(queue: DispatchQueue(label: "dev.lcas.jetlagapp.location.path"))
    }

    private static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
}
