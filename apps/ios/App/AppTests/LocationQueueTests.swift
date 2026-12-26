import XCTest
@testable import App

final class LocationQueueTests: XCTestCase {
    private func sample(_ at: Int64, lat: Double = 47.0) -> LocationSample {
        LocationSample(at: at, lat: lat, lng: 8.0, accuracy: 5, speed: 1.5, heading: nil, altitude: 400, altitudeAccuracy: 3, source: .background)
    }

    private func temporaryURL() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("queue-\(UUID().uuidString)/queue.sqlite")
    }

    func testPeekReturnsFixesInCaptureOrder() throws {
        let queue = try LocationQueue(url: temporaryURL())
        try queue.append(sample(3_000))
        try queue.append(sample(1_000))
        try queue.append(sample(2_000))
        let rows = try queue.peek(limit: 10)
        XCTAssertEqual(rows.map(\.sample.at), [1_000, 2_000, 3_000])
        XCTAssertEqual(try queue.peek(limit: 2).count, 2)
        XCTAssertEqual(rows[0].sample.speed, 1.5)
        XCTAssertNil(rows[0].sample.heading)
        XCTAssertEqual(rows[0].sample.source, .background)
    }

    func testQueueSurvivesReopening() throws {
        let url = temporaryURL()
        do {
            let queue = try LocationQueue(url: url)
            try queue.append(sample(1_000))
            try queue.append(sample(2_000))
            try queue.setMeta("batchSeq", "7")
        }
        // A new object on the same file, as after a kill and a relaunch.
        let reopened = try LocationQueue(url: url)
        XCTAssertEqual(try reopened.count(), 2)
        XCTAssertEqual(try reopened.peek(limit: 5).map(\.sample.at), [1_000, 2_000])
        XCTAssertEqual(try reopened.meta("batchSeq"), "7")
    }

    func testRemoveDeletesOnlyTheGivenRows() throws {
        let queue = try LocationQueue(url: temporaryURL())
        for at in [1_000, 2_000, 3_000] as [Int64] { try queue.append(sample(at)) }
        let rows = try queue.peek(limit: 3)
        try queue.remove(ids: [rows[0].id, rows[1].id])
        XCTAssertEqual(try queue.peek(limit: 5).map(\.sample.at), [3_000])
    }

    func testPruneDropsFixesOlderThanADay() throws {
        let queue = try LocationQueue(url: temporaryURL())
        let now: Int64 = 10 * 24 * 3600 * 1000
        try queue.append(sample(now - LocationQueue.maxAgeMs - 1))
        try queue.append(sample(now - LocationQueue.maxAgeMs + 1_000))
        try queue.append(sample(now))
        try queue.prune(now: now)
        XCTAssertEqual(try queue.count(), 2)
    }

    func testRemoveAll() throws {
        let queue = try LocationQueue(url: temporaryURL())
        try queue.append(sample(1))
        try queue.removeAll()
        XCTAssertEqual(try queue.count(), 0)
    }

    func testMetaIsReplaced() throws {
        let queue = try LocationQueue(url: temporaryURL())
        XCTAssertNil(try queue.meta("a"))
        try queue.setMeta("a", "1")
        try queue.setMeta("a", "2")
        XCTAssertEqual(try queue.meta("a"), "2")
    }
}
