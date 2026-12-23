import AVFoundation
import Foundation

/// Re-encodes a recording to H.264/AAC in an MP4 with an average video bitrate
/// chosen so that the longest allowed clip stays under the server's 250 MiB
/// limit (05 §3.4). The writer is given no metadata, so the output carries no
/// location, device or creation items; the track transform keeps the
/// orientation.
final class VideoTranscoder: @unchecked Sendable {
    /// Leaves room under the server's 250 MiB limit for audio and container overhead.
    static let budgetBytes = 200 * 1024 * 1024
    static let audioBitsPerSecond = 64_000
    static let maxVideoBitsPerSecond = 8_000_000

    /// Average video bitrate for a clip of at most `maxSeconds`.
    static func videoBitrate(maxSeconds: Double) -> Int {
        let seconds = max(1, maxSeconds)
        let budgetBits = Double(budgetBytes) * 8
        let video = budgetBits / seconds - Double(audioBitsPerSecond)
        return Int(min(Double(maxVideoBitsPerSecond), max(200_000, video)))
    }

    /// Output size of the stored frames: the long edge fits `maxEdge`, never scaled up, both sides even.
    static func outputSize(natural: CGSize, maxEdge: Int) -> CGSize {
        let longest = max(natural.width, natural.height)
        let scale = min(1, Double(maxEdge) / Double(longest))
        func even(_ value: Double) -> CGFloat { CGFloat(max(2, Int((value / 2).rounded()) * 2)) }
        return CGSize(width: even(Double(natural.width) * scale), height: even(Double(natural.height) * scale))
    }

    private let reader: AVAssetReader
    private let writer: AVAssetWriter
    private let pumps: [(output: AVAssetReaderOutput, input: AVAssetWriterInput)]

    init(asset: AVAsset, destination: URL, videoTrack: AVAssetTrack, audioTrack: AVAssetTrack?, size: CGSize,
         transform: CGAffineTransform, bitrate: Int) throws {
        reader = try AVAssetReader(asset: asset)
        try? FileManager.default.removeItem(at: destination)
        writer = try AVAssetWriter(outputURL: destination, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true

        let videoOutput = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        ])
        reader.add(videoOutput)
        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height),
            // Frames come in at the recording's size and are scaled here.
            AVVideoScalingModeKey: AVVideoScalingModeResizeAspect,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            ],
        ])
        videoInput.transform = transform
        videoInput.expectsMediaDataInRealTime = false
        writer.add(videoInput)
        var pairs: [(AVAssetReaderOutput, AVAssetWriterInput)] = [(videoOutput, videoInput)]

        if let audioTrack {
            let audioOutput = AVAssetReaderTrackOutput(track: audioTrack, outputSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false,
            ])
            reader.add(audioOutput)
            let audioInput = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVNumberOfChannelsKey: 1,
                AVSampleRateKey: 44_100,
                AVEncoderBitRateKey: Self.audioBitsPerSecond,
            ])
            audioInput.expectsMediaDataInRealTime = false
            writer.add(audioInput)
            pairs.append((audioOutput, audioInput))
        }
        pumps = pairs.map { (output: $0.0, input: $0.1) }
    }

    func run() async throws {
        guard reader.startReading() else {
            throw MediaError.failed("video not readable: \(reader.error?.localizedDescription ?? "unknown")")
        }
        guard writer.startWriting() else {
            throw MediaError.failed("video not writable: \(writer.error?.localizedDescription ?? "unknown")")
        }
        writer.startSession(atSourceTime: .zero)

        let group = DispatchGroup()
        for (index, pump) in pumps.enumerated() {
            group.enter()
            let queue = DispatchQueue(label: "dev.lcas.jetlagapp.transcode.\(index)")
            nonisolated(unsafe) let output = pump.output
            nonisolated(unsafe) let input = pump.input
            input.requestMediaDataWhenReady(on: queue) {
                while input.isReadyForMoreMediaData {
                    if let sample = output.copyNextSampleBuffer() {
                        if !input.append(sample) {
                            input.markAsFinished()
                            group.leave()
                            return
                        }
                    } else {
                        input.markAsFinished()
                        group.leave()
                        return
                    }
                }
            }
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            group.notify(queue: .global()) { continuation.resume() }
        }
        if reader.status == .failed {
            writer.cancelWriting()
            throw MediaError.failed("video read failed: \(reader.error?.localizedDescription ?? "unknown")")
        }
        // The async overload of `finishWriting` crashes in the simulator.
        nonisolated(unsafe) let finishing = writer
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            finishing.finishWriting { continuation.resume() }
        }
        guard writer.status == .completed else {
            throw MediaError.failed("video write failed: \(writer.error?.localizedDescription ?? "unknown")")
        }
    }
}
