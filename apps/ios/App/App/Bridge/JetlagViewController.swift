import Capacitor
import UIKit

/// Capacitor's view controller with the bridge plugins of this app registered.
class JetlagViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(JetlagBridgePlugin())
        bridge?.registerPluginInstance(JetlagPushPlugin())
    }
}
