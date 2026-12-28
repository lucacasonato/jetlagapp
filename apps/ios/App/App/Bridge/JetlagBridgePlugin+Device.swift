import Capacitor
import UIKit

/// `bridge.haptics` and `bridge.appearance` on iOS. Both are fire and forget:
/// the call resolves at once and the work happens on the main thread.
extension JetlagBridgePlugin {
    @objc func hapticsImpact(_ call: CAPPluginCall) {
        let style = call.getString("style").flatMap(HapticImpactStyle.init(rawValue:)) ?? .medium
        call.resolve()
        Task { @MainActor in Haptics.impact(style) }
    }

    @objc func hapticsNotify(_ call: CAPPluginCall) {
        let kind = call.getString("kind").flatMap(HapticNotifyKind.init(rawValue:)) ?? .success
        call.resolve()
        Task { @MainActor in Haptics.notify(kind) }
    }

    @objc func hapticsSelection(_ call: CAPPluginCall) {
        call.resolve()
        Task { @MainActor in Haptics.selection() }
    }

    @objc func appearanceSet(_ call: CAPPluginCall) {
        guard let mode = call.getString("mode").flatMap(AppearanceMode.init(rawValue:)) else {
            return call.reject("invalid mode", "failed")
        }
        call.resolve()
        Task { @MainActor in Appearance.set(mode) }
    }
}

/// The system feedback generators. The simulator plays nothing.
@MainActor
enum Haptics {
    private static let selectionGenerator = UISelectionFeedbackGenerator()
    private static let notificationGenerator = UINotificationFeedbackGenerator()

    static func impact(_ style: HapticImpactStyle) {
        let generator = UIImpactFeedbackGenerator(style: {
            switch style {
            case .light: .light
            case .medium: .medium
            case .heavy: .heavy
            case .soft: .soft
            case .rigid: .rigid
            }
        }())
        generator.impactOccurred()
    }

    static func notify(_ kind: HapticNotifyKind) {
        notificationGenerator.notificationOccurred({
            switch kind {
            case .success: .success
            case .warning: .warning
            case .error: .error
            }
        }())
    }

    static func selection() {
        selectionGenerator.selectionChanged()
        // Ticks come in runs (a wheel, a segmented control): stay ready for the next one.
        selectionGenerator.prepare()
    }
}
