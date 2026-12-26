import XCTest
@testable import App

/// A transport that answers from a script and remembers what it was sent.
actor ScriptedTransport: UploadTransport {
    struct Sent { var request: URLRequest; var body: Data }
    private var answers: [UploadResponse]
    private(set) var sent: [Sent] = []

    init(_ answers: [UploadResponse]) { self.answers = answers }

    func send(_ request: URLRequest, body: Data) async -> UploadResponse {
        sent.append(Sent(request: request, body: body))
        return answers.isEmpty ? UploadResponse(status: 200, retryAfter: nil, body: Data(#"{"accepted":1,"dropped":0,"sharing":true}"#.utf8)) : answers.removeFirst()
    }

    func queueAnswers(_ more: [UploadResponse]) { answers += more }
}

/// Collects the sharing flags the uploader reports.
final class Flags: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [Bool] = []
    func add(_ value: Bool) { lock.withLock { values.append(value) } }
    var all: [Bool] { lock.withLock { values } }
}

final class LocationUploaderTests: XCTestCase {
    private let target = UploadTarget.make(uploadUrl: "https://localhost:8443/v1/games/g1/locations", gameId: "g1", apiHost: "localhost:8443")!
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func fill(_ queue: LocationQueue, _ count: Int, from start: Int64 = 999_000_000) throws {
        for index in 0..<count {
            try queue.append(LocationSample(
                at: start + Int64(index) * 5_000, lat: 47, lng: 8, accuracy: 5, speed: nil, heading: nil,
                altitude: nil, altitudeAccuracy: nil, source: .background
            ))
        }
    }

    private func uploader(_ queue: LocationQueue, _ transport: UploadTransport) -> LocationUploader {
        LocationUploader(queue: queue, transport: transport, now: { [now] in now }, jitter: { 0.5 })
    }

    private func status(_ code: Int?, _ body: String = "", retryAfter: String? = nil) -> UploadResponse {
        UploadResponse(status: code, retryAfter: retryAfter, body: Data(body.utf8))
    }

    private func json(_ sent: ScriptedTransport.Sent) throws -> [String: Any] {
        let deflated = Data(sent.body.dropFirst(10).dropLast(8))
        let data = try (deflated as NSData).decompressed(using: .zlib) as Data
        return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }

    func testSendsBatchesOfAtMost120FixesInOrderAndEmptiesTheQueue() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 130)
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "tok", offsetMs: 0)
        let result = await uploader.flush()
        XCTAssertEqual(result, .sent(batches: 2, sharing: true))
        let sent = await transport.sent
        XCTAssertEqual(sent.count, 2)
        let first = try json(sent[0])
        let second = try json(sent[1])
        let firstFixes = first["fixes"] as! [[String: Any]]
        let secondFixes = second["fixes"] as! [[String: Any]]
        XCTAssertEqual(firstFixes.count, 120)
        XCTAssertEqual(secondFixes.count, 10)
        let times = (firstFixes + secondFixes).map { $0["at"] as! String }
        XCTAssertEqual(times, times.sorted())
        XCTAssertEqual(first["batchSeq"] as? Int, 0)
        XCTAssertEqual(second["batchSeq"] as? Int, 1)
        XCTAssertEqual(try queue.count(), 0)
        let uploaded = await uploader.lastUploadAt
        XCTAssertEqual(uploaded, 1_000_000_000)
    }

    func testRequestCarriesTheTokenAndIsGzippedJson() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 1)
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "secret-token", offsetMs: 0)
        _ = await uploader.flush()
        let request = await transport.sent[0].request
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url, target.url)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer secret-token")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Encoding"), "gzip")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
    }

    func testClockOffsetIsAppliedToEachFix() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 1)
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "t", offsetMs: -1_000)
        _ = await uploader.flush()
        let sent = await transport.sent
        XCTAssertEqual(sent.count, 1)
        let fixes = try json(try XCTUnwrap(sent.first))["fixes"] as! [[String: Any]]
        XCTAssertEqual(fixes[0]["at"] as? String, "1970-01-12T13:29:59.000Z")
    }

    func testFailureKeepsTheFixesAndBacksOff() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 3)
        let transport = ScriptedTransport([status(503), status(nil), status(503, retryAfter: "30")])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "t", offsetMs: 0)
        let first = await uploader.flush()
        let second = await uploader.flush()
        let third = await uploader.flush()
        XCTAssertEqual(first, .retry(after: 5))
        XCTAssertEqual(second, .retry(after: 10))
        XCTAssertEqual(third, .retry(after: 30))
        XCTAssertEqual(try queue.count(), 3)
        // The network is back: the backoff starts over and the same fixes go out.
        await uploader.networkRestored()
        let fourth = await uploader.flush()
        XCTAssertEqual(fourth, .sent(batches: 1, sharing: true))
        XCTAssertEqual(try queue.count(), 0)
        let sent = await transport.sent
        let first0 = try json(sent[0])["fixes"] as! [[String: Any]]
        let last0 = try json(sent[3])["fixes"] as! [[String: Any]]
        XCTAssertEqual(first0.map { $0["at"] as! String }, last0.map { $0["at"] as! String })
    }

    func testRejectedTokenStopsUploadingUntilANewOneArrives() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 2)
        let transport = ScriptedTransport([status(401)])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "old", offsetMs: 0)
        let first = await uploader.flush()
        XCTAssertEqual(first, .blocked)
        let blocked = await uploader.isBlocked
        XCTAssertTrue(blocked)
        let again = await uploader.flush()
        XCTAssertEqual(again, .blocked)
        let calls = await transport.sent.count
        XCTAssertEqual(calls, 1)
        XCTAssertEqual(try queue.count(), 2)
        await uploader.configure(target: target, token: "new", offsetMs: 0)
        let resumed = await uploader.flush()
        XCTAssertEqual(resumed, .sent(batches: 1, sharing: true))
        let sent = await transport.sent
        XCTAssertEqual(sent.last?.request.value(forHTTPHeaderField: "Authorization"), "Bearer new")
    }

    func testRejectedTokenIsReportedOnce() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 2)
        let transport = ScriptedTransport([status(403)])
        let uploader = uploader(queue, transport)
        let flags = Flags()
        await uploader.configure(target: target, token: "old", offsetMs: 0, onRejected: { flags.add(true) })
        _ = await uploader.flush()
        _ = await uploader.flush()
        XCTAssertEqual(flags.all, [true])
    }

    func testBatchTheServerWillNeverTakeIsDropped() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 2)
        let transport = ScriptedTransport([status(400)])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "t", offsetMs: 0)
        let result = await uploader.flush()
        // The first batch is dropped. Nothing is left, so the pass ends with nothing sent.
        XCTAssertEqual(result, .empty)
        XCTAssertEqual(try queue.count(), 0)
    }

    func testServerSayingNoPositionsIsReported() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 1)
        let transport = ScriptedTransport([status(200, #"{"accepted":0,"dropped":1,"sharing":false}"#)])
        let uploader = uploader(queue, transport)
        let flags = Flags()
        await uploader.configure(target: target, token: "t", offsetMs: 0, onSharing: { flags.add($0) })
        let result = await uploader.flush()
        XCTAssertEqual(result, .sent(batches: 1, sharing: false))
        XCTAssertEqual(flags.all, [false])
    }

    func testNothingIsSentWithoutATarget() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        try fill(queue, 1)
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: nil, token: "t", offsetMs: 0)
        let result = await uploader.flush()
        XCTAssertEqual(result, .blocked)
        let calls = await transport.sent.count
        XCTAssertEqual(calls, 0)
    }

    func testEmptyQueueSendsNothing() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "t", offsetMs: 0)
        let result = await uploader.flush()
        XCTAssertEqual(result, .empty)
    }

    func testFixesOlderThanADayAreNotSent() async throws {
        let queue = try LocationQueue(url: URL(fileURLWithPath: ":memory:"))
        // `now` is 1_000_000 s. One fix is 25 hours old, one is current.
        try fill(queue, 1, from: 1_000_000_000 - 25 * 3600 * 1000)
        try fill(queue, 1, from: 1_000_000_000)
        let transport = ScriptedTransport([])
        let uploader = uploader(queue, transport)
        await uploader.configure(target: target, token: "t", offsetMs: 0)
        _ = await uploader.flush()
        let fixes = try json(await transport.sent[0])["fixes"] as! [[String: Any]]
        XCTAssertEqual(fixes.count, 1)
    }
}
