// SPK-S5 spike code. Not production. Throw away or replace in NAT-03.
//
// A native UITabBar overlaid on the single WKWebView, driven by a minimal
// Capacitor plugin ("NavChrome": setTabs, select, setVisible, getMetrics,
// setInsetMode, plus "tabSelected" events back to JS).

import UIKit
import WebKit
@preconcurrency import Capacitor

// MARK: - Bridge view controller that registers the plugin

final class SpikeBridgeViewController: CAPBridgeViewController {
    weak var chrome: NavChromeContainerViewController?

    override func capacitorDidLoad() {
        let plugin = NavChromePlugin()
        plugin.chrome = chrome
        bridge?.registerPluginInstance(plugin)
        chrome?.plugin = plugin
    }
}

// MARK: - Container: web view full screen, tab bar overlaid

final class NavChromeContainerViewController: UIViewController, UITabBarDelegate {
    enum InsetMode: String { case css, safeArea }

    let content = SpikeBridgeViewController()
    let tabBar = UITabBar()
    weak var plugin: NavChromePlugin?

    private var itemIds: [String] = []
    private(set) var barVisible = true
    private(set) var keyboardCovering = false
    private(set) var insetMode: InsetMode = .css
    private var lastPublishedInset: CGFloat = -1

    override func viewDidLoad() {
        super.viewDidLoad()
        content.chrome = self
        addChild(content)
        content.view.frame = view.bounds
        content.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(content.view)
        content.didMove(toParent: self)

        tabBar.delegate = self
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(tabBar)
        NSLayoutConstraint.activate([
            tabBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        tabBar.isHidden = true

        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(keyboardWillChange(_:)),
                       name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardWillChange(_:)),
                       name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        publishInset(duration: 0)
    }

    // MARK: Tabs

    func setTabs(_ tabs: [(id: String, label: String, symbol: String, badge: String?)], selected: String?) {
        itemIds = tabs.map(\.id)
        tabBar.items = tabs.enumerated().map { index, tab in
            let item = UITabBarItem(title: tab.label, image: UIImage(systemName: tab.symbol), tag: index)
            item.badgeValue = tab.badge
            return item
        }
        select(id: selected ?? tabs.first?.id)
        tabBar.isHidden = !barVisible || tabs.isEmpty
        view.layoutIfNeeded()
        publishInset(duration: 0)
    }

    func select(id: String?) {
        guard let id, let index = itemIds.firstIndex(of: id), let items = tabBar.items else { return }
        tabBar.selectedItem = items[index]
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        plugin?.emitSelected(id: itemIds[item.tag])
    }

    // MARK: Visibility

    func setVisible(_ visible: Bool, animated: Bool) {
        guard visible != barVisible else { return }
        barVisible = visible
        let duration = animated ? 0.3 : 0
        if visible { tabBar.isHidden = tabBar.items?.isEmpty ?? true }
        // Publish before any layout pass, or viewDidLayoutSubviews publishes the new inset with no duration.
        // Slide the bar off the bottom edge and fade it, and tell the web side the new
        // inset in the same transaction so both use the same duration.
        let offset = tabBar.bounds.height + 8
        if visible {
            tabBar.transform = CGAffineTransform(translationX: 0, y: offset)
            tabBar.alpha = 0
        }
        publishInset(duration: duration)
        view.layoutIfNeeded()
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseInOut]) {
            self.tabBar.transform = visible ? .identity : CGAffineTransform(translationX: 0, y: offset)
            self.tabBar.alpha = visible ? 1 : 0
        } completion: { _ in
            if !self.barVisible { self.tabBar.isHidden = true }
        }
    }

    // MARK: Insets

    /// Space between the bar's top edge and the bottom of the container. This is what content
    /// must keep clear. It includes the home-indicator area.
    var barInset: CGFloat {
        guard barVisible, !tabBar.isHidden, !(tabBar.items?.isEmpty ?? true) else { return 0 }
        // Ignore the slide transform used while hiding and showing.
        return max(0, view.bounds.height - (tabBar.center.y - tabBar.bounds.height / 2))
    }

    var effectiveInset: CGFloat { keyboardCovering ? 0 : barInset }

    func setInsetMode(_ mode: InsetMode) {
        insetMode = mode
        lastPublishedInset = -1
        content.additionalSafeAreaInsets = .zero
        publishInset(duration: 0)
    }

    func publishInset(duration: TimeInterval) {
        let inset = effectiveInset
        guard inset != lastPublishedInset else { return }
        lastPublishedInset = inset
        switch insetMode {
        case .css:
            let js = """
            (function(){var s=document.documentElement.style;\
            s.setProperty('--wp-inset-duration','\(duration)s');\
            s.setProperty('--wp-inset-bottom','\(inset)px');\
            window.dispatchEvent(new CustomEvent('navinset',{detail:{bottom:\(inset),duration:\(duration),ts:Date.now()}}));})()
            """
            content.webView?.evaluateJavaScript(js, completionHandler: nil)
        case .safeArea:
            // Extra safe area on top of the home indicator, which the system already reserves.
            let extra = max(0, inset - view.safeAreaInsets.bottom)
            let apply = { self.content.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: extra, right: 0) }
            if duration > 0 {
                UIView.animate(withDuration: duration) { apply(); self.view.layoutIfNeeded() }
            } else {
                apply()
            }
        }
    }

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let frame = view.convert(end, from: nil)
        let hiding = note.name == UIResponder.keyboardWillHideNotification
        let covering = !hiding && frame.height > 0 && frame.intersects(tabBar.frame)
        guard covering != keyboardCovering else { return }
        keyboardCovering = covering
        var duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        if duration == 0 { duration = 0.25 }
        publishInset(duration: duration)
    }

    func metrics() -> [String: Any] {
        [
            "barInset": barInset,
            "effectiveInset": effectiveInset,
            "barVisible": barVisible,
            "keyboardCovering": keyboardCovering,
            "insetMode": insetMode.rawValue,
            "safeArea": [
                "top": view.safeAreaInsets.top, "bottom": view.safeAreaInsets.bottom,
                "left": view.safeAreaInsets.left, "right": view.safeAreaInsets.right,
            ],
            "barFrame": [
                "x": tabBar.frame.minX, "y": tabBar.frame.minY,
                "width": tabBar.frame.width, "height": tabBar.frame.height,
            ],
            "viewSize": ["width": view.bounds.width, "height": view.bounds.height],
        ]
    }
}

