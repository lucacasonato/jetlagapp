import AVFoundation
import UIKit

/// Full-screen camera for answers (05 §1.7, §3.4). It always uses the default
/// back wide-angle lens at 1x, with no zoom controls and the sensor's normal
/// aspect ratio, because photo questions require exactly that.
///
/// Labels are accessibility text from the generated string catalog; the
/// visible controls are icons.
@MainActor
final class CaptureViewController: UIViewController {
    enum Mode {
        case photo
        case video(maxDuration: Double)
    }

    enum Output {
        case photo(Data)
        case video(URL)
    }

    private let mode: Mode
    private let completion: (Result<Output, MediaError>) -> Void
    private var finished = false

    nonisolated(unsafe) private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "dev.lcas.jetlagapp.capture")
    private let photoOutput = AVCapturePhotoOutput()
    private let movieOutput = AVCaptureMovieFileOutput()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var timer: Timer?
    private var recordingStart: Date?

    private let shutter = UIButton(type: .custom)
    private let closeButton = UIButton(type: .system)
    private let timeLabel = UILabel()

    init(mode: Mode, completion: @escaping (Result<Output, MediaError>) -> Void) {
        self.mode = mode
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        configureSession()
        configureControls()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        sessionQueue.async { [session] in session.startRunning() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        sessionQueue.async { [session] in if session.isRunning { session.stopRunning() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    // MARK: Setup

    private func configureSession() {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device)
        else { return finish(.failure(.unsupported("no camera"))) }

        session.beginConfiguration()
        switch mode {
        case .photo: session.sessionPreset = .photo
        case .video: session.sessionPreset = .high
        }
        if session.canAddInput(input) { session.addInput(input) }
        switch mode {
        case .photo:
            if session.canAddOutput(photoOutput) { session.addOutput(photoOutput) }
        case .video(let maxDuration):
            if let mic = AVCaptureDevice.default(for: .audio), let micInput = try? AVCaptureDeviceInput(device: mic),
               session.canAddInput(micInput) {
                session.addInput(micInput)
            }
            movieOutput.maxRecordedDuration = CMTime(seconds: maxDuration, preferredTimescale: 600)
            if session.canAddOutput(movieOutput) { session.addOutput(movieOutput) }
        }
        session.commitConfiguration()

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspect
        view.layer.addSublayer(layer)
        previewLayer = layer
        rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: layer)
        // Zoom is never touched: the device stays at its default 1x.
    }

    private func configureControls() {
        closeButton.setImage(UIImage(systemName: "xmark"), for: .normal)
        closeButton.tintColor = .white
        closeButton.accessibilityLabel = NSLocalizedString("native.capture.close", comment: "")
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)

        shutter.layer.cornerRadius = 35
        shutter.layer.borderWidth = 4
        shutter.layer.borderColor = UIColor.white.cgColor
        shutter.backgroundColor = .white.withAlphaComponent(0.9)
        shutter.addTarget(self, action: #selector(shutterTapped), for: .touchUpInside)
        switch mode {
        case .photo:
            shutter.accessibilityLabel = NSLocalizedString("native.capture.shutter", comment: "")
        case .video:
            shutter.backgroundColor = .systemRed
            shutter.accessibilityLabel = NSLocalizedString("native.capture.recordStart", comment: "")
        }

        timeLabel.font = .monospacedDigitSystemFont(ofSize: 17, weight: .semibold)
        timeLabel.textColor = .white
        timeLabel.isHidden = true

        for v in [closeButton, shutter, timeLabel] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }
        NSLayoutConstraint.activate([
            closeButton.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            closeButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),
            shutter.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            shutter.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            shutter.widthAnchor.constraint(equalToConstant: 70),
            shutter.heightAnchor.constraint(equalToConstant: 70),
            timeLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            timeLabel.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
        ])
    }

    // MARK: Actions

    @objc private func closeTapped() {
        if movieOutput.isRecording {
            // Dropping a recording in progress: the delegate sees `cancelled`.
            cancelling = true
            movieOutput.stopRecording()
        } else {
            finish(.failure(.cancelled))
        }
    }

    private var cancelling = false

    @objc private func shutterTapped() {
        switch mode {
        case .photo: takePhoto()
        case .video:
            if movieOutput.isRecording { movieOutput.stopRecording() } else { startRecording() }
        }
    }

    private func takePhoto() {
        shutter.isEnabled = false
        let settings = AVCapturePhotoSettings()
        if let angle = rotation?.videoRotationAngleForHorizonLevelCapture,
           let connection = photoOutput.connection(with: .video) {
            connection.videoRotationAngle = angle
        }
        photoOutput.capturePhoto(with: settings, delegate: self)
    }

    private func startRecording() {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rec-\(UUID().uuidString).mov")
        if let angle = rotation?.videoRotationAngleForHorizonLevelCapture,
           let connection = movieOutput.connection(with: .video) {
            connection.videoRotationAngle = angle
        }
        movieOutput.startRecording(to: url, recordingDelegate: self)
        recordingStart = Date()
        timeLabel.isHidden = false
        shutter.accessibilityLabel = NSLocalizedString("native.capture.recordStop", comment: "")
        shutter.layer.cornerRadius = 12
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
    }

    private func tick() {
        guard let start = recordingStart else { return }
        let elapsed = Int(Date().timeIntervalSince(start))
        timeLabel.text = String(format: "%d:%02d", elapsed / 60, elapsed % 60)
    }

    private func finish(_ result: Result<Output, MediaError>) {
        guard !finished else { return }
        finished = true
        timer?.invalidate()
        dismiss(animated: true) { [completion] in completion(result) }
    }
}

extension CaptureViewController: AVCapturePhotoCaptureDelegate {
    nonisolated func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = photo.fileDataRepresentation()
        let failure = error?.localizedDescription
        Task { @MainActor in
            if let data {
                self.finish(.success(.photo(data)))
            } else {
                self.finish(.failure(.failed(failure ?? "no photo data")))
            }
        }
    }
}

extension CaptureViewController: AVCaptureFileOutputRecordingDelegate {
    nonisolated func fileOutput(
        _ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL,
        from connections: [AVCaptureConnection], error: Error?
    ) {
        // Reaching `maxRecordedDuration` reports an error but the file is fine.
        let nsError = error as NSError?
        let usable = nsError == nil
            || (nsError?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool) == true
        let message = error?.localizedDescription
        Task { @MainActor in
            if self.cancelling {
                try? FileManager.default.removeItem(at: outputFileURL)
                self.finish(.failure(.cancelled))
            } else if usable {
                self.finish(.success(.video(outputFileURL)))
            } else {
                self.finish(.failure(.failed(message ?? "recording failed")))
            }
        }
    }
}
