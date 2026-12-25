import Capacitor
import UIKit

/// `bridge.nav`, `bridge.ui` and `bridge.share` on iOS (05 §1.4, §1.7). The
/// tab bar is `NavChromeViewController`; the dialogs are in `NativeDialogs`.
/// Back events are Android's: iOS goes back with the web edge swipe.
extension JetlagBridgePlugin {
    /// Wires the tab bar's taps to events. Called from `load()`.
    func connectChrome() {
        let emitter = PluginEmitter(plugin: self)
        let chrome = self.chrome
        Task { @MainActor in
            chrome?.onTabSelect = { id in emitter.emit("navTabSelect", ["id": id]) }
            chrome?.onTabReselect = { id in emitter.emit("navTabReselect", ["id": id]) }
        }
    }

    // MARK: Tabs

    @objc func navSetTabs(_ call: CAPPluginCall) {
        let tabs: [NativeTab]
        do { tabs = try call.mediaDecode([NativeTab].self, key: "tabs") } catch { return call.reject(error) }
        onChrome(call) { chrome in chrome.setTabs(tabs) }
    }

    @objc func navSelect(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("missing id", "failed") }
        onChrome(call) { chrome in chrome.select(id: id) }
    }

    @objc func navSetTabBarHidden(_ call: CAPPluginCall) {
        guard let hidden = call.getBool("hidden") else { return call.reject("missing hidden", "failed") }
        onChrome(call) { chrome in chrome.setBarHidden(hidden) }
    }

    private func onChrome(_ call: CAPPluginCall, _ body: @escaping @MainActor (NavChromeViewController) -> Void) {
        let boxed = Box(value: call)
        let chrome = self.chrome
        Task { @MainActor in
            guard let chrome else { return boxed.value.reject("no tab bar", "unsupported") }
            body(chrome)
            boxed.value.resolve()
        }
    }

    // MARK: Dialogs

    @objc func uiAlert(_ call: CAPPluginCall) {
        let alert: NativeAlert
        do { alert = try call.mediaDecode(NativeAlert.self, key: "alert") } catch { return call.reject(error) }
        present(call) { chrome in
            ["id": await NativeDialogs.alert(alert, from: chrome.presenter)]
        }
    }

    @objc func uiActionSheet(_ call: CAPPluginCall) {
        let options: ActionSheetOptions
        do { options = try call.mediaDecode(ActionSheetOptions.self, key: "options") } catch { return call.reject(error) }
        present(call) { chrome in
            ["index": await NativeDialogs.actionSheet(options, from: chrome.presenter) as Any? ?? NSNull()]
        }
    }

    @objc func uiMenu(_ call: CAPPluginCall) {
        let options: MenuOptions
        do { options = try call.mediaDecode(MenuOptions.self, key: "options") } catch { return call.reject(error) }
        present(call) { chrome in
            ["id": await NativeDialogs.menu(options, in: chrome.content.view) as Any? ?? NSNull()]
        }
    }

    @objc func uiPickDateTime(_ call: CAPPluginCall) {
        let options: PickDateTimeOptions
        do { options = try call.mediaDecode(PickDateTimeOptions.self, key: "options") } catch { return call.reject(error) }
        present(call) { chrome in
            ["value": await NativeDialogs.pickDateTime(options, from: chrome.presenter) as Any? ?? NSNull()]
        }
    }

    @objc func uiOpenSettings(_ call: CAPPluginCall) {
        guard let raw = call.getString("kind"), let kind = SettingsKind(rawValue: raw) else {
            return call.reject("unknown settings kind", "failed")
        }
        let boxed = Box(value: call)
        Task { @MainActor in
            NativeDialogs.openSettings(kind)
            boxed.value.resolve()
        }
    }

    @objc func shareShare(_ call: CAPPluginCall) {
        let payload: SharePayload
        do { payload = try call.mediaDecode(SharePayload.self, key: "payload") } catch { return call.reject(error) }
        present(call) { chrome in
            ["completed": await NativeDialogs.share(payload, from: chrome.presenter)]
        }
    }

    /// Runs a presentation on the main actor, over whatever is on top, and
    /// resolves the call with its answer.
    private func present(
        _ call: CAPPluginCall,
        _ body: @escaping @MainActor (NavChromeViewController) async -> [String: Any]
    ) {
        let boxed = Box(value: call)
        let chrome = self.chrome
        Task { @MainActor in
            guard let chrome else { return boxed.value.reject("no view", "unsupported") }
            boxed.value.resolve(await body(chrome))
        }
    }
}

extension NavChromeViewController {
    /// The view controller to present from: the one on top of the chain.
    var presenter: UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}
