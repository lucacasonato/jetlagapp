import Capacitor
import Foundation

/// `bridge.diagnostics` on iOS (05 §9.4). Both answers were recorded natively:
/// the session end when the app launched, the lost web view processes as they
/// happened.
extension JetlagBridgePlugin {
    @objc func diagnosticsLastSessionEnd(_ call: CAPPluginCall) {
        do {
            call.resolve(try SessionTracker.shared.recorder.lastSessionEnd.jsObject())
        } catch {
            call.reject("session end unavailable", "failed", error)
        }
    }

    @objc func diagnosticsWebViewCrashes(_ call: CAPPluginCall) {
        call.resolve(["count": DiagnosticsStores.webViewCrashes.count])
    }
}
