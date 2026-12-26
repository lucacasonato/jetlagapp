import Foundation

/// Where fixes may be sent: `https://<api host>/v1/games/<gameId>/locations`
/// and nothing else. The web layer hands over the URL, and a compromised web
/// layer must not aim the native side at another host.
// TODO(SEC-08): ask `NativeUrlPolicy` too once it is on main; the host check here is the same rule.
struct UploadTarget: Equatable, Sendable {
    let url: URL

    /// `apiHost` is `host` or `host:port` (the `JetlagApiHost` of Info.plist).
    static func make(uploadUrl: String, gameId: String, apiHost: String?) -> UploadTarget? {
        guard let apiHost = apiHost?.lowercased(), !apiHost.isEmpty,
              gameId.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil,
              uploadUrl.utf8.allSatisfy({ $0 > 0x20 && $0 < 0x7F && $0 != 0x5C }),
              let url = URL(string: uploadUrl),
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https",
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              let host = parts.percentEncodedHost?.lowercased(), !host.isEmpty,
              parts.percentEncodedPath == "/v1/games/\(gameId)/locations"
        else { return nil }
        let origin = (parts.port == nil || parts.port == 443) ? host : "\(host):\(parts.port!)"
        let expected = apiHost.hasSuffix(":443") ? String(apiHost.dropLast(4)) : apiHost
        let allowed = origin == expected
        return allowed ? UploadTarget(url: url) : nil
    }
}

/// What the server's answer to a batch means for the queue.
enum UploadVerdict: Equatable, Sendable {
    /// The batch is in. `sharing` false says no position is wanted now (a pause or a rest).
    case accepted(sharing: Bool)
    /// A failure that may pass. Keep the batch and try again after the backoff, or after `retryAfter` when the server named one.
    case retry(retryAfter: TimeInterval?)
    /// 401 or 403: the token is no good. Uploading waits for the web layer to hand over a new one.
    case authRejected
    /// The server judged the batch and will never take it. It is dropped so it does not block the queue.
    case rejected

    static func of(status: Int?, retryAfter: String?, body: Data) -> UploadVerdict {
        guard let status else { return .retry(retryAfter: nil) }
        switch status {
        case 200..<300:
            // An answer that is not an ack still means the batch is in.
            let sharing = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["sharing"] as? Bool
            return .accepted(sharing: sharing ?? true)
        case 401, 403:
            return .authRejected
        case 408, 425, 429, 500...599:
            return .retry(retryAfter: retryAfter.flatMap(Self.seconds(fromRetryAfter:)))
        default:
            return .rejected
        }
    }

    private static func seconds(fromRetryAfter text: String) -> TimeInterval? {
        Double(text.trimmingCharacters(in: .whitespaces)).flatMap { $0 >= 0 ? min($0, 600) : nil }
    }
}

/// Waits between failed attempts: 5 s, doubling, at most 2 minutes, spread by up to 20 %.
enum UploadBackoff {
    static let first: TimeInterval = 5
    static let cap: TimeInterval = 120

    /// `failures` is the number of attempts that have failed in a row (at least 1). `jitter` is in 0...1.
    static func delay(failures: Int, jitter: Double) -> TimeInterval {
        let base = min(cap, first * pow(2, Double(max(1, failures) - 1)))
        return min(cap, base * (0.9 + 0.2 * min(1, max(0, jitter))))
    }
}

/// One HTTP exchange. The real one is `URLSession`; a test brings its own.
protocol UploadTransport: Sendable {
    /// `nil` status means the request never got an answer (no network, a timeout).
    func send(_ request: URLRequest, body: Data) async -> UploadResponse
}

struct UploadResponse: Sendable {
    var status: Int?
    var retryAfter: String?
    var body: Data
}

/// `URLSession` for uploads. Redirects are refused: an answer from another
/// place is not something the token goes to.
final class URLSessionTransport: NSObject, UploadTransport, URLSessionTaskDelegate, @unchecked Sendable {
    private var session: URLSession!

