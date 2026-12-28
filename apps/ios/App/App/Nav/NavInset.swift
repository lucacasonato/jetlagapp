import Foundation
import WebKit

/// The bottom inset the native tab bar takes (04 §3.5 rule 2), as the CSS
/// variables `--wp-inset-bottom` and `--wp-inset-duration` on `<html>`.
enum NavInset {
    /// JavaScript that sets both variables. With `dispatch` it also fires a
    /// `navinset` event on `window`, for pages that animate in script.
    /// `easing` is the bar's own (ease-in-out), or the keyboard's when the
    /// keyboard covers or uncovers the bar.
    static func script(
        inset: CGFloat, duration: TimeInterval, easing: String = "ease-in-out", dispatch: Bool
    ) -> String {
        let event = dispatch
            ? "window.dispatchEvent(new CustomEvent('navinset',{detail:{bottom:\(inset),duration:\(duration)}}));"
            : ""
        // At document start `<html>` may not exist yet: wait for it.
        return """
        (function(){\
        function apply(){var r=document.documentElement;if(!r)return false;\
        r.style.setProperty('--wp-inset-duration','\(duration)s');\
        r.style.setProperty('--wp-inset-easing','\(easing)');\
        r.style.setProperty('--wp-inset-bottom','\(inset)px');\
        \(event)return true;}\
        if(!apply()){new MutationObserver(function(_,o){if(apply())o.disconnect();}).observe(document,{childList:true});}\
        })();
        """
    }
}

/// The height of the on-screen keyboard over the web view, as the CSS
/// variables `--wp-keyboard-inset` and `--wp-keyboard-duration` on `<html>`.
/// The web view neither resizes nor scrolls for the keyboard (`ScrollLock`):
/// the page lays out above it with this inset.
enum KeyboardInset {
    /// JavaScript that sets both variables. With `dispatch` it also fires a
    /// `keyboardinset` event on `window`.
    /// The keyboard's own animation curve (7) as CSS: the page's padding then
    /// moves with the keyboard's edge, with no easing of its own on top.
    static let keyboardEasing = "cubic-bezier(0.17,0.59,0.4,0.77)"

    static func script(
        inset: CGFloat, duration: TimeInterval, easing: String = keyboardEasing, dispatch: Bool
    ) -> String {
        let event = dispatch
            ? "window.dispatchEvent(new CustomEvent('keyboardinset',{detail:{bottom:\(inset),duration:\(duration)}}));"
            : ""
        // A snap is laid out at once: a change that follows before the next
        // frame (the AutoFill bar, a few milliseconds behind the keyboard)
        // then moves on from the snapped place, not from where it started.
        let commit = duration == 0 ? "void r.offsetHeight;" : ""
        return """
        (function(){\
        function apply(){var r=document.documentElement;if(!r)return false;\
        r.style.setProperty('--wp-keyboard-duration','\(duration)s');\
        r.style.setProperty('--wp-keyboard-easing','\(easing)');\
        r.style.setProperty('--wp-keyboard-inset','\(inset)px');\
        \(commit)\(event)return true;}\
        if(!apply()){new MutationObserver(function(_,o){if(apply())o.disconnect();}).observe(document,{childList:true});}\
        })();
        """
    }

    /// Runs at document start: no keyboard yet, and the page learns that the
    /// shell reports it, so it does not measure the visual viewport itself.
    static var userScript: WKUserScript {
        WKUserScript(
            source: script(inset: 0, duration: 0, dispatch: false),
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
