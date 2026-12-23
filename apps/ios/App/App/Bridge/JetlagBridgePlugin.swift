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
    ]

    @objc func hello(_ call: CAPPluginCall) {
        do {
            call.resolve(try BridgeHello.current().jsObject())
        } catch {
            call.reject("hello failed", nil, error)
        }
    }
}

/// Capabilities compiled into this binary. Each is an id the generated
/// `BridgeProtocol.allCapabilities` defines.
enum NativeCapabilities {
    static let supported: [String] = [
        // The live-update plugin is linked into the shell. The TypeScript side
        // implements the `liveUpdate` group on top of it.
        "liveUpdate.v1",
        // The `JetlagPush` plugin. The TypeScript side implements the `push` group on top of it.
        "push.events.v1",
        "push.local.v1",
        "push.permission.v1",
        "push.register.v1",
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
