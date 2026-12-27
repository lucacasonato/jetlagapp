import Foundation
import UIKit
import WebKit

/// The bottom inset the native tab bar takes (04 §3.5 rule 2), as the CSS
/// variables `--wp-inset-bottom` and `--wp-inset-duration` on `<html>`.
enum NavInset {
    /// JavaScript that sets both variables. With `dispatch` it also fires a
    /// `navinset` event on `window`, for pages that animate in script.
    static func script(inset: CGFloat, duration: TimeInterval, dispatch: Bool) -> String {
        let event = dispatch
            ? "window.dispatchEvent(new CustomEvent('navinset',{detail:{bottom:\(inset),duration:\(duration)}}));"
            : ""
        // At document start `<html>` may not exist yet: wait for it.
        return """
        (function(){\
        function apply(){var r=document.documentElement;if(!r)return false;\
        r.style.setProperty('--wp-inset-duration','\(duration)s');\
        r.style.setProperty('--wp-inset-bottom','\(inset)px');\
        \(event)return true;}\
        if(!apply()){new MutationObserver(function(_,o){if(apply())o.disconnect();}).observe(document,{childList:true});}\
        })();
        """
    }
}

/// The height of the on-screen keyboard over the web view, as CSS variables on
/// `<html>`: `--wp-keyboard-inset`, the keyboard's own animation as
/// `--wp-keyboard-duration` and `--wp-keyboard-easing`, and
/// `--wp-keyboard-expected`, the height it had when it last opened. The web
/// view neither resizes nor scrolls for the keyboard (`ScrollLock`): the page
/// lays out above it with this inset. Because this script reaches the page a
/// little after the keyboard starts to move (longer while the page is busy),
/// the page also moves on its own when a field takes focus, to the expected
/// height (`watchKeyboardInset`).
enum KeyboardInset {
    private static let expectedKey = "dev.lcas.jetlagapp.keyboard.expected"
    private static let durationKey = "dev.lcas.jetlagapp.keyboard.duration"

    /// JavaScript that sets the variables. With `dispatch` it also fires a
    /// `keyboardinset` event on `window`.
    static func script(
        inset: CGFloat, expected: CGFloat, duration: TimeInterval, easing: String, dispatch: Bool
    ) -> String {
        let event = dispatch
            ? "window.dispatchEvent(new CustomEvent('keyboardinset',{detail:{bottom:\(inset),duration:\(duration)}}));"
            : ""
        return """
        (function(){\
        function apply(){var r=document.documentElement;if(!r)return false;\
        r.style.setProperty('--wp-keyboard-duration','\(duration)s');\
        r.style.setProperty('--wp-keyboard-easing','\(easing)');\
        r.style.setProperty('--wp-keyboard-expected','\(expected)px');\
        r.style.setProperty('--wp-keyboard-inset','\(inset)px');\
        \(event)return true;}\
        if(!apply()){new MutationObserver(function(_,o){if(apply())o.disconnect();}).observe(document,{childList:true});}\
        })();
        """
    }

    /// The CSS timing function closest to a keyboard animation curve. The
    /// keyboard's own curve (7) is a spring that starts fast.
    static func easing(curve: Int?) -> String {
        switch curve {
        case UIView.AnimationCurve.easeInOut.rawValue: return "ease-in-out"
        case UIView.AnimationCurve.easeIn.rawValue: return "ease-in"
        case UIView.AnimationCurve.easeOut.rawValue: return "ease-out"
        case UIView.AnimationCurve.linear.rawValue: return "linear"
        default: return "cubic-bezier(0.38, 0.7, 0.125, 1)"
        }
    }

    /// Remembers an open keyboard's height and duration for the next launch.
    static func remember(inset: CGFloat, duration: TimeInterval) {
        guard inset > 0 else { return }
        UserDefaults.standard.set(Double(inset), forKey: expectedKey)
        UserDefaults.standard.set(duration, forKey: durationKey)
    }

    /// The height the keyboard had when it last opened. Before it ever
    /// opened, a guess on the high side for a phone: a keyboard that turns out
    /// lower leaves the actions a little high for a moment, never under it.
    static var expected: CGFloat {
        let stored = UserDefaults.standard.double(forKey: expectedKey)
        return stored > 0 ? CGFloat(stored) : 460
    }

    static var rememberedDuration: TimeInterval {
        let stored = UserDefaults.standard.double(forKey: durationKey)
        return stored > 0 ? stored : 0.35
    }

    /// Runs at document start: no keyboard yet, and the page learns that the
    /// shell reports it, so it does not measure the visual viewport itself.
    static var userScript: WKUserScript {
        WKUserScript(
            source: script(
                inset: 0, expected: expected,
                duration: rememberedDuration, easing: easing(curve: 7), dispatch: false),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true)
    }
}

/// Keeps the last inset the shell published and puts it in front of every page
/// load as a user script at document start. A page that loads (or reloads
/// after a live update) therefore starts with the right padding and has no
/// layout jump when the native layout pass reports again.
@MainActor
final class NavInsetStore {
    private static let defaultsKey = "dev.lcas.jetlagapp.nav.lastInset"

    private weak var controller: WKUserContentController?
    private var script: WKUserScript?

    /// The inset published last, even in an earlier run of the app.
    private(set) var last: CGFloat = {
        CGFloat(UserDefaults.standard.double(forKey: NavInsetStore.defaultsKey))
    }()

    /// Adds the script to a web view configuration, before the web view exists.
    func install(in controller: WKUserContentController) {
        self.controller = controller
        replaceScript()
    }

    func remember(_ inset: CGFloat) {
        guard inset != last else { return }
        last = inset
        UserDefaults.standard.set(Double(inset), forKey: Self.defaultsKey)
        replaceScript()
    }

    /// WebKit can only remove all user scripts at once: put the others back.
    private func replaceScript() {
        guard let controller else { return }
        let others = controller.userScripts.filter { $0 !== script }
        let mine = WKUserScript(
            source: NavInset.script(inset: last, duration: 0, dispatch: false),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true)
        controller.removeAllUserScripts()
        for other in others { controller.addUserScript(other) }
        controller.addUserScript(mine)
        script = mine
    }
}
