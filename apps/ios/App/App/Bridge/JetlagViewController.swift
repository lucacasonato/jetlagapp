import Capacitor
import UIKit
import WebKit

/// Capacitor's view controller with the bridge plugins of this app registered.
class JetlagViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        // Offline map packs (05 §4.6.6) have a scheme of their own: WebKit allows
        // one handler per scheme and Capacitor holds the one for `capacitor`.
        configuration.setURLSchemeHandler(PackSchemeHandler(), forURLScheme: PackSchemeHandler.scheme)
        return configuration
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(JetlagBridgePlugin())
        bridge?.registerPluginInstance(JetlagPushPlugin())
    }
}
