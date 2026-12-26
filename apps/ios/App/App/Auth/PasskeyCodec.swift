import Foundation

/// Failures of the sign-in bridge methods. The codes are the bridge's error
/// codes (`BridgeErrorCode` in `@jetlag/bridge`).
enum AuthError: Error, Equatable {
    case cancelled
    case unsupported(String)
    case failed(String)

    var code: String {
        switch self {
        case .cancelled: "cancelled"
        case .unsupported: "unsupported"
        case .failed: "failed"
        }
    }

    var message: String {
        switch self {
        case .cancelled: "cancelled"
        case .unsupported(let m), .failed(let m): m
        }
    }
}

enum Base64URL {
    static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func decode(_ text: String) -> Data? {
        var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        return Data(base64Encoded: base64)
    }
}

/// What a passkey registration needs from the server's `PublicKeyCredentialCreationOptionsJSON`.
struct PasskeyCreation: Equatable {
    var rpId: String
    var challenge: Data
    var userId: Data
    var name: String
    var displayName: String?
    var userVerification: String?
    var attestation: String?
    var excluded: [Data]
}

/// What a passkey sign-in needs from the server's `PublicKeyCredentialRequestOptionsJSON`.
struct PasskeyAssertion: Equatable {
    var rpId: String
    var challenge: Data
    var userVerification: String?
    var allowed: [Data]
}

/// Turns the WebAuthn JSON the server sends (SimpleWebAuthn) into what the
/// platform provider takes, and the provider's answer back into the JSON the
/// server verifies. The server's check is the same as for a browser.
enum PasskeyCodec {
    /// COSE algorithm id of ES256, the only one platform passkeys make.
    private static let es256 = -7

    static func creation(from options: [String: Any]) throws -> PasskeyCreation {
        guard let rp = options["rp"] as? [String: Any], let rpId = rp["id"] as? String, !rpId.isEmpty else {
            throw AuthError.failed("options have no rp.id")
        }
        guard let user = options["user"] as? [String: Any],
              let userId = (user["id"] as? String).flatMap(Base64URL.decode),
              let name = user["name"] as? String
        else { throw AuthError.failed("options have no user") }
        // Platform passkeys are ES256. Options that don't allow it can't be met.
        if let params = options["pubKeyCredParams"] as? [[String: Any]],
           !params.contains(where: { ($0["alg"] as? Int) == es256 })
        {
            throw AuthError.failed("no supported algorithm")
        }
        let selection = options["authenticatorSelection"] as? [String: Any]
        return PasskeyCreation(
            rpId: rpId,
            challenge: try challenge(options),
            userId: userId,
            name: name,
            displayName: user["displayName"] as? String,
            userVerification: selection?["userVerification"] as? String,
            attestation: options["attestation"] as? String,
            excluded: credentialIds(options["excludeCredentials"])
        )
    }

    static func assertion(from options: [String: Any]) throws -> PasskeyAssertion {
        guard let rpId = options["rpId"] as? String, !rpId.isEmpty else {
            throw AuthError.failed("options have no rpId")
        }
        return PasskeyAssertion(
            rpId: rpId,
            challenge: try challenge(options),
            userVerification: options["userVerification"] as? String,
            allowed: credentialIds(options["allowCredentials"])
        )
    }

    private static func challenge(_ options: [String: Any]) throws -> Data {
        guard let challenge = (options["challenge"] as? String).flatMap(Base64URL.decode), !challenge.isEmpty else {
            throw AuthError.failed("options have no challenge")
        }
        return challenge
    }

    private static func credentialIds(_ value: Any?) -> [Data] {
        ((value as? [[String: Any]]) ?? []).compactMap { ($0["id"] as? String).flatMap(Base64URL.decode) }
    }

    /// `RegistrationResponseJSON`.
    static func registrationJSON(
        credentialId: Data, clientDataJSON: Data, attestationObject: Data, attachment: String?
    ) -> [String: Any] {
        var json: [String: Any] = [
            "id": Base64URL.encode(credentialId),
            "rawId": Base64URL.encode(credentialId),
            "type": "public-key",
            "response": [
                "clientDataJSON": Base64URL.encode(clientDataJSON),
                "attestationObject": Base64URL.encode(attestationObject),
                // The platform authenticator syncs through iCloud Keychain, so
                // it also works across devices.
                "transports": ["internal", "hybrid"],
            ] as [String: Any],
            "clientExtensionResults": [String: Any](),
        ]
        if let attachment { json["authenticatorAttachment"] = attachment }
        return json
    }

    /// `AuthenticationResponseJSON`.
    static func assertionJSON(
        credentialId: Data, clientDataJSON: Data, authenticatorData: Data, signature: Data, userHandle: Data?,
        attachment: String?
    ) -> [String: Any] {
        var response: [String: Any] = [
            "clientDataJSON": Base64URL.encode(clientDataJSON),
            "authenticatorData": Base64URL.encode(authenticatorData),
            "signature": Base64URL.encode(signature),
        ]
        if let userHandle, !userHandle.isEmpty { response["userHandle"] = Base64URL.encode(userHandle) }
        var json: [String: Any] = [
            "id": Base64URL.encode(credentialId),
            "rawId": Base64URL.encode(credentialId),
            "type": "public-key",
            "response": response,
            "clientExtensionResults": [String: Any](),
        ]
        if let attachment { json["authenticatorAttachment"] = attachment }
        return json
    }
}