// MARK: - Plugin

@objc(NavChromePlugin)
final class NavChromePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NavChromePlugin"
    let jsName = "NavChrome"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setTabs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "select", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setInsetMode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getMetrics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "log", returnType: CAPPluginReturnPromise),
    ]

    weak var chrome: NavChromeContainerViewController?

    private func onMain(_ call: CAPPluginCall, _ body: @escaping @MainActor (NavChromeContainerViewController) -> [String: Any]) {
        nonisolated(unsafe) let call = call
        let chrome = self.chrome
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                guard let chrome else { call.reject("no chrome"); return }
                call.resolve(body(chrome))
            }
        }
    }

    @objc func setTabs(_ call: CAPPluginCall) {
        let raw = call.getArray("tabs", JSObject.self) ?? []
        let tabs = raw.map { t in
            (id: t["id"] as? String ?? "", label: t["label"] as? String ?? "",
             symbol: t["symbol"] as? String ?? "circle", badge: t["badge"] as? String)
        }
        let selected = call.getString("selected")
        onMain(call) { chrome in
            chrome.setTabs(tabs, selected: selected)
            return chrome.metrics()
        }
    }

    @objc func select(_ call: CAPPluginCall) {
        let id = call.getString("id")
        onMain(call) { chrome in
            chrome.select(id: id)
            return ["ts": Date().timeIntervalSince1970 * 1000]
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? true
        let animated = call.getBool("animated") ?? true
        onMain(call) { chrome in
            chrome.setVisible(visible, animated: animated)
            return chrome.metrics()
        }
    }

    @objc func setInsetMode(_ call: CAPPluginCall) {
        let mode = NavChromeContainerViewController.InsetMode(rawValue: call.getString("mode") ?? "css") ?? .css
        onMain(call) { chrome in
            chrome.setInsetMode(mode)
            return chrome.metrics()
        }
    }

    @objc func getMetrics(_ call: CAPPluginCall) {
        onMain(call) { chrome in
            var m = chrome.metrics()
            m["args"] = ProcessInfo.processInfo.arguments
            return m
        }
    }

    /// Spike only: lets the page write measurements to the system log (`SPK5 ...`).
    @objc func log(_ call: CAPPluginCall) {
        NSLog("SPK5 %@", call.getString("msg") ?? "")
        call.resolve()
    }

    func emitSelected(id: String) {
        notifyListeners("tabSelected", data: ["id": id, "ts": Date().timeIntervalSince1970 * 1000])
    }
}
