import Capacitor
import Foundation

/// `bridge.packs` and `bridge.courier` (05 §4.6.4, §4.6.6). The work is in
/// `PackDownloader`, `PackSchemeHandler` and `Courier`; these are the calls.
extension JetlagBridgePlugin {
    // MARK: Packs

    @objc func downloadPack(_ call: CAPPluginCall) {
        let manifest: PackManifest
        do { manifest = try call.mediaDecode(PackManifest.self, key: "manifest") } catch { return call.reject(error) }
        let boxed = Box(value: call)
        Task {
            do {
                try await PackDownloader.shared.download(manifest: manifest)
                boxed.value.resolve()
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func packStatus(_ call: CAPPluginCall) {
        guard let id = call.getString("mapVersionId"), PackStore.isSafeName(id) else {
            return call.reject("bad map version id", "notFound")
        }
        do {
            call.resolve(try PackDownloader.shared.status(id: id).jsObject())
        } catch {
            call.reject(error)
        }
    }

    @objc func removePack(_ call: CAPPluginCall) {
        guard let id = call.getString("mapVersionId"), PackStore.isSafeName(id) else {
            return call.reject("bad map version id", "notFound")
        }
        let boxed = Box(value: call)
        Task {
            await PackDownloader.shared.remove(id: id)
            boxed.value.resolve()
        }
    }

    @objc func packBaseUrl(_ call: CAPPluginCall) {
        guard let id = call.getString("mapVersionId"), PackStore.isSafeName(id) else {
            return call.reject("bad map version id", "notFound")
        }
        call.resolve(["url": PackSchemeHandler.baseURL(for: id)])
    }

    @objc func packStorage(_ call: CAPPluginCall) {
        let store = PackStore.shared
        do {
            call.resolve(try PackStorage(used: store.usedBytes(), free: store.freeBytes()).jsObject())
        } catch {
            call.reject(error)
        }
    }

    // MARK: Courier

    @objc func courierEnqueue(_ call: CAPPluginCall) {
        let request: CourierRequest
        do { request = try call.mediaDecode(CourierRequest.self, key: "request") } catch { return call.reject(error) }
        do {
            try Courier.shared.enqueue(request)
            call.resolve()
        } catch {
            call.reject(error)
        }
    }

    @objc func courierStatus(_ call: CAPPluginCall) {
        guard let ids = call.getArray("ids", String.self) else { return call.reject("ids missing", "failed") }
        do {
            call.resolve(try CourierStatuses(statuses: Courier.shared.statuses(ids: ids)).jsObject())
        } catch {
            call.reject(error)
        }
    }
}

/// The courier's answer to `status`, as the web layer's schema expects it.
struct CourierStatuses: Encodable {
    var statuses: [CourierStatus]
}
