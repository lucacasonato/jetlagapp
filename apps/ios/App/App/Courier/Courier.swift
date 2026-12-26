import Foundation

/// What the courier remembers about one request. Stored in `<id>.json` after
/// every change, so the outcome survives a kill and is there when the web
/// layer asks on the next resume.
struct CourierRecord: Codable, Sendable {
    var id: String
    var path: String
    var headers: [String: String]
    var notAfter: String
    /// `queued`, `sent`, `delivered` or `failed`.
    var state: String
    var receivedAt: String?
    var problemCode: String?
    var attempts: Int
    var finishedAt: Date?
}

/// The deadline courier (05 §4.6.4). The web layer hands over an already-built
/// request with its `Idempotency-Key`; a background `URLSession` delivers it
/// while the web view is suspended, and the outcome is kept until the web layer
/// reads it. The outbox settles from the result, so the server sees one intent
/// however many times it was sent.
final class Courier: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let shared = Courier()
    static let sessionIdentifier = "dev.lcas.jetlagapp.courier"
    /// Delivery attempts before the courier leaves the request to the web layer.
    static let maxAttempts = 6
    /// Results are kept this long after they arrive.
    static let keepFinished: TimeInterval = 48 * 3600
    /// The problem code for a request that was never judged (see `COURIER_UNDELIVERED`).
    static let undelivered = "courier.undelivered"

    private let directory: URL
    private let queue = DispatchQueue(label: "dev.lcas.jetlagapp.courier")
    private var session: URLSession!
    // All of the following is touched on `queue` only.
    private var records: [String: CourierRecord] = [:]
    private var responses: [Int: Data] = [:]
    private var backgroundCompletion: (@Sendable () -> Void)?
    /// Origin of the API, such as `https://api.example`. Nil without configuration.
    private let origin: URL?
    private let policy: NativeUrlPolicy

    /// Called on an arbitrary queue when a request is delivered or has failed.
    var onDelivered: (@Sendable (_ id: String, _ receivedAt: String) -> Void)?
    var onFailed: (@Sendable (_ id: String, _ problemCode: String) -> Void)?

    init(bundle: Bundle = .main) {
        policy = NativeUrlPolicy(bundle: bundle)
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = base.appendingPathComponent("jetlag-courier", isDirectory: true)
        origin = (bundle.object(forInfoDictionaryKey: "JetlagApiHost") as? String).flatMap { URL(string: "https://\($0)") }
        super.init()
        var url = directory
        try? FileManager.default.createDirectory(
            at: url, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)

        let configuration = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        configuration.sessionSendsLaunchEvents = true
        // A deadline is not a thing to schedule for when the device is idle.
        configuration.isDiscretionary = false
        configuration.timeoutIntervalForResource = 24 * 3600
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        delegateQueue.underlyingQueue = queue
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
        queue.async { self.pruneFinished() }
    }

    /// Called at launch so requests that finished while the app was gone are delivered.
    func start() {}

    func setBackgroundCompletion(_ handler: @escaping @Sendable () -> Void) {
        queue.async { self.backgroundCompletion = handler }
    }

    // MARK: API

    func enqueue(_ request: CourierRequest) throws {
        try queue.sync {
            guard CourierRules.isId(request.id) else { throw MediaError.failed("bad request id") }
            guard request.method == .pOST, CourierRules.isAllowedPath(request.path) else {
                throw MediaError.failed("path not allowed")
            }
            guard let headers = CourierRules.headers(request.headers, id: request.id) else {
                throw MediaError.failed("headers not allowed")
            }
            let body = Data((request.body ?? "").utf8)
            guard body.count <= CourierRules.maxBodyBytes else { throw MediaError.failed("body too large") }
            guard let origin else { throw MediaError.unsupported("no api host configured") }
            guard CourierRules.url(origin: origin.absoluteString, path: request.path, policy: policy) != nil else {
                throw MediaError.failed("path not allowed")
            }
            guard let notAfter = Self.parseInstant(request.notAfter) else { throw MediaError.failed("bad notAfter") }

            if let existing = load(request.id), !(existing.state == "failed" && existing.problemCode == Self.undelivered) {
                // The web layer asked twice: the first one stands.
                return
            }
            let pending = allRecords().filter { $0.state == "queued" || $0.state == "sent" }.count
            guard pending < CourierRules.maxPending else { throw MediaError.busy("courier is full") }

            var record = CourierRecord(
                id: request.id, path: request.path, headers: headers, notAfter: request.notAfter,
                state: "queued", receivedAt: nil, problemCode: nil, attempts: 0, finishedAt: nil
            )
            if Date() > notAfter {
                // Too late to start: the web layer sends it.
                record.state = "failed"
                record.problemCode = Self.undelivered
                record.finishedAt = Date()
                persist(record)
                return
            }
            try body.write(to: bodyURL(record.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            persist(record)
            send(record, origin: origin)
        }
    }

    func statuses(ids: [String]) -> [CourierStatus] {
        queue.sync {
            ids.compactMap { id in
                guard CourierRules.isId(id), var record = load(id) else { return nil }
                if (record.state == "queued" || record.state == "sent"), let limit = Self.parseInstant(record.notAfter), Date() > limit {
                    // Nobody wakes the courier at `notAfter`: it notices here.
                    cancelTasks(of: id)
                    giveUp(&record)
                }
                switch record.state {
                case "delivered": return .delivered(.init(id: id, receivedAt: record.receivedAt ?? ""))
                case "failed": return .failed(.init(id: id, problemCode: record.problemCode ?? Self.undelivered))
                case "sent": return .sent(.init(id: id))
                default: return .queued(.init(id: id))
                }
            }
        }
    }

    // MARK: Sending

    private func send(_ record: CourierRecord, origin: URL) {
        // A record stored before this route list existed is checked again.
        guard let url = CourierRules.url(origin: origin.absoluteString, path: record.path, policy: policy) else {
            var stale = record
            return giveUp(&stale)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        for (name, value) in record.headers { request.setValue(value, forHTTPHeaderField: name) }
        let task = session.uploadTask(with: request, fromFile: bodyURL(record.id))
        task.taskDescription = record.id
        task.resume()
    }

    private func cancelTasks(of id: String) {
        session.getAllTasks { tasks in
            for task in tasks where task.taskDescription == id { task.cancel() }
        }
    }

    // MARK: Delegate

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard let id = task.taskDescription, var record = load(id), record.state == "queued" else { return }
        record.state = "sent"
        persist(record)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard responses[dataTask.taskIdentifier, default: Data()].count < 16 * 1024 else { return }
        responses[dataTask.taskIdentifier, default: Data()].append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let body = responses.removeValue(forKey: task.taskIdentifier)
        guard let id = task.taskDescription, var record = load(id), record.state == "queued" || record.state == "sent" else { return }
        let http = task.response as? HTTPURLResponse
        let problem = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }

        if let error = error as NSError?, error.code == NSURLErrorCancelled {
            // Cancelled by `statuses` after `notAfter`, which has settled the record.
            return
        }
        if error == nil, let http, (200..<300).contains(http.statusCode) {
            if problem?["accepted"] as? Bool == false {
                return fail(&record, (problem?["code"] as? String) ?? "request.rejected")
            }
            let receivedAt = (problem?["receivedAt"] as? String).flatMap(Self.normalized)
                ?? http.value(forHTTPHeaderField: "Date").flatMap(Self.instant(fromHTTPDate:))
                ?? Self.format(Date())
            record.state = "delivered"
            record.receivedAt = receivedAt
            record.finishedAt = Date()
            persist(record)
            try? FileManager.default.removeItem(at: bodyURL(id))
            onDelivered?(id, receivedAt)
            return
        }
        if let http, http.statusCode == 401 {
            // The token ran out: the web layer can refresh it, the courier can't.
            return giveUp(&record)
        }
        let transient = http.map { [408, 429, 502, 503, 504].contains($0.statusCode) || $0.statusCode >= 500 || (problem?["code"] as? String) == "idempotency.in_progress" } ?? true
        if transient {
            record.attempts += 1
            if record.attempts >= Self.maxAttempts || Self.parseInstant(record.notAfter).map({ Date() > $0 }) == true {
                return giveUp(&record)
            }
            record.state = "queued"
            persist(record)
            let delay = Double(min(60, 1 << record.attempts))
            queue.asyncAfter(deadline: .now() + delay) { [self] in
                guard let origin, let current = load(id), current.state == "queued" else { return }
                send(current, origin: origin)
            }
            return
        }
        // The server judged it and said no.
        let code = (problem?["code"] as? String) ?? "http.\(http?.statusCode ?? 0)"
        fail(&record, code)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let handler = backgroundCompletion
        backgroundCompletion = nil
        if let handler { DispatchQueue.main.async { handler() } }
    }

    // MARK: State

    private func fail(_ record: inout CourierRecord, _ code: String) {
        record.state = "failed"
        record.problemCode = code
        record.finishedAt = Date()
        persist(record)
        try? FileManager.default.removeItem(at: bodyURL(record.id))
        onFailed?(record.id, code)
    }

    /// The courier stops: the web layer sends the intent itself.
    private func giveUp(_ record: inout CourierRecord) {
        fail(&record, Self.undelivered)
    }

    private func bodyURL(_ id: String) -> URL { directory.appendingPathComponent("\(id).body") }
    private func recordURL(_ id: String) -> URL { directory.appendingPathComponent("\(id).json") }

    private func load(_ id: String) -> CourierRecord? {
        if let cached = records[id] { return cached }
        guard CourierRules.isId(id), let data = try? Data(contentsOf: recordURL(id)),
              let record = try? JSONDecoder().decode(CourierRecord.self, from: data)
        else { return nil }
        records[id] = record
        return record
    }

    private func persist(_ record: CourierRecord) {
        records[record.id] = record
        guard let data = try? JSONEncoder().encode(record) else { return }
        try? data.write(to: recordURL(record.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func allRecords() -> [CourierRecord] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        return names.filter { $0.hasSuffix(".json") }.compactMap { load(String($0.dropLast(5))) }
    }

    private func pruneFinished() {
        for record in allRecords() {
            guard let finished = record.finishedAt, Date().timeIntervalSince(finished) > Self.keepFinished else { continue }
            records[record.id] = nil
            try? FileManager.default.removeItem(at: recordURL(record.id))
            try? FileManager.default.removeItem(at: bodyURL(record.id))
        }
    }

    // MARK: Time

    private static func parseInstant(_ text: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: text)
    }

    /// The wire form of an instant: UTC, three fractional digits (05 §2.6.2).
    private static func normalized(_ text: String) -> String? {
        if let date = parseInstant(text) { return format(date) }
        return ISO8601DateFormatter().date(from: text).map(format)
    }

    private static func format(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    private static func instant(fromHTTPDate text: String) -> String? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter.date(from: text).map(format)
    }
}
