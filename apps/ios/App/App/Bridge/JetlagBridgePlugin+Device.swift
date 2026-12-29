import Capacitor
import UIKit

/// `bridge.haptics` and `bridge.appearance` on iOS. Both are fire and forget:
/// the call resolves at once and the work happens on the main thread.
extension JetlagBridgePlugin {
    @objc func hapticsImpact(_ call: CAPPluginCall) {
        let style = call.getString("style").flatMap(HapticImpactStyle.init(rawValue:)) ?? .medium
        let intensity: HapticIntensity? = call.getDouble("intensity").map { min(1, max(0, $0)) }
        call.resolve()
        Task { @MainActor in Haptics.impact(style, intensity: intensity) }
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

    /// One generator per style, kept so that taps in quick succession (a
    /// pattern of ticks) do not each wait for the Taptic Engine to wake.
    private static var impactGenerators: [HapticImpactStyle: UIImpactFeedbackGenerator] = [:]

    static func impact(_ style: HapticImpactStyle, intensity: HapticIntensity? = nil) {
        let generator = impactGenerators[style] ?? {
            let made = UIImpactFeedbackGenerator(style: {
                switch style {
                case .light: .light
                case .medium: .medium
                case .heavy: .heavy
                case .soft: .soft
                case .rigid: .rigid
                }
            }())
            impactGenerators[style] = made
            return made
        }()
        if let intensity {
            generator.impactOccurred(intensity: CGFloat(intensity))
        } else {
            generator.impactOccurred()
        }
        // Ticks come in patterns: stay ready for the next one.
        generator.prepare()
    }

    static func notify(_ kind: HapticNotifyKind) {
        notificationGenerator.notificationOccurred({
            switch kind {
            case .success: .success
            case .warning: .warning
            case .error: .error
            }
        }())
        notificationGenerator.prepare()
    }

    static func selection() {
        selectionGenerator.selectionChanged()
        // Ticks come in runs (a wheel, a segmented control): stay ready for the next one.
        selectionGenerator.prepare()
    }
}
