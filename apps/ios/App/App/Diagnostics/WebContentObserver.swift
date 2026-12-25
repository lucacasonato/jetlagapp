import Foundation
import WebKit

/// Sits between the web view and Capacitor's navigation delegate (05 §9.4).
/// Capacitor already resets its bridge and reloads when the content process
/// terminates; this records it first, and records when the page is back.
/// Everything else goes to Capacitor's delegate untouched.
@MainActor
final class WebContentObserver: NSObject, WKNavigationDelegate {
    nonisolated(unsafe) private let inner: any WKNavigationDelegate
    private let log: WebViewCrashLog
    private let startURL: () -> URL?
    private let now: () -> Date
    private var awaitingPage = false

    /// - Parameter startURL: the page to open when the web view lost its URL and has nothing to reload.
    init(
        wrapping inner: any WKNavigationDelegate,
        log: WebViewCrashLog = DiagnosticsStores.webViewCrashes,
        startURL: @escaping () -> URL?,
        now: @escaping () -> Date = { Date() }
    ) {
        self.inner = inner
        self.log = log
        self.startURL = startURL
        self.now = now
    }

    // Methods this class doesn't implement are answered by Capacitor's delegate.
    nonisolated override func forwardingTarget(for selector: Selector!) -> Any? { inner }

    nonisolated override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || inner.responds(to: selector)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.recordTermination(at: now())
        awaitingPage = true
        inner.webViewWebContentProcessDidTerminate?(webView)
        if webView.url == nil, let url = startURL() {
            webView.load(URLRequest(url: url))
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if awaitingPage {
            awaitingPage = false
            log.recordRecovery(at: now())
        }
        inner.webView?(webView, didFinish: navigation)
    }
}

/// The logs of this app, one per process.
enum DiagnosticsStores {
    static let webViewCrashes = WebViewCrashLog()
}
