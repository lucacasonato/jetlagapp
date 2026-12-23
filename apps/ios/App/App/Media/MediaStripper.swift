import AVFoundation
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Re-encodes captured media without metadata and hashes the result (05 §3.4).
/// The server's media worker strips too; this is the first line of defence, so
/// location and EXIF never leave the device and the committed hash is the hash
/// of the stripped bytes.
enum MediaStripper {
    struct ImageResult {
        var width: Int
        var height: Int
    }

    struct VideoResult {
        var width: Int
        var height: Int
        var seconds: Double
    }

    static let thumbEdge = 320
    static let thumbQuality = 0.7

    // MARK: Images

    /// Decodes `data` (JPEG, HEIC, ...), bakes in the orientation, scales the
    /// long edge down to `maxEdge` and writes a JPEG that carries no EXIF, GPS,
    /// TIFF, maker-note or XMP data.
    static func writeStrippedJPEG(from data: Data, maxEdge: Int, quality: Double, to url: URL) throws -> ImageResult {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            throw MediaError.failed("image data not readable")
        }
        return try writeStrippedJPEG(source: source, maxEdge: maxEdge, quality: quality, to: url)
    }

    static func writeStrippedJPEG(from file: URL, maxEdge: Int, quality: Double, to url: URL) throws -> ImageResult {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil) else {
            throw MediaError.failed("image file not readable")
        }
        return try writeStrippedJPEG(source: source, maxEdge: maxEdge, quality: quality, to: url)
    }

    private static func writeStrippedJPEG(source: CGImageSource, maxEdge: Int, quality: Double, to url: URL) throws -> ImageResult {
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let pixelWidth = properties?[kCGImagePropertyPixelWidth] as? Int ?? maxEdge
        let pixelHeight = properties?[kCGImagePropertyPixelHeight] as? Int ?? maxEdge
        // Never scale up.
        let edge = min(maxEdge, max(pixelWidth, pixelHeight))
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw MediaError.failed("image not decodable")
        }
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw MediaError.failed("cannot write image")
        }
        // Only the compression quality is passed: no property dictionaries.
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw MediaError.failed("image encoding failed") }
        return ImageResult(width: image.width, height: image.height)
    }

    /// The 320 px preview, made from the already stripped file.
    static func writeThumbnail(from strippedJPEG: URL, to url: URL) throws {
        _ = try writeStrippedJPEG(from: strippedJPEG, maxEdge: thumbEdge, quality: thumbQuality, to: url)
    }

    /// Metadata dictionaries still present in an image file, for tests and the
    /// debug check. Empty means clean.
    static func remainingImageMetadata(at url: URL) -> [String] {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        else { return ["unreadable"] }
        let sensitive: [CFString] = [
            kCGImagePropertyExifDictionary, kCGImagePropertyGPSDictionary, kCGImagePropertyTIFFDictionary,
            kCGImagePropertyIPTCDictionary, kCGImagePropertyMakerAppleDictionary, kCGImagePropertyExifAuxDictionary,
        ]
        return sensitive.filter { properties[$0] != nil }.map { $0 as String }
    }

    // MARK: Video

    /// Re-encodes a recording to H.264/AAC in an MP4 with no metadata items,
    /// at most `maxEdge` on the long edge and with a bitrate that keeps a clip
    /// of `maxSeconds` under the upload size limit (`VideoTranscoder`).
    static func writeStrippedVideo(from file: URL, maxEdge: Int, maxSeconds: Double, to url: URL) async throws -> VideoResult {
        let asset = AVURLAsset(url: file)
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else {
            throw MediaError.failed("no video track")
        }
        let audioTrack = try await asset.loadTracks(withMediaType: .audio).first
        let natural = try await videoTrack.load(.naturalSize)
        let transform = try await videoTrack.load(.preferredTransform)
        var bitrate = VideoTranscoder.videoBitrate(maxSeconds: maxSeconds)
        // Encoders only aim for the average bitrate. If a busy scene overshoots
        // the size budget, encode again with a lower target.
        for attempt in 0..<3 {
            let transcoder = try VideoTranscoder(
                asset: asset, destination: url, videoTrack: videoTrack, audioTrack: audioTrack,
                size: VideoTranscoder.outputSize(natural: natural, maxEdge: maxEdge), transform: transform,
                bitrate: bitrate
            )
            try await transcoder.run()
            let size = try byteCount(of: url)
            if size <= VideoTranscoder.budgetBytes || attempt == 2 { break }
            bitrate = Int(Double(bitrate) * Double(VideoTranscoder.budgetBytes) / Double(size) * 0.85)
        }

        let output = AVURLAsset(url: url)
        let seconds = try await output.load(.duration).seconds
        var width = 0, height = 0
        if let track = try await output.loadTracks(withMediaType: .video).first {
            let size = try await track.load(.naturalSize)
            let displayed = size.applying(try await track.load(.preferredTransform))
            width = Int(abs(displayed.width))
            height = Int(abs(displayed.height))
        }
        return VideoResult(width: width, height: height, seconds: seconds)
    }

    /// Metadata items still present in a movie file, for tests and the debug check.
    static func remainingVideoMetadata(at url: URL) async -> [String] {
        let asset = AVURLAsset(url: url)
        var found: [String] = []
        do {
            for format in try await asset.load(.availableMetadataFormats) {
                for item in try await asset.loadMetadata(for: format) {
                    found.append(item.identifier?.rawValue ?? "unknown")
                }
            }
        } catch {
            found.append("unreadable")
        }
        return found
    }

    // MARK: Hashing

    /// Lowercase hex SHA-256 of a file, read in 1 MiB chunks.
    static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func byteCount(of url: URL) throws -> Int {
        let values = try url.resourceValues(forKeys: [.fileSizeKey])
        return values.fileSize ?? 0
    }

    /// ISO 8601 duration with seconds only, e.g. `PT12.500S`.
    static func isoDuration(seconds: Double) -> String {
        let total = max(0.001, (seconds * 1000).rounded() / 1000)
        let whole = Int(total)
        let hours = whole / 3600
        let minutes = (whole % 3600) / 60
        let rest = total - Double(hours * 3600 + minutes * 60)
        var text = "PT"
        if hours > 0 { text += "\(hours)H" }
        if minutes > 0 { text += "\(minutes)M" }
        if rest > 0 || (hours == 0 && minutes == 0) { text += String(format: "%.3fS", rest) }
        return text
    }

    /// Seconds in an ISO 8601 duration like `PT5M` or `PT1H2M3.5S`.
    static func seconds(fromISO text: String) -> Double? {
        guard text.hasPrefix("PT") else { return nil }
        var total = 0.0
        var number = ""
        for ch in text.dropFirst(2) {
            if ch.isNumber || ch == "." {
                number.append(ch)
            } else {
                guard let value = Double(number) else { return nil }
                switch ch {
                case "H": total += value * 3600
                case "M": total += value * 60
                case "S": total += value
                default: return nil
                }
                number = ""
            }
        }
        return number.isEmpty ? total : nil
    }
}
