import UIKit

/// The appearance setting (03 §2.5, P6) on the native side. The page sends it
/// with `appearance.set`; it is kept here too, because the page's own copy is
/// in web storage the shell cannot read before the first frame. The window's
/// style carries it to everything native: the status bar, the keyboard, the
/// tab bar and any navigation bar, dialogs and the background colour. With
/// `system` the window follows the system's setting as it changes.
@MainActor
enum Appearance {
    private static let key = "jl.appearance"

    /// The setting from the last time the page sent it. `system` until then.
    static var mode: AppearanceMode {
        UserDefaults.standard.string(forKey: key).flatMap(AppearanceMode.init(rawValue:)) ?? .system
    }

    static func style(for mode: AppearanceMode) -> UIUserInterfaceStyle {
        switch mode {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
    }

    /// Keeps the setting and applies it to every window of the app.
    static func set(_ mode: AppearanceMode) {
        UserDefaults.standard.set(mode.rawValue, forKey: key)
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows { apply(to: window) }
        }
    }

    /// Applies the kept setting to a window. Called before its first frame.
    /// Only the style: the scene has windows above the app's own (SwiftUI and
    /// UIKit overlays) that must stay transparent, so no background colour is
    /// set here. The shell's root view draws `appBackground` instead.
    static func apply(to window: UIWindow) {
        let style = style(for: mode)
        guard window.overrideUserInterfaceStyle != style else { return }
        window.overrideUserInterfaceStyle = style
        window.rootViewController?.setNeedsStatusBarAppearanceUpdate()
    }
}

extension UIColor {
    /// The page's background (`wp.sys.surface.base`), so nothing flashes a
    /// different colour before the page draws. Also the launch screen's.
    static let appBackground = UIColor(named: "AppBackground") ?? UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x14 / 255, green: 0x1D / 255, blue: 0x28 / 255, alpha: 1)
            : UIColor(red: 0xF0 / 255, green: 0xF0 / 255, blue: 0xF0 / 255, alpha: 1)
    }
}
