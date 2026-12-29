package dev.lcas.jetlagapp.shell

import android.webkit.WebView
import com.getcapacitor.Plugin
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Installs [WebInsets] when the bridge loads its plugins, which is before it
 * loads the first page. No methods: the page only reads CSS variables.
 * Capacitor's own `SystemBars` insets handling is off (`capacitor.config.ts`).
 */
@CapacitorPlugin(name = "WebInsets")
class WebInsetsPlugin : Plugin() {
    override fun load() {
        val insets = WebInsets(activity, bridge.webView, bridge.localUrl) { script ->
            bridge.executeOnMainThread { bridge.webView.evaluateJavascript(script, null) }
        }
        insets.install()
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageCommitVisible(view: WebView, url: String) {
                insets.republish()
            }
        })
    }
}
