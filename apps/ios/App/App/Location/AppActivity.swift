import Foundation
import UIKit

/// Whether the app is in the foreground and how the battery is, readable from
/// any thread. The location session stamps each fix with `fg` or `bg` and the
/// uploader sends the battery with each batch.
final class AppActivity: @unchecked Sendable {
    static let shared = AppActivity()

    private let lock = NSLock()
    private var active = false
    private var battery: LocationWire.Battery?
    private var lowPower = false

    var isForeground: Bool { lock.withLock { active } }
    var batterySnapshot: LocationWire.Battery? { lock.withLock { battery } }
    var isLowPower: Bool { lock.withLock { lowPower } }

    /// Call once at launch, on the main thread.
    @MainActor
    func start() {
        UIDevice.current.isBatteryMonitoringEnabled = true
        refresh()
        let center = NotificationCenter.default
        let names: [Notification.Name] = [
            UIApplication.didBecomeActiveNotification, UIApplication.willResignActiveNotification,
            UIApplication.didEnterBackgroundNotification, UIDevice.batteryLevelDidChangeNotification,
            UIDevice.batteryStateDidChangeNotification, .NSProcessInfoPowerStateDidChange,
        ]
        for name in names {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.refresh() }
            }
        }
    }

    @MainActor
    private func refresh() {
        let device = UIDevice.current
        let level = Double(device.batteryLevel)
        let snapshot: LocationWire.Battery? = level < 0
            ? nil
            : .init(level: min(1, level), charging: device.batteryState == .charging || device.batteryState == .full)
        let foreground = UIApplication.shared.applicationState == .active
        let low = ProcessInfo.processInfo.isLowPowerModeEnabled
        lock.withLock {
            active = foreground
            battery = snapshot
            lowPower = low
        }
    }
}
