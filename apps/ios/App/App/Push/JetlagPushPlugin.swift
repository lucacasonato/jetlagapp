import Capacitor
import Foundation
import UserNotifications

/// `bridge.push` on iOS (05 §1.7, §7): permission, APNs registration, local
/// notifications and tap events. The web layer's `@jetlag/client` wraps this
/// plugin; the capabilities are in `NativeCapabilities`.
@objc(JetlagPushPlugin)
public class JetlagPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JetlagPushPlugin"
    /// Matches `PUSH_PLUGIN_NAME` in `@jetlag/client`.
    public let jsName = "JetlagPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "permissionStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scheduleLocal", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelLocal", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        let box = SendablePlugin(self)
        Task { @MainActor in PushCenter.shared.attach(box.value) }
    }

    /// `notifyListeners` for the push center.
    @MainActor func emit(_ event: String, _ data: [String: Any], retain: Bool = false) {
        notifyListeners(event, data: data, retainUntilConsumed: retain)
    }

    @objc func permissionStatus(_ call: CAPPluginCall) {
        let box = SendableCall(call)
        Task {
            let status = await JetlagPushPlugin.status()
            box.value.resolve(status)
        }
    }

    @objc func register(_ call: CAPPluginCall) {
        let box = SendableCall(call)
        Task {
            let center = UNUserNotificationCenter.current()
            do {
                var options: UNAuthorizationOptions = [.alert, .sound, .badge]
                #if DEBUG
                // Simulator checks have nobody to tap "Allow": launching with
                // `-jetlagProvisionalPush YES` asks for quiet delivery, which
                // iOS grants without a prompt.
                if UserDefaults.standard.bool(forKey: "jetlagProvisionalPush") { options.insert(.provisional) }
                #endif
                let granted = try await center.requestAuthorization(options: options)
                guard granted else {
                    box.value.reject("notification permission not granted", "permissionDenied")
                    return
                }
            } catch {
                box.value.reject("could not ask for notification permission", "failed")
                return
            }
            await MainActor.run {
                PushCenter.shared.register { result in
                    switch result {
                    case .success(let token):
                        box.value.resolve(PushCenter.registration(token: token))
                    case .failure:
                        box.value.reject("could not register for push", "failed")
                    }
                }
            }
        }
    }

    @objc func scheduleLocal(_ call: CAPPluginCall) {
        let box = SendableCall(call)
        Task {
            do {
                let raw = box.value.getArray("notifications") ?? []
                let data = try JSONSerialization.data(withJSONObject: raw)
                let notifications = try JSONDecoder().decode([LocalNotification].self, from: data)
                try await LocalNotifications.schedule(notifications)
                box.value.resolve()
            } catch {
                box.value.reject("invalid local notifications", "failed")
            }
        }
    }

    @objc func cancelLocal(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids") ?? []).compactMap { $0 as? String }
        LocalNotifications.cancel(ids: ids)
        call.resolve()
    }

    private static func status() async -> [String: Any] {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        let authorization: String
        switch settings.authorizationStatus {
        case .notDetermined: authorization = "notDetermined"
        case .denied: authorization = "denied"
        default: authorization = "granted"
        }
        return [
            "authorization": authorization,
            "timeSensitive": settings.timeSensitiveSetting == .enabled,
        ]
    }
}

/// Capacitor hands plugin calls and plugins around on its own queues.
private struct SendableCall: @unchecked Sendable {
    let value: CAPPluginCall
    init(_ value: CAPPluginCall) { self.value = value }
}

private struct SendablePlugin: @unchecked Sendable {
    let value: JetlagPushPlugin
    init(_ value: JetlagPushPlugin) { self.value = value }
}
