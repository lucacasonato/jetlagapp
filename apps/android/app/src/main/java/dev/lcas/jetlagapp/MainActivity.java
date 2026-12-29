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
     * The page says whether it would take a back request (`nav.setBackHandled`).
     * When it would not, the shell leaves by itself (`moveTaskToBack`), without
     * asking the page. Off until the page says otherwise.
     */
    public void setWebBackHandled(boolean handled) {
        if (webBack != null) webBack.webTakesBack = handled;
    }

    private JetlagBridgePlugin bridgePlugin() {
        PluginHandle handle = getBridge().getPlugin("JetlagBridge");
        return handle == null ? null : (JetlagBridgePlugin) handle.getInstance();
    }

    /**
     * Back is the shell's, always: the callback is never off. The system's own
     * handling of back at the root of a `singleTask` launcher activity finishes
     * it, and the page, the route and what is typed are gone when the app opens
     * again. So the shell decides what happens to every back request:
     *
     * - The page takes it (`setWebBackHandled(true)`: an open overlay, a screen
     *   that goes back, a tab bar that goes to its first tab). The shell sends it
     *   as one event (three-button back), or as progress, commit and cancel
     *   (the predictive gesture, API 34+, or 33 with the developer option). The
     *   page answers by going back, or by calling `exitApp` when nothing took it.
     * - The page would not take it, does not listen yet, or is gone (a lost
     *   render process): the shell moves the task to the background, as Home
     *   does. The activity stays, and so does the page in it.
     */
    private class WebBackCallback extends OnBackPressedCallback {
        private boolean gesture = false;
        /** The page said it would take a back request now. */
        boolean webTakesBack = false;

        WebBackCallback() {
            super(true);
        }

        private JetlagBridgePlugin listening() {
            JetlagBridgePlugin plugin = bridgePlugin();
            return plugin != null && webTakesBack && plugin.hasBackListener() ? plugin : null;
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
            JetlagBridgePlugin plugin = bridgePlugin();
            if (gesture && plugin != null) plugin.emitBackCancel();
            gesture = false;
        }

        @Override
        public void handleOnBackPressed() {
            boolean wasGesture = gesture;
            gesture = false;
            // A gesture the page started is the page's to finish, whatever it says now.
            JetlagBridgePlugin plugin = wasGesture ? bridgePlugin() : listening();
            if (plugin == null || !plugin.hasBackListener()) {
                moveTaskToBack(true);
            } else if (wasGesture) {
                plugin.emitBackCommit();
            } else {
                plugin.emitBack();
            }
        }
    }
}
