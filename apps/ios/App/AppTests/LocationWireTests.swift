import Compression
import XCTest
@testable import App

final class LocationWireTests: XCTestCase {
    private func sample(_ at: Int64, source: LocationSample.Source = .background) -> LocationSample {
        LocationSample(at: at, lat: 47.3769, lng: 8.5417, accuracy: 6.5, speed: 1.2, heading: 90, altitude: 410, altitudeAccuracy: 4, source: source)
    }

    func testInstantHasThreeFractionalDigitsAndZ() {
        XCTAssertEqual(LocationWire.instant(ms: 1_766_427_060_123), "2025-12-22T18:11:00.123Z")
        XCTAssertEqual(LocationWire.milliseconds(ofInstant: "2025-12-22T18:11:00.123Z"), 1_766_427_060_123)
        XCTAssertEqual(LocationWire.milliseconds(ofInstant: "2025-12-22T18:11:00Z"), 1_766_427_060_000)
        XCTAssertNil(LocationWire.milliseconds(ofInstant: "nope"))
    }

    func testSignedDurations() {
        XCTAssertEqual(LocationWire.milliseconds(ofSignedDuration: "PT1.5S"), 1_500)
        XCTAssertEqual(LocationWire.milliseconds(ofSignedDuration: "-PT2S"), -2_000)
        XCTAssertEqual(LocationWire.milliseconds(ofSignedDuration: "PT1H2M3S"), 3_723_000)
        XCTAssertEqual(LocationWire.milliseconds(ofSignedDuration: "-PT1M"), -60_000)
        XCTAssertNil(LocationWire.milliseconds(ofSignedDuration: "PT"))
        XCTAssertNil(LocationWire.milliseconds(ofSignedDuration: "1S"))
        XCTAssertNil(LocationWire.milliseconds(ofSignedDuration: "PT1D"))
    }

    func testBatchAppliesTheClockOffsetAndKeepsTheOrder() throws {
        let batch = LocationWire.batch(
            seq: 4, samples: [sample(1_000), sample(2_000, source: .foreground)], offsetMs: -500,
            battery: .init(level: 0.5, charging: false)
        )
        XCTAssertEqual(batch.fixes.map(\.at), ["1970-01-01T00:00:00.500Z", "1970-01-01T00:00:01.500Z"])
        XCTAssertEqual(batch.fixes.map(\.src), ["bg", "fg"])
        let json = try JSONSerialization.jsonObject(with: LocationWire.json(batch)) as! [String: Any]
        XCTAssertEqual(json["batchSeq"] as? Int, 4)
        XCTAssertNotNil(json["battery"])
        let fix = (json["fixes"] as! [[String: Any]])[0]
        // The server's names, not the bridge's.
        XCTAssertEqual(fix["lng"] as? Double, 8.5417)
        XCTAssertNil(fix["lon"])
        XCTAssertEqual(fix["acc"] as? Double, 6.5)
        XCTAssertEqual(fix["spd"] as? Double, 1.2)
        XCTAssertEqual(fix["hdg"] as? Double, 90)
    }

    func testBatchLeavesOutWhatIsMissing() throws {
        var bare = sample(1_000)
        bare.speed = nil
        bare.heading = nil
        bare.altitude = nil
        bare.altitudeAccuracy = nil
        let json = try JSONSerialization.jsonObject(
            with: LocationWire.json(LocationWire.batch(seq: 0, samples: [bare], offsetMs: 0, battery: nil))
        ) as! [String: Any]
        XCTAssertNil(json["battery"])
        let fix = (json["fixes"] as! [[String: Any]])[0]
        XCTAssertNil(fix["spd"])
        XCTAssertNil(fix["hdg"])
        XCTAssertNil(fix["alt"])
    }

    func testCrc32() {
        XCTAssertEqual(LocationWire.crc32(Data("123456789".utf8)), 0xCBF4_3926)
        XCTAssertEqual(LocationWire.crc32(Data()), 0)
    }

