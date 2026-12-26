import XCTest
@testable import App

/// The JSON glue of passkey sign-in (05 §5.3): what the server's SimpleWebAuthn
/// options become for the platform provider, and what the provider's answer
/// becomes for the server's verification. Runs inside the App host like the
/// other AppTests: `xcodebuild test -scheme AppTests -destination 'id=<simulator>'`.
final class PasskeyCodecTests: XCTestCase {
    private let challenge = Data([1, 2, 3, 250, 251, 252])
    private let userId = Data([9, 8, 7])

    func testBase64URLRoundTripsWithoutPadding() {
        for length in 0...9 {
            let data = Data((0..<length).map { UInt8($0 * 37 % 256) })
            let text = Base64URL.encode(data)
            XCTAssertFalse(text.contains("="))
            XCTAssertFalse(text.contains("+"))
            XCTAssertFalse(text.contains("/"))
            XCTAssertEqual(Base64URL.decode(text), data)
        }
        XCTAssertEqual(Base64URL.encode(Data([0xfb, 0xff, 0xfe])), "-__-")
        XCTAssertNil(Base64URL.decode("a"))
    }

    private func creationOptions() -> [String: Any] {
        [
            "rp": ["id": "jetlag.example", "name": "Jet Lag"],
            "user": ["id": Base64URL.encode(userId), "name": "ada@example.test", "displayName": "Ada"],
            "challenge": Base64URL.encode(challenge),
            "pubKeyCredParams": [["alg": -8, "type": "public-key"], ["alg": -7, "type": "public-key"]],
            "excludeCredentials": [["id": Base64URL.encode(Data([5, 5])), "type": "public-key"]],
            "authenticatorSelection": ["residentKey": "required", "userVerification": "preferred"],
            "attestation": "none",
        ]
    }

    func testCreationOptions() throws {
        let creation = try PasskeyCodec.creation(from: creationOptions())
        XCTAssertEqual(
            creation,
            PasskeyCreation(
                rpId: "jetlag.example", challenge: challenge, userId: userId, name: "ada@example.test",
                displayName: "Ada", userVerification: "preferred", attestation: "none", excluded: [Data([5, 5])]
            )
        )
    }

    func testCreationOptionsWithoutAnEs256ParameterAreRefused() {
        var options = creationOptions()
        options["pubKeyCredParams"] = [["alg": -257, "type": "public-key"]]
        XCTAssertThrowsError(try PasskeyCodec.creation(from: options)) { error in
            XCTAssertEqual((error as? AuthError)?.code, "failed")
        }
    }

    func testCreationOptionsNeedRpUserAndChallenge() {
        for key in ["rp", "user", "challenge"] {
            var options = creationOptions()
            options[key] = nil
            XCTAssertThrowsError(try PasskeyCodec.creation(from: options), key)
        }
    }

    func testAssertionOptions() throws {
        let options: [String: Any] = [
            "rpId": "jetlag.example",
            "challenge": Base64URL.encode(challenge),
            "userVerification": "preferred",
            "allowCredentials": [["id": Base64URL.encode(Data([4])), "type": "public-key"]],
        ]
        XCTAssertEqual(
            try PasskeyCodec.assertion(from: options),
            PasskeyAssertion(rpId: "jetlag.example", challenge: challenge, userVerification: "preferred", allowed: [Data([4])])
        )
        // Discoverable sign-in: the server sends no allow list.
        var open = options
        open["allowCredentials"] = nil
        XCTAssertEqual(try PasskeyCodec.assertion(from: open).allowed, [])
        open["rpId"] = nil
        XCTAssertThrowsError(try PasskeyCodec.assertion(from: open))
    }

    func testRegistrationResponseHasTheShapeTheServerVerifies() throws {
        let json = PasskeyCodec.registrationJSON(
            credentialId: Data([1, 2]), clientDataJSON: Data([3]), attestationObject: Data([4]), attachment: "platform"
        )
        XCTAssertEqual(json["id"] as? String, "AQI")
        XCTAssertEqual(json["rawId"] as? String, "AQI")
        XCTAssertEqual(json["type"] as? String, "public-key")
        XCTAssertEqual(json["authenticatorAttachment"] as? String, "platform")
        let response = try XCTUnwrap(json["response"] as? [String: Any])
        XCTAssertEqual(response["clientDataJSON"] as? String, "Aw")
        XCTAssertEqual(response["attestationObject"] as? String, "BA")
        XCTAssertEqual(response["transports"] as? [String], ["internal", "hybrid"])
        XCTAssertNotNil(json["clientExtensionResults"] as? [String: Any])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(json))
    }

    func testAssertionResponseOmitsAnEmptyUserHandle() throws {
        let json = PasskeyCodec.assertionJSON(
            credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
            userHandle: Data(), attachment: nil
        )
        let response = try XCTUnwrap(json["response"] as? [String: Any])
        XCTAssertEqual(response["authenticatorData"] as? String, "Aw")
        XCTAssertEqual(response["signature"] as? String, "BA")
        XCTAssertNil(response["userHandle"])
        XCTAssertNil(json["authenticatorAttachment"])
        let withHandle = PasskeyCodec.assertionJSON(
            credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
            userHandle: Data([9]), attachment: "platform"
        )
        XCTAssertEqual((withHandle["response"] as? [String: Any])?["userHandle"] as? String, "CQ")
    }
}

#if DEBUG
final class DevSignInTests: XCTestCase {
    func testChooserURLCarriesTheNonceAndTheCallback() throws {
        let url = try XCTUnwrap(DevSignIn.chooserURL(host: "localhost:8444", provider: "apple", nonce: "abc", state: "s1"))
        XCTAssertEqual(url.scheme, "http")
        XCTAssertEqual(url.host, "localhost")
        XCTAssertEqual(url.port, 8444)
        XCTAssertEqual(url.path, "/apple/authorize")
        let items = Dictionary(
            uniqueKeysWithValues: URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.map { ($0.name, $0.value!) }
        )
        XCTAssertEqual(items["nonce"], "abc")
        XCTAssertEqual(items["state"], "s1")
        XCTAssertEqual(items["redirect_uri"], "jetlag-dev://auth")
    }

    func testAnswerReadsTheFragmentAndChecksState() {
        let url = URL(string: "jetlag-dev://auth#id_token=a.b.c&state=s1&code=dev-code-1")!
        XCTAssertEqual(DevSignIn.answer(from: url, state: "s1"), DevSignIn.Answer(idToken: "a.b.c", code: "dev-code-1"))
        XCTAssertNil(DevSignIn.answer(from: url, state: "other"))
        XCTAssertEqual(
            DevSignIn.answer(from: URL(string: "jetlag-dev://auth#id_token=t&state=s")!, state: "s"),
            DevSignIn.Answer(idToken: "t", code: nil)
        )
        XCTAssertNil(DevSignIn.answer(from: URL(string: "jetlag-dev://auth")!, state: "s"))
    }
}
#endif
