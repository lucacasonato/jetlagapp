import AVFoundation
import UIKit

/// Capture entry points behind the plugin (05 §3.4): permission, camera or
/// recorder, then the strip, hash and thumbnail pipeline. The result is a
/// `MediaFile` whose bytes stay in `MediaLibrary`.
@MainActor
final class MediaCaptureService {
    static let shared = MediaCaptureService()

    private let library: MediaLibrary
    private var audio: AudioSession?
    private var capturing = false

    /// Called about ten times a second while recording, 0...1.
    var onAudioLevel: (@Sendable (Double) -> Void)?

    init(library: MediaLibrary = .shared) {
        self.library = library
    }

    // MARK: Photo and video

    func capturePhoto(maxEdge: Int, quality: Double, presenter: UIViewController?) async throws -> MediaFile {
        try await requireCameraAccess()
        let output = try await runCamera(mode: .photo, noisy: maxEdge >= 6000, presenter: presenter)
        guard case .photo(let data) = output else { throw MediaError.failed("unexpected output") }
        return try await Self.storePhoto(data: data, maxEdge: maxEdge, quality: quality, library: library)
    }

    func captureVideo(maxDuration: Double, maxEdge: Int, presenter: UIViewController?) async throws -> MediaFile {
        try await requireCameraAccess()
        try await requireMicrophoneAccess()
        let output = try await runCamera(mode: .video(maxDuration: maxDuration), noisy: false, presenter: presenter)
        guard case .video(let recording) = output else { throw MediaError.failed("unexpected output") }
        defer { try? FileManager.default.removeItem(at: recording) }
        return try await Self.storeVideo(recording: recording, maxEdge: maxEdge, maxSeconds: maxDuration, library: library)
    }

    private func runCamera(mode: CaptureViewController.Mode, noisy: Bool, presenter: UIViewController?) async throws -> CaptureViewController.Output {
        #if targetEnvironment(simulator)
        // Simulators have no camera. Debug builds capture a synthetic frame or
        // clip that carries location and EXIF, so the strip pipeline is
        // exercised the same way a real capture would.
        if AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) == nil {
            switch mode {
            case .photo: return .photo(try SimulatorCapture.photo(noisy: noisy))
            case .video(let maxDuration): return .video(try await SimulatorCapture.video(seconds: min(maxDuration, 20)))
            }
        }
        #endif
        guard let presenter else { throw MediaError.failed("no view controller") }
        guard !capturing else { throw MediaError.busy("camera is open") }
        capturing = true
        defer { capturing = false }
        return try await withCheckedThrowingContinuation { continuation in
            let controller = CaptureViewController(mode: mode) { result in
                continuation.resume(with: result)
            }
            presenter.present(controller, animated: true)
        }
    }

    private func requireCameraAccess() async throws {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return
        case .notDetermined:
            if await AVCaptureDevice.requestAccess(for: .video) { return }
            throw MediaError.permissionDenied("camera")
        default: throw MediaError.permissionDenied("camera")
        }
    }

    private func requireMicrophoneAccess() async throws {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: return
        case .undetermined:
            if await AVAudioApplication.requestRecordPermission() { return }
            throw MediaError.permissionDenied("microphone")
        default: throw MediaError.permissionDenied("microphone")
        }
    }

    // MARK: Pipelines (off the main actor)

    nonisolated static func storePhoto(data: Data, maxEdge: Int, quality: Double, library: MediaLibrary) async throws -> MediaFile {
        try await Task.detached {
            let id = library.newFileId()
            let dir = try library.makeDirectory(for: id)
            do {
                let main = try library.mainURL(for: id, ext: "jpg")
                let size = try MediaStripper.writeStrippedJPEG(from: data, maxEdge: maxEdge, quality: quality, to: main)
                let thumb = try library.thumbURL(for: id)
                try MediaStripper.writeThumbnail(from: main, to: thumb)
                return MediaFile(
                    id: id, kind: .image, mime: "image/jpeg",
                    bytes: try MediaStripper.byteCount(of: main), sha256: try MediaStripper.sha256(of: main),
                    thumbSha256: try MediaStripper.sha256(of: thumb), width: size.width, height: size.height
                )
            } catch {
                try? FileManager.default.removeItem(at: dir)
                throw error
            }
        }.value
    }

    nonisolated static func storeVideo(recording: URL, maxEdge: Int, maxSeconds: Double, library: MediaLibrary) async throws -> MediaFile {
        try await Task.detached {
            let id = library.newFileId()
            let dir = try library.makeDirectory(for: id)
            do {
                let main = try library.mainURL(for: id, ext: "mp4")
                let result = try await MediaStripper.writeStrippedVideo(from: recording, maxEdge: maxEdge, maxSeconds: maxSeconds, to: main)
                let thumb = try library.thumbURL(for: id)
                try await writeVideoPoster(from: main, to: thumb)
                return MediaFile(
                    id: id, kind: .video, mime: "video/mp4",
                    bytes: try MediaStripper.byteCount(of: main), sha256: try MediaStripper.sha256(of: main),
                    thumbSha256: try MediaStripper.sha256(of: thumb), width: result.width, height: result.height,
                    duration: MediaStripper.isoDuration(seconds: result.seconds)
                )
            } catch {
                try? FileManager.default.removeItem(at: dir)
                throw error
            }
        }.value
    }

    /// A poster frame as the 320 px preview, through the same strip step.
    private nonisolated static func writeVideoPoster(from video: URL, to thumb: URL) async throws {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: video))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: MediaStripper.thumbEdge, height: MediaStripper.thumbEdge)
        let (frame, _) = try await generator.image(at: .zero)
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("poster-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: scratch) }
        guard let png = UIImage(cgImage: frame).pngData() else { throw MediaError.failed("poster encoding failed") }
        try png.write(to: scratch)
        _ = try MediaStripper.writeStrippedJPEG(
            from: scratch, maxEdge: MediaStripper.thumbEdge, quality: MediaStripper.thumbQuality, to: thumb
        )
    }

    // MARK: Audio

    func recordAudio(maxDuration: Double) async throws -> AudioRecording {
        try await requireMicrophoneAccess()
        guard audio == nil else { throw MediaError.busy("already recording") }
        let session = try AudioSession(library: library, maxDuration: maxDuration, onLevel: onAudioLevel)
        audio = session
        defer { audio = nil }
        let recorded = try await session.run()
        return recorded
    }

    func stopAudio() { audio?.stop() }
    func cancelAudio() { audio?.cancel() }
}

