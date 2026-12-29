import Capacitor
import Foundation

/// The bridge's entry point for the web layer (05 §1.7). `hello` tells the
/// bundle which bridge version and capabilities this binary has. Later tasks
/// add one plugin per capability next to this one.
@objc(JetlagBridgePlugin)
public class JetlagBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JetlagBridgePlugin"
    /// Matches `NATIVE_PLUGIN_NAME` in `@jetlag/bridge`.
    public let jsName = "JetlagBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "hello", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureStoreGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureStoreSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureStoreDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capturePhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureVideo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMediaFromLibrary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pauseAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resumeAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uploadMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mediaUploadStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discardMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mediaLocalUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadPack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "packStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removePack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "packBaseUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "packStorage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "courierEnqueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "courierStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navSetTabs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navSelect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navSetTabBarHidden", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackCover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackUncover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackPush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackReplace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackReset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackFreeze", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackThaw", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackPop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackUpdate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navstackSetBackGuarded", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uiAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uiActionSheet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uiMenu", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uiPickDateTime", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uiOpenSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareShare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hapticsImpact", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hapticsNotify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hapticsSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appearanceSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationPermissionStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationRequestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationGetCurrent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationStartWatch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationStopWatch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationStartSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationUpdateSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationStopSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationGetStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveActivityStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveActivityUpdate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveActivityEnd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "diagnosticsLastSessionEnd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "diagnosticsWebViewCrashes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authPasskeyCreate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authPasskeyGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authSignInWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authSignInWithGoogle", returnType: CAPPluginReturnPromise),
    ]

    /// The container that owns the native tab bar.
    var chrome: NavChromeViewController? { (bridge?.viewController as? JetlagViewController)?.chrome }

    override public func load() {
        connectChrome()
        connectNavStack()
        let emitter = PluginEmitter(plugin: self)
        Task { @MainActor in
            MediaCaptureService.shared.onAudioLevel = { level in
                emitter.emit("mediaAudioLevel", ["level": level])
            }
        }
        MediaUploader.shared.onChange = { status in
            guard let object = try? status.jsObject() else { return }
            emitter.emit("mediaUploadChanged", object)
        }
        Courier.shared.onDelivered = { id, receivedAt in
            emitter.emit("courierDelivered", ["id": id, "receivedAt": receivedAt])
        }
        Courier.shared.onFailed = { id, problemCode in
            emitter.emit("courierFailed", ["id": id, "problemCode": problemCode])
        }
        connectLocation(emitter)
    }

    @objc func hello(_ call: CAPPluginCall) {
        do {
            call.resolve(try BridgeHello.current().jsObject())
        } catch {
            call.reject("hello failed", nil, error)
        }
    }
}

/// Lets callbacks on other queues send events. Capacitor's `notifyListeners`
/// is safe to call from any thread.
final class PluginEmitter: @unchecked Sendable {
    private weak var plugin: JetlagBridgePlugin?

    init(plugin: JetlagBridgePlugin) { self.plugin = plugin }

    func emit(_ event: String, _ data: [String: Any]) {
        plugin?.notifyListeners(event, data: data)
    }
}

/// Capabilities compiled into this binary. Each is an id the generated
/// `BridgeProtocol.allCapabilities` defines.
enum NativeCapabilities {
    /// The native navigation stack, unless it is switched off in Settings.
    static var supported: [String] {
        always + (NativeStackSettings.enabled ? ["navstack.v1"] : [])
    }

    private static let always: [String] = [
        // The live-update plugin is linked into the shell. The TypeScript side
        // implements the `liveUpdate` group on top of it.
        "liveUpdate.v1",
        // The `JetlagPush` plugin. The TypeScript side implements the `push` group on top of it.
        "push.events.v1",
        "push.local.v1",
        "push.permission.v1",
        "push.register.v1",
        // Capture, the photo picker and background uploads (05 §3.4).
        "media.photo.v1",
        "media.video.v1",
        "media.library.v1",
        "media.audio.v1",
        "media.audioLevel.v1",
        "media.audioPause.v1",
        "media.upload.v1",
        "media.uploadEvents.v1",
        "media.localUrl.v1",
        // The run's location session (05 §8.1).
        "location.permission.v1",
        // The page's own position: the app's one location source (no web view prompt).
        "location.foreground.v1",
        "location.session.v1",
        "location.fix.v1",
        "location.status.v1",
        // Offline map packs (05 §4.6.6) and the deadline courier (05 §4.6.4).
        "packs.v1",
        "courier.v1",
        // The native tab bar, system alerts, menus, pickers and the share sheet (05 §1.4).
        // Back events are Android's: iOS goes back with the web edge swipe.
        "nav.v1",
        "ui.native.v1",
        "ui.dateTimePicker.v1",
        "ui.openSettings.v1",
        "share.v1",
        // The system feedback generators, and the native chrome following the appearance setting.
        "haptics.v1",
        "appearance.v1",
        // The run's Live Activity (05 §8.1). iOS only.
        "liveActivity.v1",
        // Implemented in TypeScript from page visibility.
        "app.stateChange.v1",
        // How the last session ended and lost web view processes (05 §9.4).
        "diagnostics.v1",
        // Passkeys, Sign in with Apple and Google sign-in (05 §5.3). Debug builds with a dev
        // issuer answer Apple and Google from its account chooser.
        "auth.passkey.v1",
        "auth.apple.v1",
        "auth.google.v1",
        // The session in the Keychain (05 §4.6.2).
        "secureStore.v1",
    ]
}

extension BridgeHello {
    /// The hello for this binary. `nativeBuild` is the build number that
    /// `CFBundleVersion` carries (05 §10.6.2).
    static func current(bundle: Bundle = .main) -> BridgeHello {
        let os = ProcessInfo.processInfo.operatingSystemVersion
        let capabilities = NativeCapabilities.supported.sorted()
        assert(Set(capabilities).isSubset(of: BridgeProtocol.allCapabilities), "unknown capability")
        return BridgeHello(
            bridgeVersion: BridgeProtocol.version,
            nativeBuild: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0",
            platform: .ios,
            osVersion: "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
            locale: Locale.preferredLanguages.first ?? "en",
            capabilities: capabilities
        )
    }
}

struct BridgeEncodingError: Error {}

extension Encodable {
    /// The value as a Capacitor result. Optionals that are nil are left out.
    func jsObject() throws -> JSObject {
        let data = try JSONEncoder().encode(self)
        guard
            let dictionary = try JSONSerialization.jsonObject(with: data) as? NSDictionary,
            let object = JSTypes.coerceDictionaryToJSObject(dictionary)
        else { throw BridgeEncodingError() }
        return object
    }
}
