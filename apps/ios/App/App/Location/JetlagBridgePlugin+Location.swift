import Capacitor
import Foundation

/// `bridge.location` and `bridge.liveActivity` (05 §8.1). The work is in
/// `LocationRunSession` and `RunActivityController`; these are the calls.
extension JetlagBridgePlugin {
    // MARK: Location

    @objc func locationPermissionStatus(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            do {
                boxed.value.resolve(try LocationPermissions.shared.status().jsObject())
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func locationRequestPermission(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            do {
                boxed.value.resolve(try await LocationPermissions.shared.request().jsObject())
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func locationGetCurrent(_ call: CAPPluginCall) {
        let maxAgeMs = Int64(call.getInt("maxAgeMs") ?? 0)
        let boxed = Box(value: call)
        Task {
            do {
                boxed.value.resolve(try await ForegroundLocation.shared.current(maxAgeMs: maxAgeMs).jsObject())
            } catch {
                boxed.value.reject(locationError(error))
            }
        }
    }

    @objc func locationStartWatch(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task {
            do {
                try await ForegroundLocation.shared.startWatch()
                boxed.value.resolve()
            } catch {
                boxed.value.reject(locationError(error))
            }
        }
    }

    @objc func locationStopWatch(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task {
            await ForegroundLocation.shared.stopWatch()
            boxed.value.resolve()
        }
    }

    @objc func locationStartSession(_ call: CAPPluginCall) {
        guard let config = decoded(LocationSessionConfig.self, key: "config", call) else { return }
        let boxed = Box(value: call)
        Task {
            do {
                try await LocationRunSession.shared.start(config)
                boxed.value.resolve()
            } catch {
                boxed.value.reject(locationError(error))
            }
        }
    }

    @objc func locationUpdateSession(_ call: CAPPluginCall) {
        guard let patch = decoded(LocationSessionConfigPatch.self, key: "patch", call) else { return }
        let boxed = Box(value: call)
        Task {
            do {
                try await LocationRunSession.shared.update(patch)
                boxed.value.resolve()
            } catch {
                boxed.value.reject(locationError(error))
            }
        }
    }

    @objc func locationStopSession(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task {
            await LocationRunSession.shared.stop()
            boxed.value.resolve()
        }
    }

    @objc func locationGetStatus(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task {
            do {
                boxed.value.resolve(try await LocationRunSession.shared.status().jsObject())
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    /// The option `key` of `call` as a bridge type. Rejects the call and answers nil when it does not fit.
    private func decoded<T: Decodable>(_ type: T.Type, key: String, _ call: CAPPluginCall) -> T? {
        do { return try call.mediaDecode(type, key: key) } catch {
            call.reject(error)
            return nil
        }
    }

    /// Sends the shell's fixes to the web layer while it is alive.
    func connectLocation(_ emitter: PluginEmitter) {
        Task {
            await LocationRunSession.shared.setFixHandler { fix in
                guard let object = try? fix.jsObject() else { return }
                emitter.emit("locationFix", object)
            }
            await ForegroundLocation.shared.setFixHandler { fix in
                guard let object = try? fix.jsObject() else { return }
                emitter.emit("locationFix", object)
            }
            await LocationRunSession.shared.setStatusHandler { status in
                guard let object = try? status.jsObject() else { return }
                emitter.emit("locationStatus", object)
            }
        }
    }

    // MARK: Live Activity

    @objc func liveActivityStart(_ call: CAPPluginCall) {
        guard let state = decoded(GameActivityState.self, key: "state", call) else { return }
        let boxed = Box(value: call)
        Task { @MainActor in
            do {
                boxed.value.resolve(try await RunActivityController.shared.start(state).jsObject())
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func liveActivityUpdate(_ call: CAPPluginCall) {
        guard let state = decoded(GameActivityState.self, key: "state", call) else { return }
        guard let id = call.getString("activityId") else { return call.reject("activityId missing", "failed") }
        let boxed = Box(value: call)
        Task { @MainActor in
            do {
                try await RunActivityController.shared.update(activityId: id, state)
                boxed.value.resolve()
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func liveActivityEnd(_ call: CAPPluginCall) {
        guard let id = call.getString("activityId") else { return call.reject("activityId missing", "failed") }
        let boxed = Box(value: call)
        Task { @MainActor in
            await RunActivityController.shared.end(activityId: id)
            boxed.value.resolve()
        }
    }
}

/// The error a session call rejects with: a bridge error code and a short message, never the config.
private func locationError(_ error: Error) -> MediaError {
    switch error {
    case LocationRunSession.SessionError.permission, ForegroundLocation.LocationError.permission:
        .permissionDenied("location is not allowed")
    case ForegroundLocation.LocationError.unavailable: .failed("no position found")
    case LocationRunSession.SessionError.badConfig(let reason): .failed(reason)
    default: .failed("location session failed")
    }
}
