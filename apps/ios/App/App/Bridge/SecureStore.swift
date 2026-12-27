import Capacitor
import Foundation
import Security

/// `bridge.secureStore` on iOS (05 §4.6.2): small secrets, such as the session,
/// as generic passwords in the Keychain. Items are readable after the first
/// unlock since boot and never leave this device: no iCloud Keychain, no
/// backup restored to another phone.
struct SecureStore: Sendable {
    /// Every item of the store has this service. Tests use their own.
    let service: String

    static let shared = SecureStore(service: "dev.lcas.jetlagapp.secureStore")

    struct Failure: Error, CustomStringConvertible {
        let status: OSStatus
        var description: String {
            let message = SecCopyErrorMessageString(status, nil) as String? ?? "unknown"
            return "keychain error \(status): \(message)"
        }
    }

    private func query(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
    }

    func get(_ key: String) throws -> String? {
        var request = query(key)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw Failure(status: status) }
        return String(decoding: data, as: UTF8.self)
    }

    func set(_ key: String, _ value: String) throws {
        let data = Data(value.utf8)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query(key) as CFDictionary, attributes as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw Failure(status: status) }
        var add = query(key)
        add.merge(attributes) { _, new in new }
        let added = SecItemAdd(add as CFDictionary, nil)
        guard added == errSecSuccess else { throw Failure(status: added) }
    }

    func delete(_ key: String) throws {
        let status = SecItemDelete(query(key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure(status: status) }
    }

    /// The same rule as `SecureKey` in `@jetlag/bridge`.
    static func isKey(_ key: String) -> Bool {
        key.range(of: "^[a-z][A-Za-z0-9._-]{0,63}$", options: .regularExpression) != nil
    }
}

extension JetlagBridgePlugin {
    private func secureKey(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), SecureStore.isKey(key) else {
            call.reject("invalid key", "failed")
            return nil
        }
        return key
    }

    @objc func secureStoreGet(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        do {
            if let value = try SecureStore.shared.get(key) {
                call.resolve(["value": value])
            } else {
                call.resolve(["value": NSNull()])
            }
        } catch {
            call.reject("\(error)", "failed", error)
        }
    }

    @objc func secureStoreSet(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        guard let value = call.getString("value") else {
            return call.reject("value missing", "failed")
        }
        do {
            try SecureStore.shared.set(key, value)
            call.resolve()
        } catch {
            call.reject("\(error)", "failed", error)
        }
    }

    @objc func secureStoreDelete(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        do {
            try SecureStore.shared.delete(key)
            call.resolve()
        } catch {
            call.reject("\(error)", "failed", error)
        }
    }
}
