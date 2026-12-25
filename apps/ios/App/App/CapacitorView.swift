import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    /// The web view with the native tab bar over it (05 §1.4).
    public func makeUIViewController(context: Context) -> UIViewController {
        NavChromeViewController()
    }

    public func updateUIViewController(_ vc: UIViewController, context: Context) {}
}
