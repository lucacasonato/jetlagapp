import Foundation

/// What is known about one media upload. Stored in `uploads/<mediaId>.json`
/// after every change, so the state survives a kill and a relaunch.
struct UploadRecord: Codable, Sendable {
    struct Target: Codable, Sendable {
        var url: String
        var headers: [String: String]
    }

    var mediaId: String
    var fileId: String
    var bytes: Int
    /// `queued`, `uploading`, `uploaded` or `failed`.
    var state: String
    var problemCode: String?
    var thumbUploaded: Bool
    var thumb: Target?
    var single: Target?
    var partSize: Int?
    /// Presigned URL per part number that still has to go up.
    var partURLs: [Int: String]
    /// ETag per part number the bucket has.
    var completed: [Int: String]
    /// Retries used per task key, for network and server errors.
    var attempts: [String: Int]

    var partCount: Int {
        guard let partSize, partSize > 0 else { return 0 }
        return (bytes + partSize - 1) / partSize
    }

    func partLength(_ n: Int) -> Int {
        guard let partSize else { return 0 }
        return max(0, min(partSize, bytes - (n - 1) * partSize))
    }

    var isComplete: Bool {
        let thumbDone = thumb == nil || thumbUploaded
        if single != nil { return thumbDone && state == "uploaded" }
        return thumbDone && partCount > 0 && (1...partCount).allSatisfy { completed[$0] != nil }
    }
}

/// Resumable background uploads (05 §3.4 step 5). A background `URLSession`
/// carries the PUTs, so they continue while the app is suspended. The state is
/// persisted; after the app is killed the web layer asks the API for a fresh
/// plan (`ListParts` is the truth about the bucket) and calls `upload` again.
/// Parts that are still running are left alone, finished ones are skipped.
final class MediaUploader: NSObject, URLSessionTaskDelegate, URLSessionDataDelegate, @unchecked Sendable {
    static let shared = MediaUploader()
    static let sessionIdentifier = "dev.lcas.jetlagapp.media-upload"
    /// Parts in flight per upload. Each one needs a temporary copy of its bytes.
    static let window = 3
    static let maxAttempts = 3

    private let library = MediaLibrary.shared
    private let policy = NativeUrlPolicy.main
    private let queue = DispatchQueue(label: "dev.lcas.jetlagapp.upload")
    private var session: URLSession!
    // All of the following is touched on `queue` only.
    private var records: [String: UploadRecord] = [:]
    private var inFlightBytes: [Int: Int] = [:]
    /// Task descriptions of the transfers we started or found running.
    private var live: Set<String> = []
    /// False until the session has told us which transfers survived a relaunch.
    private var seeded = false
    private var lastProgressEvent = Date.distantPast
    private var backgroundCompletion: (@Sendable () -> Void)?

    /// Called on an arbitrary queue when an upload changes.
    var onChange: (@Sendable (UploadStatus) -> Void)?

    override init() {
        super.init()
        try? library.prepareUploadDirectories()
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        configuration.sessionSendsLaunchEvents = true
        configuration.isDiscretionary = false
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        delegateQueue.underlyingQueue = queue
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
        session.getAllTasks { tasks in
            self.queue.async {
                self.live.formUnion(tasks.filter { $0.state == .running || $0.state == .suspended }.compactMap { $0.taskDescription })
                self.seeded = true
            }
        }
    }

    /// Called at launch so tasks that finished while the app was gone are delivered.
    func start() {}

    func setBackgroundCompletion(_ handler: @escaping @Sendable () -> Void) {
        queue.async { self.backgroundCompletion = handler }
    }

    // MARK: API

