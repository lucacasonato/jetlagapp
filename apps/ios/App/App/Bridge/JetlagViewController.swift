import Capacitor
import UIKit
import WebKit

/// Capacitor's view controller with the bridge plugins of this app registered.
/// `NavChromeViewController` hosts it next to the native tab bar.
class JetlagViewController: CAPBridgeViewController {
    /// The container that owns the tab bar. Set before the view loads.
    nonisolated(unsafe) weak var chrome: NavChromeViewController?
    let insetStore = NavInsetStore()
    /// Records lost web content processes (05 §9.4). The web view holds its delegate weakly.
    private var contentObserver: WebContentObserver?
    private var scrollLock: ScrollLock?

    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        // Offline map packs (05 §4.6.6) have a scheme of their own: WebKit allows
        // one handler per scheme and Capacitor holds the one for `capacitor`.
        configuration.setURLSchemeHandler(PackSchemeHandler(), forURLScheme: PackSchemeHandler.scheme)
        // The user scripts go in `capacitorDidLoad`: Capacitor replaces this
        // configuration's content controller with its own after this returns.
        return configuration
    }

    override func capacitorDidLoad() {
        // The tab bar's and the keyboard's insets reach the page before its
        // first layout (04 §3.5), through the controller the web view really
        // uses. Before the first page load, which `viewDidLoad` starts.
        if let controller = webView?.configuration.userContentController {
            insetStore.install(in: controller)
            controller.addUserScript(KeyboardInset.userScript)
        }
        // The plugin finds `chrome` through the bridge's view controller.
        bridge?.registerPluginInstance(JetlagBridgePlugin())
        bridge?.registerPluginInstance(JetlagPushPlugin())
        if let webView, let handler = webView.navigationDelegate {
            let observer = WebContentObserver(wrapping: handler, startURL: { [weak self] in self?.bridge?.config.serverURL })
            contentObserver = observer
            webView.navigationDelegate = observer
        }
        if let webView {
            scrollLock = ScrollLock(webView.scrollView)
            // Until the page draws, the web view shows the page's background in
            // the chosen appearance, not white.
            webView.isOpaque = false
            webView.backgroundColor = .appBackground
            webView.scrollView.backgroundColor = .appBackground
            FormAccessoryBar.hide(in: webView)
        }
        #if DEBUG
        // UI tests: `-uiTestStartPath /rules/hiding` opens the app at a nested
        // route, as a deep link at launch would.
        if let path = UserDefaults.standard.string(forKey: "uiTestStartPath"),
            let base = bridge?.config.serverURL,
            let url = URL(string: path, relativeTo: base)
        {
            // After Capacitor's own first load, which `viewDidLoad` starts.
            DispatchQueue.main.async { [weak self] in self?.webView?.load(URLRequest(url: url)) }
        }
        #endif
    }
}

/// Keeps the web view's own scroll view at rest. The page never scrolls as a
/// whole (each screen scrolls its own body), but with the keyboard open WebKit
/// adds the keyboard's height to the scroll range and scrolls to reveal the
/// focused field, which pushes the page up under the status bar. Dragging is
/// off (`ios.scrollEnabled: false` in the Capacitor config); this undoes
/// WebKit's own scrolls as they are set, before anything is drawn.
@MainActor
final class ScrollLock {
    private var observation: NSKeyValueObservation?

    init(_ scrollView: UIScrollView) {
        scrollView.isScrollEnabled = false
        scrollView.contentInsetAdjustmentBehavior = .never
        observation = scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
            MainActor.assumeIsolated { Self.rest(scrollView) }
        }
        Self.rest(scrollView)
    }

    private static func rest(_ scrollView: UIScrollView) {
        let inset = scrollView.adjustedContentInset
        let rest = CGPoint(x: -inset.left, y: -inset.top)
        if scrollView.contentOffset != rest { scrollView.contentOffset = rest }
    }
}

/// WebKit's bar above the keyboard (previous, next, Done) is not drawn: a
/// field sits right on the keyboard, as in a native app. Its jobs are done
/// elsewhere: a tap outside the field, the field's own action (Send) or the
/// return key ends editing. The web view's content view answers no accessory
/// view; there is no public switch for it.
enum FormAccessoryBar {
    @MainActor
    static func hide(in webView: WKWebView) {
        guard let content = webView.scrollView.subviews.first(where: {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }) else { return }
        let base: AnyClass = type(of: content)
        let name = "\(NSStringFromClass(base))_JetlagNoAccessory"
        let subclass: AnyClass
        if let existing = NSClassFromString(name) {
            subclass = existing
        } else {
            guard let made = objc_allocateClassPair(base, name, 0),
                  let method = class_getInstanceMethod(UIResponder.self, #selector(getter: UIResponder.inputAccessoryView))
            else { return }
            let none: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
            class_addMethod(
                made, #selector(getter: UIResponder.inputAccessoryView),
                imp_implementationWithBlock(none), method_getTypeEncoding(method))
            objc_registerClassPair(made)
            subclass = made
        }
        object_setClass(content, subclass)
    }
}
