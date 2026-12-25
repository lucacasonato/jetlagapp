import Foundation
import UIKit

/// Tells the recorder what the app is doing, so the next launch can say how
/// this session ended (`diagnostics.lastSessionEnd`, 05 §9.4). The crash mark
/// is `CrashMarker`; the marker and the inference are `SessionRecorder`.
final class SessionTracker: @unchecked Sendable {
    static let shared = SessionTracker(
        recorder: SessionRecorder(
            build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0",
            osVersion: ProcessInfo.processInfo.operatingSystemVersionString,
            bootedAt: SessionTracker.bootTime()
        )
    )

    let recorder: SessionRecorder

    init(recorder: SessionRecorder) {
        self.recorder = recorder
    }

    /// Called at launch, before the web view loads. Reads how the previous
    /// session ended, then starts watching this one.
    @MainActor
    func start() {
        let mark = Self.markURL
        let crashedAt = CrashMarker.takePrevious(at: mark)
        CrashMarker.install(at: mark)
        recorder.begin(state: Self.state(of: UIApplication.shared.applicationState), crashedAt: crashedAt)
        let center = NotificationCenter.default
        let recorder = recorder
        let events: [(Notification.Name, SessionMarker.State)] = [
            (UIApplication.didBecomeActiveNotification, .active),
            (UIApplication.willResignActiveNotification, .inactive),
            (UIApplication.didEnterBackgroundNotification, .background),
            (UIApplication.willEnterForegroundNotification, .inactive),
            (UIApplication.willTerminateNotification, .terminated),
        ]
        for (name, state) in events {
            center.addObserver(forName: name, object: nil, queue: nil) { _ in recorder.update(state) }
        }
        center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { _ in
            recorder.noteMemoryWarning()
        }
        #if DEBUG
        // Debug builds only: `-jetlag-debug-exit` ends the app the way the
        // system does when it terminates it, three seconds after launch.
        if ProcessInfo.processInfo.arguments.contains("-jetlag-debug-exit") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                center.post(name: UIApplication.willTerminateNotification, object: nil)
                exit(0)
            }
        }
        #endif
    }

    private static func state(of state: UIApplication.State) -> SessionMarker.State {
        switch state {
        case .active: .active
        case .inactive: .inactive
        case .background: .background
        @unknown default: .inactive
        }
    }

    private static var markURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("jetlag-diagnostics/crash-mark")
    }

    /// When the device booted (`kern.boottime`).
    static func bootTime() -> Date {
        var value = timeval()
        var size = MemoryLayout<timeval>.stride
        guard sysctlbyname("kern.boottime", &value, &size, nil, 0) == 0 else { return Date(timeIntervalSince1970: 0) }
        return Date(timeIntervalSince1970: TimeInterval(value.tv_sec))
    }
}
