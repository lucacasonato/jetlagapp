import CoreLocation
import Foundation

/// The location permission, *When In Use* only (05 §8.1). The app never asks
/// for *Always*. `NSLocationRequireExplicitServiceSession` is on, so the prompt
/// comes from a `CLServiceSession` that requires *When In Use*, and only when
/// the web layer asks, after its own primer.
@MainActor
final class LocationPermissions: NSObject, CLLocationManagerDelegate {
    static let shared = LocationPermissions()

    /// The key of `NSLocationTemporaryUsageDescriptionDictionary` in Info.plist.
    nonisolated static let preciseKey = "GamePrecise"

    private let manager = CLLocationManager()
    private var waiting: [CheckedContinuation<LocationPermission, Never>] = []
    private var prompt: CLServiceSession?

    override init() {
        super.init()
        manager.delegate = self
    }

    func status() -> LocationPermission {
        Self.permission(authorization: manager.authorizationStatus, accuracy: manager.accuracyAuthorization)
    }

    /// Shows the system prompt when the user has not decided yet. Answers with
    /// the permission once they have. Call it while the app is in the foreground.
    func request() async -> LocationPermission {
        guard manager.authorizationStatus == .notDetermined else { return status() }
        return await withCheckedContinuation { continuation in
            waiting.append(continuation)
            if prompt == nil {
                prompt = CLServiceSession(authorization: .whenInUse, fullAccuracyPurposeKey: Self.preciseKey)
            }
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            guard self.manager.authorizationStatus != .notDetermined else { return }
            let current = self.status()
            self.prompt?.invalidate()
            self.prompt = nil
            let continuations = self.waiting
            self.waiting = []
            for continuation in continuations { continuation.resume(returning: current) }
        }
    }

    static func permission(authorization: CLAuthorizationStatus, accuracy: CLAccuracyAuthorization) -> LocationPermission {
        let level: LocationPermissionAuthorization = switch authorization {
        case .notDetermined: .notDetermined
        case .restricted: .restricted
        case .denied: .denied
        // Always is never asked for, but a user can have granted it by hand.
        case .authorizedWhenInUse, .authorizedAlways: .whenInUse
        @unknown default: .denied
        }
        let precision: LocationPermissionAccuracy = level == .whenInUse
            ? (accuracy == .fullAccuracy ? .full : .reduced)
            : .unknown
        return LocationPermission(authorization: level, accuracy: precision)
    }
}
