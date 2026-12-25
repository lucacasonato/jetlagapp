import Foundation

/// Resumable background downloads of offline map packs (05 §4.6.6).
///
/// Every file is fetched in chunks with HTTP Range requests, each chunk as its
/// own task of a background `URLSession`, so the transfer continues while the
/// app is suspended and picks up after a kill. A chunk that arrives is checked
/// against the hash in the pack manifest, written into the file at its offset
/// and recorded in `job.json`; a finished file is checked against its own hash.
/// When every file is in, the pack directory is swapped into place.
///
/// The files of a pack are content-addressed, so a file that another complete
/// pack already holds (same name) is linked in instead of downloaded: that is
/// how a new map version of the same area costs only what changed.
final class PackDownloader: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    static let shared = PackDownloader()
    static let sessionIdentifier = "dev.lcas.jetlagapp.pack-download"
    /// Chunks in flight per pack.
    static let window = 3
    static let maxAttempts = 4
    /// Room to leave on the device beyond what the pack needs.
    static let spaceMargin = 64 << 20

    private let store = PackStore.shared
    private let policy = NativeUrlPolicy.main
    private let queue = DispatchQueue(label: "dev.lcas.jetlagapp.packs")
    private var session: URLSession!
    // All of the following is touched on `queue` only.
    private var jobs: [String: PackJob] = [:]
    /// Keys (`id|name|chunk`) of the transfers we started or found running.
    private var live: Set<String> = []
    private var inFlight: [String: Int] = [:]
    /// False until the session has told us which transfers survived a relaunch.
    private var seeded = false
    private var backgroundCompletion: (@Sendable () -> Void)?

    override init() {
        super.init()
        store.prepareRoot()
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
                for id in self.store.stagingIds() {
                    guard var job = self.load(id) else { continue }
                    self.schedule(&job)
                    self.persist(job)
                }
            }
        }
    }

    /// Called at launch so transfers that finished while the app was gone are delivered.
    func start() {}

    func setBackgroundCompletion(_ handler: @escaping @Sendable () -> Void) {
        queue.async { self.backgroundCompletion = handler }
    }

    // MARK: API

    func download(manifest: PackManifest) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            queue.async {
                do {
                    try self.apply(manifest)
                    continuation.resume()
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    func status(id: String) -> PackStatus {
        queue.sync {
            if let done = store.completion(id) {
                return PackStatus(mapVersionId: id, state: .complete, bytesDownloaded: done.totalBytes, totalBytes: done.totalBytes)
            }
            guard let job = load(id) else {
                return PackStatus(mapVersionId: id, state: .absent, bytesDownloaded: 0, totalBytes: 0)
            }
            let flying = inFlight.filter { $0.key.hasPrefix("\(id)|") }.values.reduce(0, +)
            let done = job.files.reduce(0) { $0 + $1.completedBytes }
            let state: PackStatusState = switch job.state {
            case "failed": .failed
            case "verifying": .verifying
            case "downloading": .downloading
            default: .queued
            }
            return PackStatus(
                mapVersionId: id, state: state, bytesDownloaded: min(job.totalBytes, done + flying),
                totalBytes: job.totalBytes, problemCode: job.problemCode
            )
        }
    }

    func remove(id: String) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            session.getAllTasks { tasks in
                self.queue.async {
                    for task in tasks where task.taskDescription?.hasPrefix("\(id)|") == true { task.cancel() }
                    self.live = self.live.filter { !$0.hasPrefix("\(id)|") }
                    self.inFlight = self.inFlight.filter { !$0.key.hasPrefix("\(id)|") }
                    self.jobs[id] = nil
                    for url in [self.store.directory(id), self.store.stagingDirectory(id), self.store.retiredDirectory(id)] {
                        try? FileManager.default.removeItem(at: url)
                    }
                    continuation.resume()
                }
            }
        }
    }

    // MARK: Planning

    private func apply(_ manifest: PackManifest) throws {
        let id = manifest.mapVersionId
        guard PackStore.isSafeName(id) else { throw MediaError.notFound("bad map version id") }
        // The URLs come from the web layer: only our own origins (05 §13 N1).
        try policy.validate(manifest)

        var files: [PackJob.File] = []
        var seen = Set<String>()
        for entry in manifest.files {
            guard let name = entry.path.split(separator: "/").last.map(String.init), PackStore.isSafeName(name),
                  URL(string: entry.url) != nil
            else { throw MediaError.failed("bad pack file") }
            guard seen.insert(name).inserted else { continue }
            let chunkBytes: Int
            let hashes: [String]
            if let chunk = entry.chunk {
                guard chunk.bytes > 0, chunk.sha256.count == (entry.bytes + chunk.bytes - 1) / chunk.bytes
                else { throw MediaError.failed("bad chunk hashes") }
                chunkBytes = chunk.bytes
                hashes = chunk.sha256
            } else {
                chunkBytes = max(entry.bytes, 1)
                hashes = [entry.sha256]
            }
            files.append(.init(
                name: name, url: entry.url, sha256: entry.sha256, bytes: entry.bytes,
                chunkBytes: chunkBytes, chunkHashes: hashes, completedChunks: [], done: false
            ))
        }
        guard !files.isEmpty else { throw MediaError.failed("empty pack") }

        // Nothing to do when the pack is complete and has all of these files.
        if let done = store.completion(id), files.allSatisfy({ file in done.files.contains { $0.name == file.name && $0.bytes == file.bytes } }) {
            jobs[id] = nil
            return
        }

        var job: PackJob
        if var existing = load(id) {
            // The same download with fresh URLs: keep what is in.
            let previous = Dictionary(uniqueKeysWithValues: existing.files.map { ($0.name, $0) })
            existing.files = files.map { file in
                guard var kept = previous[file.name], kept.sha256 == file.sha256, kept.bytes == file.bytes else { return file }
                kept.url = file.url
                return kept
            }
            existing.expiresAt = manifest.expiresAt
            existing.state = "queued"
            existing.problemCode = nil
            existing.attempts = [:]
            job = existing
        } else {
            job = PackJob(
                mapVersionId: id, expiresAt: manifest.expiresAt, files: files,
                state: "queued", problemCode: nil, attempts: [:]
            )
        }
        try FileManager.default.createDirectory(
            at: store.stagingDirectory(id).appendingPathComponent("chunks", isDirectory: true),
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        store.prepareRoot()
        linkReusableFiles(&job)

        // What is still to fetch has to fit, with some room to spare.
        let needed = job.files.filter { !$0.done }.reduce(0) { $0 + $1.bytes - $1.completedBytes }
        if needed + Self.spaceMargin > store.freeBytes() {
            fail(&job, "pack.no_space")
        } else {
            schedule(&job)
        }
        persist(job)
    }

    /// Files another pack (or this one, when it grows) already holds are linked in.
    private func linkReusableFiles(_ job: inout PackJob) {
        let staging = store.stagingDirectory(job.mapVersionId)
        for index in job.files.indices where !job.files[index].done {
            let file = job.files[index]
            let target = staging.appendingPathComponent(file.name)
            if PackStore.size(of: target) == file.bytes {
                job.files[index].done = true
            } else if let source = store.reusableFile(named: file.name, bytes: file.bytes) {
                try? FileManager.default.removeItem(at: target)
                if (try? FileManager.default.linkItem(at: source, to: target)) != nil
                    || (try? FileManager.default.copyItem(at: source, to: target)) != nil {
                    job.files[index].done = true
                }
            }
        }
    }

    private func key(_ job: PackJob, _ file: PackJob.File, _ chunk: Int) -> String {
        "\(job.mapVersionId)|\(file.name)|\(chunk)"
    }

    /// Starts whatever is missing and not already running; completes the pack when nothing is.
    private func schedule(_ job: inout PackJob) {
        guard job.state != "failed", seeded else { return }
        var active = live.filter { $0.hasPrefix("\(job.mapVersionId)|") }.count
        var pending = false
        for index in job.files.indices where !job.files[index].done {
            let file = job.files[index]
            if Set(file.completedChunks).count == file.chunkCount {
                if !finishFile(&job, index: index) { return }
                continue
            }
            pending = true
            // A job stored before the allow-list existed is checked again.
            guard policy.allows(file.url) else { return fail(&job, "url.not_allowed") }
            for chunk in 0..<file.chunkCount where active < Self.window {
                let taskKey = key(job, file, chunk)
                guard !file.completedChunks.contains(chunk), !live.contains(taskKey) else { continue }
                if start(file, chunk: chunk, key: taskKey) { active += 1 }
            }
        }
        if !pending && job.files.allSatisfy(\.done) {
            complete(&job)
        } else {
            job.state = active > 0 ? "downloading" : "queued"
        }
    }

    private func start(_ file: PackJob.File, chunk: Int, key: String) -> Bool {
        guard let url = URL(string: file.url) else { return false }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if file.chunkCount > 1 || file.chunkBytes < file.bytes {
            let range = file.range(of: chunk)
            request.setValue("bytes=\(range.offset)-\(range.offset + range.length - 1)", forHTTPHeaderField: "Range")
        }
        let task = session.downloadTask(with: request)
        task.taskDescription = key
        live.insert(key)
        task.resume()
        return true
    }

    private func chunkURL(_ id: String, _ name: String, _ chunk: Int) -> URL {
        store.stagingDirectory(id).appendingPathComponent("chunks/\(name).\(chunk)")
    }

    /// Checks a file whose chunks are all in against its own hash and puts it in place.
    private func finishFile(_ job: inout PackJob, index: Int) -> Bool {
        let file = job.files[index]
        let staging = store.stagingDirectory(job.mapVersionId)
        let part = staging.appendingPathComponent("\(file.name).part")
        job.state = "verifying"
        // A single chunk is the whole file and was checked as one.
        let sound = file.chunkCount == 1 || (try? sha256Hex(ofFile: part)) == file.sha256
        guard sound else {
            try? FileManager.default.removeItem(at: part)
            job.files[index].completedChunks = []
            fail(&job, "pack.corrupt")
            return false
        }
        let target = staging.appendingPathComponent(file.name)
        try? FileManager.default.removeItem(at: target)
        do {
            try FileManager.default.moveItem(at: part, to: target)
        } catch {
            fail(&job, "pack.write")
            return false
        }
        job.files[index].done = true
        job.files[index].completedChunks = []
        return true
    }

    /// Swaps the finished directory into place.
    private func complete(_ job: inout PackJob) {
        let id = job.mapVersionId
        let staging = store.stagingDirectory(id)
        let manifest = PackStore.Completion(files: job.files.map { .init(name: $0.name, bytes: $0.bytes) })
        do {
            try JSONEncoder().encode(manifest).write(to: staging.appendingPathComponent("complete.json"), options: .atomic)
            try? FileManager.default.removeItem(at: staging.appendingPathComponent("job.json"))
            try? FileManager.default.removeItem(at: staging.appendingPathComponent("chunks"))
            let final = store.directory(id)
            let retired = store.retiredDirectory(id)
            try? FileManager.default.removeItem(at: retired)
            if FileManager.default.fileExists(atPath: final.path) { try FileManager.default.moveItem(at: final, to: retired) }
            try FileManager.default.moveItem(at: staging, to: final)
            try? FileManager.default.removeItem(at: retired)
            jobs[id] = nil
            job.state = "complete"
        } catch {
            fail(&job, "pack.write")
        }
    }

    private func fail(_ job: inout PackJob, _ code: String) {
        job.state = "failed"
        job.problemCode = code
    }

    // MARK: Delegate

    /// Redirects are followed only inside the allowed origins. A background
    /// session may follow them without asking; the checks on the final URL of
    /// the response, below, cover that.
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(policy.allowsRedirect(to: request.url) ? request : nil)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let key = downloadTask.taskDescription else { return }
        inFlight[key] = Int(totalBytesWritten)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let key = downloadTask.taskDescription else { return }
        let fields = key.split(separator: "|").map(String.init)
        guard fields.count == 3, let chunk = Int(fields[2]), PackStore.isSafeName(fields[0]), PackStore.isSafeName(fields[1]),
              downloadTask.response?.url.map(policy.allows) == true,
              let status = (downloadTask.response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status)
        else { return }
        let target = chunkURL(fields[0], fields[1], chunk)
        try? FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: target)
        // The system deletes the file when this returns.
        try? FileManager.default.moveItem(at: location, to: target)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let key = task.taskDescription else { return }
        live.remove(key)
        inFlight[key] = nil
        let fields = key.split(separator: "|").map(String.init)
        guard fields.count == 3, let chunk = Int(fields[2]), var job = load(fields[0]),
              let index = job.files.firstIndex(where: { $0.name == fields[1] })
        else { return }
        if let error = error as NSError?, error.code == NSURLErrorCancelled { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode
        let file = job.files[index]
        let chunkFile = chunkURL(job.mapVersionId, file.name, chunk)

        if let status, (300..<400).contains(status) || task.response?.url.map(policy.allows) == false {
            // A redirect that was refused, or an answer from outside the allowed origins.
            fail(&job, "url.redirect")
        } else if error == nil, let status, (200..<300).contains(status), chunk < file.chunkCount {
            let range = file.range(of: chunk)
            if let data = try? Data(contentsOf: chunkFile, options: .mappedIfSafe), data.count == range.length,
               sha256Hex(data) == file.chunkHashes[chunk] {
                if write(data, at: range.offset, of: job, file: file) {
                    if !job.files[index].completedChunks.contains(chunk) { job.files[index].completedChunks.append(chunk) }
                    job.attempts[key] = nil
                } else {
                    fail(&job, "pack.write")
                }
            } else {
                // A chunk that does not match is fetched again; a server that keeps sending one is a bad pack.
                retryOrFail(&job, key: key, code: "pack.corrupt")
            }
        } else if let status, [401, 403, 410].contains(status) {
            fail(&job, "pack.url_expired")
        } else if let status, [404, 416].contains(status) {
            fail(&job, "http.\(status)")
        } else {
            // Only codes, never URLs: presigned URLs are secrets.
            retryOrFail(&job, key: key, code: status.map { "http.\($0)" } ?? "network")
        }
        try? FileManager.default.removeItem(at: chunkFile)
        finish(job)
    }

    private func retryOrFail(_ job: inout PackJob, key: String, code: String) {
        let used = job.attempts[key] ?? 0
        if used < Self.maxAttempts {
            job.attempts[key] = used + 1
            let id = job.mapVersionId
            let delay = Double(min(30, 1 << used))
            queue.asyncAfter(deadline: .now() + delay) { [self] in
                guard var again = load(id) else { return }
                schedule(&again)
                persist(again)
            }
        } else {
            fail(&job, code)
        }
    }

    private func write(_ data: Data, at offset: Int, of job: PackJob, file: PackJob.File) -> Bool {
        let part = store.stagingDirectory(job.mapVersionId).appendingPathComponent("\(file.name).part")
        if !FileManager.default.fileExists(atPath: part.path) { FileManager.default.createFile(atPath: part.path, contents: nil) }
        do {
            let handle = try FileHandle(forWritingTo: part)
            defer { try? handle.close() }
            try handle.seek(toOffset: UInt64(offset))
            try handle.write(contentsOf: data)
            try handle.synchronize()
            return true
        } catch {
            return false
        }
    }

    private func finish(_ job: PackJob) {
        var job = job
        schedule(&job)
        persist(job)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let handler = backgroundCompletion
        backgroundCompletion = nil
        if let handler { DispatchQueue.main.async { handler() } }
    }

    // MARK: State

    private func load(_ id: String) -> PackJob? {
        if let cached = jobs[id] { return cached }
        guard PackStore.isSafeName(id),
              let data = try? Data(contentsOf: store.stagingDirectory(id).appendingPathComponent("job.json")),
              let job = try? JSONDecoder().decode(PackJob.self, from: data)
        else { return nil }
        jobs[id] = job
        return job
    }

    private func persist(_ job: PackJob) {
        // A finished pack has no job any more.
        guard job.state != "complete" else { return }
        jobs[job.mapVersionId] = job
        let url = store.stagingDirectory(job.mapVersionId).appendingPathComponent("job.json")
        guard let data = try? JSONEncoder().encode(job) else { return }
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