/// One AAC-LC mono recording (05 §3.4).
@MainActor
final class AudioSession: NSObject, AVAudioRecorderDelegate {
    private let library: MediaLibrary
    private let onLevel: (@Sendable (Double) -> Void)?
    private let maxDuration: Double
    private let fileId: String
    private let url: URL
    private let recorder: AVAudioRecorder
    private var timer: Timer?
    private var continuation: CheckedContinuation<AudioRecording, Error>?
    private var cancelled = false

    init(library: MediaLibrary, maxDuration: Double, onLevel: (@Sendable (Double) -> Void)?) throws {
        self.library = library
        self.maxDuration = maxDuration
        self.onLevel = onLevel
        fileId = library.newFileId()
        let dir = try library.makeDirectory(for: fileId)
        url = dir.appendingPathComponent("main.m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 44_100,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 48_000,
        ]
        let audioSession = AVAudioSession.sharedInstance()
        try audioSession.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
        try audioSession.setActive(true)
        recorder = try AVAudioRecorder(url: url, settings: settings)
        super.init()
        recorder.delegate = self
        recorder.isMeteringEnabled = true
    }

    func run() async throws -> AudioRecording {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            guard recorder.record(forDuration: maxDuration) else {
                self.finish(.failure(MediaError.failed("recorder did not start")))
                return
            }
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.meter() }
            }
        }
    }

    func stop() { recorder.stop() }

    func cancel() {
        cancelled = true
        recorder.stop()
    }

    private func meter() {
        recorder.updateMeters()
        let decibels = Double(recorder.averagePower(forChannel: 0))
        // -50 dB and below reads as silence.
        onLevel?(min(1, max(0, pow(10, decibels / 20) * 2)))
    }

    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in self.recorded(success: flag) }
    }

    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        Task { @MainActor in self.finish(.failure(MediaError.failed("audio encoding failed"))) }
    }

    private func recorded(success: Bool) {
        timer?.invalidate()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        if cancelled {
            library.remove(fileId: fileId)
            return finish(.failure(MediaError.cancelled))
        }
        guard success else { return finish(.failure(MediaError.failed("recording failed"))) }
        do {
            let size = try MediaStripper.byteCount(of: url)
            let seconds = AVURLAsset(url: url).duration.seconds
            finish(.success(AudioRecording(
                id: fileId, kind: .audio, mime: "audio/mp4", bytes: size, sha256: try MediaStripper.sha256(of: url),
                duration: MediaStripper.isoDuration(seconds: seconds)
            )))
        } catch {
            finish(.failure(error))
        }
    }

    private func finish(_ result: Result<AudioRecording, Error>) {
        timer?.invalidate()
        guard let continuation else { return }
        self.continuation = nil
        if case .failure = result { library.remove(fileId: fileId) }
        continuation.resume(with: result)
    }
}
