import Compression
import Foundation

/// The body of `POST /v1/games/{gameId}/locations` (`zLocUpload`) and how it is sent.
enum LocationWire {
    /// The server takes at most this many fixes in one batch (`LIMITS.maxFixesPerBatch`).
    static let maxFixesPerBatch = 120

    struct Fix: Encodable, Equatable {
        var at: String
        var lat: Double
        var lng: Double
        var acc: Double
        var spd: Double?
        var hdg: Double?
        var alt: Double?
        var altAcc: Double?
        var src: String
    }

    struct Battery: Encodable, Equatable {
        var level: Double
        var charging: Bool
    }

    struct Batch: Encodable, Equatable {
        var batchSeq: Int
        var fixes: [Fix]
        var battery: Battery?
    }

    /// The batch for `samples`, with `offsetMs` (server clock minus device clock) added to each time.
    static func batch(seq: Int, samples: [LocationSample], offsetMs: Int64, battery: Battery?) -> Batch {
        Batch(
            batchSeq: seq,
            fixes: samples.map { sample in
                Fix(
                    at: instant(ms: sample.at + offsetMs),
                    lat: sample.lat, lng: sample.lng, acc: sample.accuracy,
                    spd: sample.speed.map { max(0, $0) },
                    hdg: sample.heading.flatMap { (0...360).contains($0) ? $0 : nil },
                    alt: sample.altitude, altAcc: sample.altitudeAccuracy.map { max(0, $0) },
                    src: sample.source.rawValue
                )
            },
            battery: battery
        )
    }

    static func json(_ batch: Batch) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(batch)
    }

    // MARK: Time

    /// `2026-12-22T18:11:00.123Z`: UTC with three fractional digits (05 §2.6.2).
    static func instant(ms: Int64) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: Date(timeIntervalSince1970: Double(ms) / 1000))
    }

    static func milliseconds(ofInstant text: String) -> Int64? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return Int64((date.timeIntervalSince1970 * 1000).rounded()) }
        return ISO8601DateFormatter().date(from: text).map { Int64($0.timeIntervalSince1970 * 1000) }
    }

    /// A signed duration such as `PT1.5S` or `-PT2S` in milliseconds.
    static func milliseconds(ofSignedDuration text: String) -> Int64? {
        let negative = text.hasPrefix("-")
        let body = negative ? String(text.dropFirst()) : text
        guard body.hasPrefix("PT"), body.count > 2 else { return nil }
        var total = 0.0
        var number = ""
        for ch in body.dropFirst(2) {
            if ch.isNumber || ch == "." {
                number.append(ch)
            } else {
                guard let value = Double(number) else { return nil }
                switch ch {
                case "H": total += value * 3_600_000
                case "M": total += value * 60_000
                case "S": total += value * 1000
                default: return nil
                }
                number = ""
            }
        }
        guard number.isEmpty else { return nil }
        return Int64(total.rounded()) * (negative ? -1 : 1)
    }

    // MARK: gzip

    /// `Content-Encoding: gzip`. The Compression framework's `zlib` is a raw
    /// DEFLATE stream, so the gzip header and trailer are added here.
    static func gzip(_ data: Data) -> Data? {
        guard let deflated = try? (data as NSData).compressed(using: .zlib) as Data else { return nil }
        var out = Data([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff])
        out.append(deflated)
        var crc = crc32(data).littleEndian
        var size = UInt32(truncatingIfNeeded: data.count).littleEndian
        out.append(Data(bytes: &crc, count: 4))
        out.append(Data(bytes: &size, count: 4))
        return out
    }

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xffff_ffff
        for byte in data {
            crc = table[Int((crc ^ UInt32(byte)) & 0xff)] ^ (crc >> 8)
        }
        return ~crc
    }

    private static let table: [UInt32] = (0..<256).map { index -> UInt32 in
        var value = UInt32(index)
        for _ in 0..<8 { value = value & 1 == 1 ? 0xedb8_8320 ^ (value >> 1) : value >> 1 }
        return value
    }
}
