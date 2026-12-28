package dev.lcas.jetlagapp

import android.app.Application
import dev.lcas.jetlagapp.bridge.device.Appearance
import dev.lcas.jetlagapp.bridge.location.AppForeground
import dev.lcas.jetlagapp.diagnostics.CrashReporter
import dev.lcas.jetlagapp.diagnostics.SessionEnds

class JetlagApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Before anything else can crash (05 §9.4). It also queues the upload of
        // reports from earlier runs, which happens before the web view loads.
        CrashReporter.install(this)
        // How the previous session ended, for `diagnostics.lastSessionEnd`.
        SessionEnds.start(this)
        registerActivityLifecycleCallbacks(AppForeground)
        // The kept appearance setting, before the first activity draws.
        Appearance.applyStored(this)
    }
}