    func upload(file: MediaFile, plan: MultipartPlan) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            session.getAllTasks { tasks in
                self.queue.async {
                    do {
                        try self.apply(file: file, plan: plan, running: tasks)
                        continuation.resume()
                    } catch {
                        continuation.resume(throwing: error)
                    }
                }
            }
        }
    }

    func status(mediaId: String) -> UploadStatus {
        queue.sync {
            guard let record = load(mediaId) else {
                return UploadStatus(mediaId: mediaId, state: .unknown, bytesSent: 0, thumbUploaded: false, completedParts: [])
            }
            return status(of: record)
        }
    }

    func discard(fileId: String) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            session.getAllTasks { tasks in
                self.queue.async {
                    for record in self.allRecords() where record.fileId == fileId {
                        for task in tasks where task.taskDescription?.hasPrefix("\(record.mediaId)|") == true {
                            task.cancel()
                        }
                        self.remove(record)
                    }
                    self.library.remove(fileId: fileId)
                    continuation.resume()
                }
            }
        }
    }

    // MARK: Planning

    private func apply(file: MediaFile, plan: MultipartPlan, running: [URLSessionTask]) throws {
        // Before anything is stored or started: the URLs come from the web layer (05 §13 N1).
        try policy.validate(plan)
        guard MediaLibrary.isSafeId(plan.mediaId) else { throw MediaError.notFound("bad media id") }
        let main = try library.existingMainURL(for: file.id)
        let size = try MediaStripper.byteCount(of: main)
        guard size == file.bytes else { throw MediaError.failed("file changed") }

        var record = load(plan.mediaId) ?? UploadRecord(
            mediaId: plan.mediaId, fileId: file.id, bytes: size, state: "queued", problemCode: nil,
            thumbUploaded: false, thumb: nil, single: nil, partSize: nil, partURLs: [:], completed: [:], attempts: [:]
        )
        guard record.fileId == file.id else { throw MediaError.failed("media id belongs to another file") }

        if let thumb = plan.thumb {
            record.thumb = .init(url: thumb.url, headers: thumb.headers ?? [:])
        } else {
            // The server has the thumbnail already, or none was committed.
            record.thumb = nil
            if file.thumbSha256 != nil { record.thumbUploaded = true }
        }
        switch plan.upload {
        case .single(let single):
            record.single = .init(url: single.url, headers: single.headers ?? [:])
        case .multipart(let multipart):
            record.partSize = multipart.partSize
            record.partURLs = Dictionary(uniqueKeysWithValues: multipart.parts.map { ($0.n, $0.url) })
            // A resume plan lists what the bucket has. That replaces our idea of it.
            if let completed = multipart.completed {
                record.completed = Dictionary(uniqueKeysWithValues: completed.map { ($0.n, $0.etag) })
            }
        }
        if record.state == "failed" || record.state == "queued" {
            record.state = "queued"
            record.problemCode = nil
        }
        record.attempts = [:]
        live.formUnion(running.filter { $0.state == .running || $0.state == .suspended }.compactMap { $0.taskDescription })
        if record.state != "uploaded" { schedule(&record) }
        persist(record)
        notify(record)
    }

    private func key(_ record: UploadRecord, _ part: String) -> String { "\(record.mediaId)|\(part)" }

    /// Starts whatever is missing and not already running.
    private func schedule(_ record: inout UploadRecord) {
        let mainURL = try? library.existingMainURL(for: record.fileId)

        if record.isComplete {
            record.state = "uploaded"
            cleanParts(record)
            return
        }
        record.state = "uploading"

        // The preview first, alone, so seekers see it as early as possible.
        if let thumb = record.thumb, !record.thumbUploaded {
            if !live.contains(key(record, "thumb")), let url = try? library.thumbURL(for: record.fileId) {
                if !start(thumb, file: url, description: key(record, "thumb")) { fail(&record, "url.not_allowed") }
            }
            return
        }
        guard let mainURL else { return fail(&record, "file.missing") }

        if let single = record.single {
            if !live.contains(key(record, "single")) {
                if !start(single, file: mainURL, description: key(record, "single")) { fail(&record, "url.not_allowed") }
            }
            return
        }
        var active = live.filter { $0.hasPrefix(key(record, "part|")) }.count
        guard record.partCount > 0 else { return }
        for n in 1...record.partCount where active < Self.window {
            let description = key(record, "part|\(n)")
            guard record.completed[n] == nil, !live.contains(description) else { continue }
            guard let urlString = record.partURLs[n] else { continue }
            do {
                let part = try writePart(record, number: n, from: mainURL)
                guard start(.init(url: urlString, headers: [:]), file: part, description: description) else {
                    return fail(&record, "url.not_allowed")
                }
                active += 1
            } catch {
                return fail(&record, "file.read")
            }
        }
        // Parts without a URL and not in the bucket mean the plan was short.
        if active == 0 && !record.isComplete { fail(&record, "plan.incomplete") }
    }

    /// False when the URL is not allowed; nothing is started then.
    private func start(_ target: UploadRecord.Target, file: URL, description: String) -> Bool {
        // A record stored before the allow-list existed is checked again.
        guard let url = URL(string: target.url), policy.allows(url) else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        // The signature covers these, so they go out exactly as given.
        for (name, value) in target.headers { request.setValue(value, forHTTPHeaderField: name) }
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = description
        live.insert(description)
        task.resume()
        return true
    }

    private func writePart(_ record: UploadRecord, number: Int, from main: URL) throws -> URL {
        let url = library.partsDirectory.appendingPathComponent("\(record.mediaId)-\(number).part")
        try? FileManager.default.removeItem(at: url)
        FileManager.default.createFile(atPath: url.path, contents: nil)
        let input = try FileHandle(forReadingFrom: main)
        let output = try FileHandle(forWritingTo: url)
        defer { try? input.close(); try? output.close() }
        try input.seek(toOffset: UInt64((number - 1) * (record.partSize ?? 0)))
        var left = record.partLength(number)
        while left > 0 {
            guard let chunk = try input.read(upToCount: min(left, 1 << 20)), !chunk.isEmpty else { break }
            try output.write(contentsOf: chunk)
            left -= chunk.count
        }
        return url
    }

    private func cleanParts(_ record: UploadRecord) {
        let prefix = "\(record.mediaId)-"
        let names = (try? FileManager.default.contentsOfDirectory(atPath: library.partsDirectory.path)) ?? []
        for name in names where name.hasPrefix(prefix) {
            try? FileManager.default.removeItem(at: library.partsDirectory.appendingPathComponent(name))
        }
    }

    private func fail(_ record: inout UploadRecord, _ code: String) {
        record.state = "failed"
        record.problemCode = code
    }

    // MARK: Delegate

    /// Redirects are followed only inside the allowed origins. A background
    /// session may follow them without asking; `didCompleteWithError` checks the
    /// final URL of the response as well.
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(policy.allowsRedirect(to: request.url) ? request : nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        inFlightBytes[task.taskIdentifier] = Int(totalBytesSent)
        let now = Date()
        guard now.timeIntervalSince(lastProgressEvent) > 0.5,
              let mediaId = task.taskDescription?.split(separator: "|").first.map(String.init),
              let record = load(mediaId)
        else { return }
        lastProgressEvent = now
        notify(record)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        inFlightBytes[task.taskIdentifier] = nil
        guard let description = task.taskDescription else { return }
        live.remove(description)
        let fields = description.split(separator: "|").map(String.init)
        guard fields.count >= 2, var record = load(fields[0]) else { return }
        let part = fields[1]
        let status = (task.response as? HTTPURLResponse)?.statusCode

        if let error = error as NSError?, error.code == NSURLErrorCancelled { return }

        // Answered by another origin than the one asked, or by a redirect that was refused.
        if let status, (300..<400).contains(status) || task.response?.url.map(policy.allows) == false {
            fail(&record, "url.redirect")
            return finish(record)
        }

        if error == nil, let status, (200..<300).contains(status) {
            switch part {
            case "thumb": record.thumbUploaded = true
            case "single": record.state = "uploaded"
            default:
                if fields.count == 3, let n = Int(fields[2]) {
                    let etag = (task.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "ETag")
                    guard let etag else { fail(&record, "etag.missing"); return finish(record) }
                    record.completed[n] = etag
                    record.partURLs[n] = nil
                    try? FileManager.default.removeItem(
                        at: library.partsDirectory.appendingPathComponent("\(record.mediaId)-\(n).part")
                    )
                }
            }
            record.attempts[description] = nil
        } else {
            let retryable = status == nil || (status ?? 0) >= 500
            let used = record.attempts[description] ?? 0
            if retryable && used < Self.maxAttempts {
                record.attempts[description] = used + 1
            } else {
                // Only codes, never URLs: presigned URLs are secrets.
                let reason = (error as NSError?).map { "network.\($0.code)" } ?? "network"
                fail(&record, status.map { "http.\($0)" } ?? reason)
                return finish(record)
            }
        }
        finish(record)
    }

    private func finish(_ record: UploadRecord) {
        var record = record
        if record.state != "failed" && seeded { schedule(&record) }
        persist(record)
        notify(record)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let handler = backgroundCompletion
        backgroundCompletion = nil
        if let handler { DispatchQueue.main.async { handler() } }
    }

    // MARK: State

    private func status(of record: UploadRecord) -> UploadStatus {
        let done = record.completed.keys.reduce(0) { $0 + record.partLength($1) }
        let single = record.state == "uploaded" && record.single != nil ? record.bytes : 0
        let flying = inFlightBytes.values.reduce(0, +)
        let parts = record.completed.sorted { $0.key < $1.key }.map { UploadStatusCompletedPartsItem(n: $0.key, etag: $0.value) }
        return UploadStatus(
            mediaId: record.mediaId, state: UploadStatusState(rawValue: record.state) ?? .failed,
            bytesSent: min(record.bytes, done + single + (record.state == "uploaded" ? 0 : flying)),
            thumbUploaded: record.thumbUploaded, completedParts: parts, problemCode: record.problemCode
        )
    }

    private func notify(_ record: UploadRecord) {
        onChange?(status(of: record))
    }

    private func load(_ mediaId: String) -> UploadRecord? {
        if let cached = records[mediaId] { return cached }
        guard let url = try? library.uploadRecordURL(mediaId: mediaId),
              let data = try? Data(contentsOf: url),
              let record = try? JSONDecoder().decode(UploadRecord.self, from: data)
        else { return nil }
        records[mediaId] = record
        return record
    }

    private func persist(_ record: UploadRecord) {
        records[record.mediaId] = record
        guard let url = try? library.uploadRecordURL(mediaId: record.mediaId),
              let data = try? JSONEncoder().encode(record)
        else { return }
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func remove(_ record: UploadRecord) {
        records[record.mediaId] = nil
        if let url = try? library.uploadRecordURL(mediaId: record.mediaId) { try? FileManager.default.removeItem(at: url) }
        cleanParts(record)
    }

    private func allRecords() -> [UploadRecord] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: library.uploadsDirectory.path)) ?? []
        return names.filter { $0.hasSuffix(".json") }.compactMap { load(String($0.dropLast(5))) }
    }
}
