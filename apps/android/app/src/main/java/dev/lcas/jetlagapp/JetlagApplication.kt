package dev.lcas.jetlagapp

import android.app.Application
import dev.lcas.jetlagapp.diagnostics.CrashReporter

class JetlagApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Before anything else can crash (05 §9.4). It also queues the upload of
        // reports from earlier runs, which happens before the web view loads.
        CrashReporter.install(this)
    }
}
