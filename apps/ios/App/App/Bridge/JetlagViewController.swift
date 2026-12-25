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

    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        // Offline map packs (05 §4.6.6) have a scheme of their own: WebKit allows
        // one handler per scheme and Capacitor holds the one for `capacitor`.
        configuration.setURLSchemeHandler(PackSchemeHandler(), forURLScheme: PackSchemeHandler.scheme)
        // The tab bar's inset reaches the page before its first layout (04 §3.5).
        insetStore.install(in: configuration.userContentController)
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
    }
}
