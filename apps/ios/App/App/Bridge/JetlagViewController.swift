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
        // The tab bar's inset reaches the page before its first layout (04 §3.5).
        insetStore.install(in: configuration.userContentController)
        configuration.userContentController.addUserScript(KeyboardInset.userScript)
        return configuration
    }

    override func capacitorDidLoad() {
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
        }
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
