import Capacitor
import Foundation
import UIKit

/// A plugin call handed to a task. Capacitor resolves and rejects calls from
/// any thread.
private struct SendableCall: @unchecked Sendable {
    let call: CAPPluginCall
}

extension CAPPluginCall {
    /// The call's options as a generated bridge type.
    func mediaDecode<T: Decodable>(_ type: T.Type, key: String? = nil) throws -> T {
        let object: Any = key.map { options[$0] as Any } ?? options as Any
        guard JSONSerialization.isValidJSONObject(object) else { throw MediaError.failed("bad options") }
        let data = try JSONSerialization.data(withJSONObject: object)
        return try JSONDecoder().decode(type, from: data)
    }

    func reject(_ error: Error) {
        if let media = error as? MediaError {
            reject(media.message, media.code, error)
        } else if error is DecodingError {
            reject("invalid options", "failed", error)
        } else {
            reject(error.localizedDescription, "failed", error)
        }
    }
}

/// Carries a non-Sendable value into a task. The value is only used where
/// Capacitor allows it: calls are resolved from any thread.
struct Box<T>: @unchecked Sendable {
    let value: T
}

extension JetlagBridgePlugin {
    @objc func capturePhoto(_ call: CAPPluginCall) {
        let options: CapturePhotoOptions
        do { options = try call.mediaDecode(CapturePhotoOptions.self) } catch { return call.reject(error) }
        run(call) { service, presenter in
            try await service.capturePhoto(maxEdge: Int(options.maxEdge), quality: options.quality, presenter: presenter).jsObject()
        }
    }

    @objc func captureVideo(_ call: CAPPluginCall) {
        let options: CaptureVideoOptions
        do { options = try call.mediaDecode(CaptureVideoOptions.self) } catch { return call.reject(error) }
        guard let seconds = MediaStripper.seconds(fromISO: options.maxDuration) else {
            return call.reject(MediaError.failed("bad duration"))
        }
        run(call) { service, presenter in
            try await service.captureVideo(maxDuration: seconds, maxEdge: Int(options.maxEdge), presenter: presenter).jsObject()
        }
    }

    @objc func pickMediaFromLibrary(_ call: CAPPluginCall) {
        let options: PickFromLibraryOptions
        do { options = try call.mediaDecode(PickFromLibraryOptions.self) } catch { return call.reject(error) }
        run(call) { service, presenter in
            let files = try await service.pickFromLibrary(
                kinds: options.kinds, multiple: options.multiple,
                maxEdge: Int(options.maxEdge), quality: options.quality, presenter: presenter
            )
            return ["files": try files.map { try $0.jsObject() as JSValue }]
        }
    }

    @objc func recordAudio(_ call: CAPPluginCall) {
        let options: RecordAudioOptions
        do { options = try call.mediaDecode(RecordAudioOptions.self) } catch { return call.reject(error) }
        guard let seconds = MediaStripper.seconds(fromISO: options.maxDuration) else {
            return call.reject(MediaError.failed("bad duration"))
        }
        run(call) { service, _ in
            try await service.recordAudio(maxDuration: seconds).jsObject()
        }
    }

    @objc func stopAudio(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            MediaCaptureService.shared.stopAudio()
            boxed.value.resolve()
        }
    }

    @objc func pauseAudio(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            MediaCaptureService.shared.pauseAudio()
            boxed.value.resolve()
        }
    }

    @objc func resumeAudio(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            MediaCaptureService.shared.resumeAudio()
            boxed.value.resolve()
        }
    }

    @objc func cancelAudio(_ call: CAPPluginCall) {
        let boxed = Box(value: call)
        Task { @MainActor in
            MediaCaptureService.shared.cancelAudio()
            boxed.value.resolve()
        }
    }

    @objc func uploadMedia(_ call: CAPPluginCall) {
        let file: MediaFile
        let plan: MultipartPlan
        do {
            file = try call.mediaDecode(MediaFile.self, key: "file")
            plan = try call.mediaDecode(MultipartPlan.self, key: "plan")
        } catch {
            return call.reject(error)
        }
        let boxed = Box(value: call)
        Task {
            do {
                try await MediaUploader.shared.upload(file: file, plan: plan)
                boxed.value.resolve()
            } catch {
                boxed.value.reject(error)
            }
        }
    }

    @objc func mediaUploadStatus(_ call: CAPPluginCall) {
        guard let mediaId = call.getString("mediaId") else { return call.reject("mediaId missing", "failed") }
        do {
            call.resolve(try MediaUploader.shared.status(mediaId: mediaId).jsObject())
        } catch {
            call.reject(error)
        }
    }

    @objc func discardMedia(_ call: CAPPluginCall) {
        guard let fileId = call.getString("fileId") else { return call.reject("fileId missing", "failed") }
        let boxed = Box(value: call)
        Task {
            await MediaUploader.shared.discard(fileId: fileId)
            boxed.value.resolve()
        }
    }

    /// The web view's address of a local file, so the sender sees and hears
    /// their own message before it is uploaded. Capacitor serves it from
    /// `capacitor://localhost/_capacitor_file_/…`, the page's own origin.
    @objc func mediaLocalUrl(_ call: CAPPluginCall) {
        guard let fileId = call.getString("fileId"), MediaLibrary.isSafeId(fileId) else {
            return call.reject("fileId missing", "failed")
        }
        do {
            let file = try MediaLibrary.shared.existingMainURL(for: fileId)
            guard let url = bridge?.portablePath(fromLocalURL: file) else {
                return call.reject("no web view", "failed")
            }
            call.resolve(["url": url.absoluteString])
        } catch {
            call.reject(error)
        }
    }

    /// Runs a capture on the main actor and answers the call. Long calls are
    /// saved so Capacitor keeps them while a camera screen is up.
    private func run(
        _ call: CAPPluginCall,
        _ work: @escaping @MainActor (MediaCaptureService, UIViewController?) async throws -> JSObject
    ) {
        bridge?.saveCall(call)
        let boxed = Box(value: (call, self))
        Task { @MainActor in
            let (call, plugin) = boxed.value
            do {
                let result = try await work(MediaCaptureService.shared, plugin.bridge?.viewController)
                call.resolve(result)
            } catch {
                call.reject(error)
            }
            plugin.bridge?.releaseCall(call)
        }
    }
}
