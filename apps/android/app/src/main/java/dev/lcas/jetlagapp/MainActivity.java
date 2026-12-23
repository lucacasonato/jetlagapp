package dev.lcas.jetlagapp;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import dev.lcas.jetlagapp.bridge.JetlagBridgePlugin;
import dev.lcas.jetlagapp.push.JetlagPushPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins have to be registered before super.onCreate loads the bridge.
        registerPlugin(JetlagBridgePlugin.class);
        registerPlugin(JetlagPushPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