    func testGzipRoundTrips() throws {
        let original = Data(String(repeating: "{\"lat\":47.3769,\"lng\":8.5417}", count: 200).utf8)
        let zipped = try XCTUnwrap(LocationWire.gzip(original))
        XCTAssertLessThan(zipped.count, original.count)
        // gzip header, magic and deflate method.
        XCTAssertEqual(Array(zipped.prefix(3)), [0x1f, 0x8b, 8])
        let trailer = zipped.suffix(8)
        let crc = trailer.prefix(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
        let size = trailer.suffix(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
        XCTAssertEqual(UInt32(littleEndian: crc), LocationWire.crc32(original))
        XCTAssertEqual(UInt32(littleEndian: size), UInt32(original.count))
        let deflated = zipped.dropFirst(10).dropLast(8)
        let inflated = try (Data(deflated) as NSData).decompressed(using: .zlib) as Data
        XCTAssertEqual(inflated, original)
    }

    func testAFullBatchStaysWellUnderTheServerLimit() throws {
        let samples = (0..<LocationWire.maxFixesPerBatch).map { sample(Int64($0) * 5_000) }
        let json = try LocationWire.json(LocationWire.batch(seq: 0, samples: samples, offsetMs: 0, battery: nil))
        XCTAssertLessThan(json.count, 1_048_576)
        XCTAssertLessThan(try XCTUnwrap(LocationWire.gzip(json)).count, json.count)
    }
}

final class UploadPolicyTests: XCTestCase {
    private let host = "localhost:8443"

    func testTargetAcceptsOnlyTheApiHostAndThePath() {
        let ok = "https://localhost:8443/v1/games/g_1/locations"
        XCTAssertEqual(UploadTarget.make(uploadUrl: ok, gameId: "g_1", apiHost: host)?.url.absoluteString, ok)
        XCTAssertNotNil(UploadTarget.make(uploadUrl: "https://api.jetlag.example/v1/games/g1/locations", gameId: "g1", apiHost: "api.jetlag.example"))
        XCTAssertNotNil(UploadTarget.make(uploadUrl: "https://api.jetlag.example:443/v1/games/g1/locations", gameId: "g1", apiHost: "api.jetlag.example"))
    }

    func testTargetRefusesEverythingElse() {
        let bad = [
            "http://localhost:8443/v1/games/g1/locations",
            "https://evil.example/v1/games/g1/locations",
            "https://localhost:9443/v1/games/g1/locations",
            "https://localhost/v1/games/g1/locations",
            "https://user@localhost:8443/v1/games/g1/locations",
            "https://localhost.evil.example:8443/v1/games/g1/locations",
            "https://localhost:8443/v1/games/g2/locations",
            "https://localhost:8443/v1/games/g1/locations?x=1",
            "https://localhost:8443/v1/games/g1/locations#frag",
            "https://localhost:8443/v1/games/g1/intents",
            "https://localhost:8443\\@evil.example/v1/games/g1/locations",
        ]
        for url in bad {
            XCTAssertNil(UploadTarget.make(uploadUrl: url, gameId: "g1", apiHost: host), url)
        }
        XCTAssertNil(UploadTarget.make(uploadUrl: "https://localhost:8443/v1/games/g1/locations", gameId: "g1", apiHost: nil))
        XCTAssertNil(UploadTarget.make(uploadUrl: "https://localhost:8443/v1/games/../locations", gameId: "..", apiHost: host))
    }

    func testVerdicts() {
        let ack = Data(#"{"accepted":3,"dropped":0,"sharing":false}"#.utf8)
        XCTAssertEqual(UploadVerdict.of(status: 200, retryAfter: nil, body: ack), .accepted(sharing: false))
        XCTAssertEqual(UploadVerdict.of(status: 200, retryAfter: nil, body: Data()), .accepted(sharing: true))
        XCTAssertEqual(UploadVerdict.of(status: nil, retryAfter: nil, body: Data()), .retry(retryAfter: nil))
        XCTAssertEqual(UploadVerdict.of(status: 503, retryAfter: "12", body: Data()), .retry(retryAfter: 12))
        XCTAssertEqual(UploadVerdict.of(status: 429, retryAfter: "soon", body: Data()), .retry(retryAfter: nil))
        XCTAssertEqual(UploadVerdict.of(status: 401, retryAfter: nil, body: Data()), .authRejected)
        XCTAssertEqual(UploadVerdict.of(status: 403, retryAfter: nil, body: Data()), .authRejected)
        XCTAssertEqual(UploadVerdict.of(status: 400, retryAfter: nil, body: Data()), .rejected)
        XCTAssertEqual(UploadVerdict.of(status: 413, retryAfter: nil, body: Data()), .rejected)
    }

    func testBackoffDoublesAndCaps() {
        XCTAssertEqual(UploadBackoff.delay(failures: 1, jitter: 0.5), 5, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 2, jitter: 0.5), 10, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 3, jitter: 0.5), 20, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 20, jitter: 1), 120, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 1, jitter: 0), 4.5, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 1, jitter: 1), 5.5, accuracy: 0.001)
        XCTAssertEqual(UploadBackoff.delay(failures: 0, jitter: 0.5), 5, accuracy: 0.001)
    }
}
