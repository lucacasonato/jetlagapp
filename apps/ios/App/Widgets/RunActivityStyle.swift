import SwiftUI

/// Colours and text of the run Live Activity. The colours are the reference
/// palette of `packages/tokens` (ink, orange, blue, green, amber), in the dark
/// variant: the Lock Screen card is always dark, so its text reads on any wallpaper.
enum RunStyle {
    static let background = Color(hex: 0x18232F)  // ink.900
    static let primary = Color.white
    static let secondary = Color(hex: 0xC9CFD7)  // ink.300
    static let hairline = Color(hex: 0x3C4A5C)  // ink.700
    static let onAccent = Color(hex: 0x18232F)  // ink.900
    static let sharing = Color(hex: 0x86C65E)  // green.300
    static let attention = Color(hex: 0xFFD066)  // amber.300

    static func accent(_ role: RunActivityAttributes.ContentState.Role) -> Color {
        switch role {
        case .hider: Color(hex: 0xFF9A5C)  // orange.300
        case .seeker: Color(hex: 0x8AB4FF)  // blue.300
        }
    }

    /// Each role has its own glyph, so colour never carries the role alone.
    static func glyph(_ role: RunActivityAttributes.ContentState.Role) -> String {
        switch role {
        case .hider: "eye.slash.fill"
        case .seeker: "binoculars.fill"
        }
    }

    static func sharingGlyph(_ sharing: RunActivityAttributes.ContentState.Sharing) -> String {
        switch sharing {
        case .sharing: "location.fill"
        case .stopped: "exclamationmark.triangle.fill"
        case .off: "location.slash.fill"
        }
    }

    static func sharingColor(_ sharing: RunActivityAttributes.ContentState.Sharing) -> Color {
        sharing == .sharing ? Self.sharing : attention
    }
}

/// Text from the generated `Localizable.xcstrings` (05 §15.4). Keys are the
/// message ids of `messages/en/native.json`; the bundle returns the key for a
/// string it does not have, and then there is no text to show.
enum RunText {
    static func message(_ key: String) -> String? {
        let text = Bundle.main.localizedString(forKey: key, value: nil, table: nil)
        return text == key ? nil : text
    }

    static func role(_ role: RunActivityAttributes.ContentState.Role) -> String {
        message("native.liveActivity.role.\(role.rawValue)") ?? ""
    }

    static func phase(_ phase: RunActivityAttributes.ContentState.Phase) -> String {
        message("native.liveActivity.phase.\(phase.rawValue)") ?? ""
    }

    static func sharing(_ sharing: RunActivityAttributes.ContentState.Sharing) -> String {
        message("native.liveActivity.sharing.\(sharing.rawValue)") ?? ""
    }

    static func clock(_ direction: RunActivityAttributes.ContentState.Clock.Direction) -> String {
        message("native.liveActivity.clock.\(direction.rawValue == "up" ? "up" : "down")") ?? ""
    }

    static var resume: String { message("native.liveActivity.resume") ?? "" }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255,
            blue: Double(hex & 0xff) / 255
        )
    }
}
