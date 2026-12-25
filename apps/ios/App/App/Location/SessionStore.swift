import Foundation
import Security

/// The run's session config, kept so Core Location can relaunch the app after
/// the system ended it and sharing resumes within seconds, before the web view
/// loads (05 §8.1). The upload token is in it, so it lives in the Keychain,
/// readable after the first unlock and never leaving this device.
struct SessionStore: Sendable {
    let service: String
    static let account = "location-session"

    static let shared = SessionStore(service: "dev.lcas.jetlagapp.location")

    func save(_ config: LocationSessionConfig) {
        guard let data = try? JSONEncoder().encode(config) else { return }
        let query = base()
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    func load() -> LocationSessionConfig? {
        var query = base()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(LocationSessionConfig.self, from: data)
    }

    func clear() {
        SecItemDelete(base() as CFDictionary)
    }

    private func base() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: Self.account,
        ]
    }
}
