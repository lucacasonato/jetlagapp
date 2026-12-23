import Foundation
import UIKit
import UserNotifications

/// A tap or an arrival, as the bridge's `PushTap` / `PushReceived` carry it.
struct PushEvent: Sendable {
    var id: String?
    var category: String?
    var threadId: String?
    var data: [String: String]

    init(request: UNNotificationRequest) {
        let content = request.content
        var data: [String: String] = [:]
        for (key, value) in content.userInfo where key as? String != "aps" {
            if let key = key as? String, let text = value as? String { data[key] = text }
        }
        // The push's own `notification` id, else the request's.
        id = data["notification"] ?? request.identifier
        category = content.categoryIdentifier.isEmpty ? nil : content.categoryIdentifier
        threadId = content.threadIdentifier.isEmpty ? nil : content.threadIdentifier
        self.data = data
    }

    var json: [String: Any] {
        [
            "id": id as Any? ?? NSNull(),
            "category": category as Any? ?? NSNull(),
            "threadId": threadId as Any? ?? NSNull(),
            "data": data,
        ]
    }
}

/// The app-wide notification delegate (05 §7). It lives outside the plugin
/// because a tap can arrive before the web layer and its plugin exist: taps wait
/// here until the plugin attaches.
@MainActor
final class PushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushCenter()

    private weak var plugin: JetlagPushPlugin?
    private var pendingTaps: [PushEvent] = []
    private var registrations: [@MainActor (Result<String, Error>) -> Void] = []

    /// Called once from `AppDelegate`, before any notification can arrive.
    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        PushCategory.register()
        NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { _ in
            LocalNotifications.collapseDelivered()
        }
        // APNs asks apps to register on every launch: the token can change.
        Task {
            let settings = await center.notificationSettings()
            if settings.authorizationStatus == .authorized { requestRegistration() }
        }
    }

    func attach(_ plugin: JetlagPushPlugin) {
        self.plugin = plugin
        // Capacitor's bridge makes its own router the delegate when it loads,
        // and that one shows nothing and drops taps. Ours takes over again.
        UNUserNotificationCenter.current().delegate = self
        for tap in pendingTaps { plugin.emit("tap", tap.json, retain: true) }
        pendingTaps.removeAll()
    }

    // MARK: Registration

    /// Registers with APNs. On the simulator there is no APNs token: the local
    /// push driver (05 §17.4) addresses the simulator by its UDID.
    func register(completion: @escaping @MainActor (Result<String, Error>) -> Void) {
        #if targetEnvironment(simulator)
        if let udid = ProcessInfo.processInfo.environment["SIMULATOR_UDID"] {
            completion(.success(udid))
        } else {
            completion(.failure(PushError.failed))
        }
        #else
        registrations.append(completion)
        requestRegistration()
        #endif
    }

    private func requestRegistration() {
        #if !targetEnvironment(simulator)
        UIApplication.shared.registerForRemoteNotifications()
        #endif
    }

    func didRegister(token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        if registrations.isEmpty {
            plugin?.emit("tokenRefresh", PushCenter.registration(token: hex))
        }
        let waiting = registrations
        registrations = []
        for completion in waiting { completion(.success(hex)) }
    }

    func didFailToRegister(error: Error) {
        let waiting = registrations
        registrations = []
        for completion in waiting { completion(.failure(error)) }
    }

    static var environment: String {
        #if DEBUG
        "sandbox"
        #else
        "production"
        #endif
    }

    static func registration(token: String) -> [String: Any] {
        ["provider": "apns", "token": token, "environment": environment]
    }

    // MARK: UNUserNotificationCenterDelegate

    /// A notification that arrives while the app is open still shows. The server
    /// already skips devices with a foreground socket (05 §7.2 step 2).
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let event = PushEvent(request: notification.request)
        await MainActor.run {
            PushCenter.shared.plugin?.emit("received", event.json)
            LocalNotifications.collapseDelivered()
        }
        return [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        var event = PushEvent(request: response.notification.request)
        // The "Review" action routes like a tap on the notification.
        if response.actionIdentifier != UNNotificationDefaultActionIdentifier,
           response.actionIdentifier != UNNotificationDismissActionIdentifier {
            event.data["action"] = response.actionIdentifier
        }
        if response.actionIdentifier == UNNotificationDismissActionIdentifier { return }
        let tap = event
        await MainActor.run { PushCenter.shared.deliver(tap: tap) }
    }

    private func deliver(tap: PushEvent) {
        if let plugin {
            plugin.emit("tap", tap.json, retain: true)
        } else {
            pendingTaps.append(tap)
        }
    }
}

enum PushError: Error { case failed }
