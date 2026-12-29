package dev.lcas.jetlagapp;

import android.content.res.Configuration;
import android.os.Bundle;
import androidx.activity.BackEventCompat;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;
import dev.lcas.jetlagapp.bridge.JetlagBridgePlugin;
import dev.lcas.jetlagapp.bridge.packs.PackStore;
import dev.lcas.jetlagapp.bridge.packs.PackWebViewClient;
import dev.lcas.jetlagapp.diagnostics.WebViewRecovery;
import dev.lcas.jetlagapp.push.JetlagPushPlugin;
import dev.lcas.jetlagapp.shell.WebInsetsPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins have to be registered before super.onCreate loads the bridge.
        registerPlugin(JetlagBridgePlugin.class);
        registerPlugin(JetlagPushPlugin.class);
        registerPlugin(WebInsetsPlugin.class);
        super.onCreate(savedInstanceState);
        // Serves offline map packs to the page (05 §4.6.6); everything else is Capacitor's.
        getBridge().setWebViewClient(new PackWebViewClient(getBridge(), new PackStore(this)));
        // After a lost render process (05 §9.4) the page goes back to where it was.
        String route = WebViewRecovery.INSTANCE.takeRoute();
        if (route != null && route.startsWith(getBridge().getLocalUrl())) {
            getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(route));
        }
        applyAppearance();
        webBack = new WebBackCallback();
        getOnBackPressedDispatcher().addCallback(this, webBack);
    }

    private WebBackCallback webBack;

    /**
     * The system bars and the web view's background in the current night mode. The
     * activity handles `uiMode` itself, so a change of the appearance setting (or of the
     * system's, under `system`) arrives here instead of recreating it.
     */
    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyAppearance();
    }

    private void applyAppearance() {
        // `auto` styles the bar icons from the configuration's night mode at the time of the call.
        EdgeToEdge.enable(this);
        int background = ContextCompat.getColor(this, R.color.app_background);
        getWindow().getDecorView().setBackgroundColor(background);
        if (getBridge() != null) getBridge().getWebView().setBackgroundColor(background);
    }

    /**
     * The page says whether it would take a back request (`nav.setBackHandled`). The
     * callback is on only then: with it off, the system handles back, and plays its
     * back-to-home animation at the root. Off until the page says otherwise.
     */
    public void setWebBackHandled(boolean handled) {
        if (webBack != null) webBack.setEnabled(handled);
    }

    private JetlagBridgePlugin bridgePlugin() {
        PluginHandle handle = getBridge().getPlugin("JetlagBridge");
        return handle == null ? null : (JetlagBridgePlugin) handle.getInstance();
    }

    /**
     * Back goes to the web router (05 §1.4): the three-button back as one event, the
     * predictive gesture (API 34+, or 33 with the developer option) as progress,
     * commit and cancel. Registered after Capacitor's own callback, so it runs first.
     * The callback is disabled until the page reports that it would take back
     * (`setWebBackHandled`), so before it starts, with a page without the bridge, and
     * at the root of the app the system does what it always did.
     */
    private class WebBackCallback extends OnBackPressedCallback {
        private boolean gesture = false;

        WebBackCallback() {
            super(false);
        }

        private JetlagBridgePlugin listening() {
            JetlagBridgePlugin plugin = bridgePlugin();
            return plugin != null && plugin.hasBackListener() ? plugin : null;
        }

        private static String edge(BackEventCompat event) {
            return event.getSwipeEdge() == BackEventCompat.EDGE_RIGHT ? "right" : "left";
        }

        @Override
        public void handleOnBackStarted(@NonNull BackEventCompat event) {
            JetlagBridgePlugin plugin = listening();
            gesture = plugin != null;
            if (plugin != null) plugin.emitBackProgress(0f, edge(event));
        }

        @Override
        public void handleOnBackProgressed(@NonNull BackEventCompat event) {
            JetlagBridgePlugin plugin = listening();
            if (gesture && plugin != null) plugin.emitBackProgress(event.getProgress(), edge(event));
        }

        @Override
        public void handleOnBackCancelled() {
            JetlagBridgePlugin plugin = listening();
            if (gesture && plugin != null) plugin.emitBackCancel();
            gesture = false;
        }

        @Override
        public void handleOnBackPressed() {
            JetlagBridgePlugin plugin = listening();
            boolean wasGesture = gesture;
            gesture = false;
            if (plugin == null) {
                // Not ours: let the callbacks below (Capacitor's) take it.
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            } else if (wasGesture) {
                plugin.emitBackCommit();
            } else {
                plugin.emitBack();
            }
        }
    }
}