    override init() {
        super.init()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 60
        configuration.httpMaximumConnectionsPerHost = 1
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    func send(_ request: URLRequest, body: Data) async -> UploadResponse {
        do {
            let (data, response) = try await session.upload(for: request, from: body)
            let http = response as? HTTPURLResponse
            return UploadResponse(
                status: http?.statusCode, retryAfter: http?.value(forHTTPHeaderField: "Retry-After"),
                body: data.prefix(16 * 1024)
            )
        } catch {
            return UploadResponse(status: nil, retryAfter: nil, body: Data())
        }
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

/// What one pass over the queue found.
enum FlushResult: Equatable, Sendable {
    /// Nothing waits to be sent.
    case empty
    /// The queue was sent as far as it goes.
    case sent(batches: Int, sharing: Bool)
    /// A batch has to wait: the loop sleeps this long.
    case retry(after: TimeInterval)
    /// There is no token the server takes, or no place to send to.
    case blocked
}

/// Uploads the queue in batches of up to 120 fixes (05 §4.4, §8.1): gzipped
/// JSON to the location route, with the bearer token the web layer handed over.
/// Fixes leave the queue only when the server has accepted them, so a kill
/// between two attempts loses nothing.
actor LocationUploader {
    /// Passes in one flush at most: a long backlog is sent in a few rounds, not all at once.
    static let maxBatchesPerFlush = 20

    private let queue: LocationQueue
    private let transport: UploadTransport
    private let now: @Sendable () -> Date
    private let jitter: @Sendable () -> Double

    private var target: UploadTarget?
    private var token: String?
    private var offsetMs: Int64 = 0
    private var failures = 0
    private var authBlocked = false
    private var batchSeq = 0
    private(set) var lastUploadAt: Int64?
    /// Told after every accepted batch whether the server wants positions.
    private var onSharing: (@Sendable (Bool) -> Void)?
    /// Told once when the server refuses the token (401 or 403).
    private var onRejected: (@Sendable () -> Void)?
    private var batteryProvider: (@Sendable () -> LocationWire.Battery?)?

    private var interval: TimeInterval = 5
    private var loop: Task<Void, Never>?
    private var sleeper: Task<Void, Never>?
    private var wakePending = false

    init(
        queue: LocationQueue, transport: UploadTransport,
        now: @escaping @Sendable () -> Date = { Date() },
        jitter: @escaping @Sendable () -> Double = { Double.random(in: 0...1) }
    ) {
        self.queue = queue
        self.transport = transport
        self.now = now
        self.jitter = jitter
        batchSeq = (try? queue.meta("batchSeq")).flatMap { $0 }.flatMap(Int.init) ?? 0
    }

    func configure(
        target: UploadTarget?, token: String?, offsetMs: Int64,
        battery: (@Sendable () -> LocationWire.Battery?)? = nil,
        onSharing: (@Sendable (Bool) -> Void)? = nil,
        onRejected: (@Sendable () -> Void)? = nil
    ) {
        if token != self.token || target != self.target { authBlocked = false }
        self.target = target
        self.token = token
        self.offsetMs = offsetMs
        if let battery { batteryProvider = battery }
        if let onSharing { self.onSharing = onSharing }
        if let onRejected { self.onRejected = onRejected }
        wake()
    }

    /// How often to send while the loop runs: short while the player moves, long while they stand still.
    func setInterval(_ seconds: TimeInterval) {
        guard seconds != interval else { return }
        interval = seconds
        wake()
    }

    var isBlocked: Bool { authBlocked }

    // MARK: Loop

    func start() {
        guard loop == nil else { return }
        loop = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let result = await self.flush()
                await self.pause(after: result)
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        sleeper?.cancel()
    }

    /// Goes now: the link came back, the token changed or the cadence got shorter.
    func wake() {
        wakePending = true
        sleeper?.cancel()
    }

    /// The network is back: the backoff starts over.
    func networkRestored() {
        failures = 0
        wake()
    }

    private func pause(after result: FlushResult) async {
        let seconds: TimeInterval
        switch result {
        case .retry(let after): seconds = after
        case .blocked: seconds = 3600  // Wakes when the token or the target changes.
        case .empty, .sent: seconds = interval
        }
        if wakePending {
            wakePending = false
            return
        }
        let task = Task<Void, Never> { _ = try? await Task.sleep(for: .seconds(seconds)) }
        sleeper = task
        await task.value
        sleeper = nil
        wakePending = false
    }

    // MARK: Flushing

    /// Sends what is queued, a batch at a time, until it is empty or a batch has to wait.
    func flush() async -> FlushResult {
        guard let target, let token, !authBlocked else { return .blocked }
        try? queue.prune(now: Int64(now().timeIntervalSince1970 * 1000))
        var batches = 0
        var sharing = true
        while batches < Self.maxBatchesPerFlush {
            guard let rows = try? queue.peek(limit: LocationWire.maxFixesPerBatch), !rows.isEmpty else {
                return batches == 0 ? .empty : .sent(batches: batches, sharing: sharing)
            }
            guard let request = makeRequest(target: target, token: token, rows: rows) else {
                // A batch that cannot be built never will be.
                try? queue.remove(ids: rows.map(\.id))
                continue
            }
            let response = await transport.send(request.request, body: request.body)
            switch UploadVerdict.of(status: response.status, retryAfter: response.retryAfter, body: response.body) {
            case .accepted(let answer):
                try? queue.remove(ids: rows.map(\.id))
                failures = 0
                batchSeq += 1
                try? queue.setMeta("batchSeq", String(batchSeq))
                lastUploadAt = Int64(now().timeIntervalSince1970 * 1000)
                sharing = answer
                onSharing?(answer)
                batches += 1
            case .retry(let retryAfter):
                failures += 1
                return .retry(after: retryAfter ?? UploadBackoff.delay(failures: failures, jitter: jitter()))
            case .authRejected:
                authBlocked = true
                onRejected?()
                return .blocked
            case .rejected:
                try? queue.remove(ids: rows.map(\.id))
                failures = 0
            }
        }
        return .sent(batches: batches, sharing: sharing)
    }

    private func makeRequest(target: UploadTarget, token: String, rows: [QueuedSample]) -> (request: URLRequest, body: Data)? {
        let batch = LocationWire.batch(seq: batchSeq, samples: rows.map(\.sample), offsetMs: offsetMs, battery: batteryProvider?())
        guard let json = try? LocationWire.json(batch), let body = LocationWire.gzip(json) else { return nil }
        var request = URLRequest(url: target.url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("gzip", forHTTPHeaderField: "Content-Encoding")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return (request, body)
    }
}
