import AuthenticationServices
import UIKit

/// Passkeys and Sign in with Apple through AuthenticationServices (05 §5.3).
/// One `ASAuthorizationController` per call, always the modal sheet: the
/// autofill-assisted flow needs a text field of the web view, which the shell
/// doesn't have, so the page asks for `modal`.
enum PlatformSignIn {
    @MainActor
    static func createPasskey(options: [String: Any], anchor: ASPresentationAnchor) async throws -> [String: Any] {
        let creation = try PasskeyCodec.creation(from: options)
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: creation.rpId)
        let request = provider.createCredentialRegistrationRequest(
            challenge: creation.challenge, name: creation.name, userID: creation.userId
        )
        if let displayName = creation.displayName { request.displayName = displayName }
        if let preference = creation.userVerification { request.userVerificationPreference = .init(rawValue: preference) }
        if let attestation = creation.attestation { request.attestationPreference = .init(rawValue: attestation) }
        request.excludedCredentials = creation.excluded.map {
            ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
        let authorization = try await AuthorizationRunner.run([request], anchor: anchor)
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
              let attestationObject = credential.rawAttestationObject
        else { throw AuthError.failed("no passkey was created") }
        return PasskeyCodec.registrationJSON(
            credentialId: credential.credentialID,
            clientDataJSON: credential.rawClientDataJSON,
            attestationObject: attestationObject,
            attachment: attachment(credential.attachment)
        )
    }

    @MainActor
    static func getPasskey(options: [String: Any], mode: PasskeyMode, anchor: ASPresentationAnchor) async throws
        -> [String: Any]
    {
        guard mode == .modal else { throw AuthError.unsupported("autofill passkeys are web only") }
        let assertion = try PasskeyCodec.assertion(from: options)
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: assertion.rpId)
        let request = provider.createCredentialAssertionRequest(challenge: assertion.challenge)
        if let preference = assertion.userVerification { request.userVerificationPreference = .init(rawValue: preference) }
        request.allowedCredentials = assertion.allowed.map {
            ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
        let authorization = try await AuthorizationRunner.run([request], anchor: anchor)
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
            throw AuthError.failed("no passkey was chosen")
        }
        return PasskeyCodec.assertionJSON(
            credentialId: credential.credentialID,
            clientDataJSON: credential.rawClientDataJSON,
            authenticatorData: credential.rawAuthenticatorData,
            signature: credential.signature,
            userHandle: credential.userID,
            attachment: attachment(credential.attachment)
        )
    }

    /// `nonceHash` goes into the ID token as its `nonce` claim, as given.
    @MainActor
    static func signInWithApple(nonceHash: String, anchor: ASPresentationAnchor) async throws -> AppleSignInResult {
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.fullName, .email]
        request.nonce = nonceHash
        let authorization = try await AuthorizationRunner.run([request], anchor: anchor)
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let token = credential.identityToken.flatMap({ String(data: $0, encoding: .utf8) }),
              // The server trades the code for the refresh token it revokes on deletion.
              let code = credential.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) })
        else { throw AuthError.failed("Apple gave no ID token") }
        let name = credential.fullName
        return AppleSignInResult(
            idToken: token,
            authorizationCode: code,
            fullName: (name?.givenName != nil || name?.familyName != nil)
                ? NameParts(givenName: name?.givenName, familyName: name?.familyName) : nil,
            email: credential.email
        )
    }

    private static func attachment(_ value: ASAuthorizationPublicKeyCredentialAttachment) -> String {
        switch value {
        case .platform: "platform"
        case .crossPlatform: "cross-platform"
        @unknown default: "platform"
        }
    }
}

/// Runs one authorization and waits for its answer. The controller holds its
/// delegate weakly, so the runner stays alive while the call is awaited.
@MainActor
private final class AuthorizationRunner: NSObject, ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding
{
    private var continuation: CheckedContinuation<ASAuthorization, Error>?
    private let anchor: ASPresentationAnchor

    private init(anchor: ASPresentationAnchor) { self.anchor = anchor }

    static func run(_ requests: [ASAuthorizationRequest], anchor: ASPresentationAnchor) async throws -> ASAuthorization {
        let runner = AuthorizationRunner(anchor: anchor)
        return try await withCheckedThrowingContinuation { continuation in
            runner.continuation = continuation
            let controller = ASAuthorizationController(authorizationRequests: requests)
            controller.delegate = runner
            controller.presentationContextProvider = runner
            controller.performRequests()
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { anchor }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        continuation?.resume(returning: authorization)
        continuation = nil
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        continuation?.resume(throwing: AuthorizationRunner.bridgeError(error))
        continuation = nil
    }

    /// The user closing the sheet is `cancelled`. Anything else is a failure
    /// with the system's description, such as an app that isn't associated
    /// with the relying party's domain.
    nonisolated static func bridgeError(_ error: Error) -> AuthError {
        let nsError = error as NSError
        if nsError.domain == ASAuthorizationError.errorDomain, nsError.code == ASAuthorizationError.canceled.rawValue {
            return .cancelled
        }
        return .failed("\(nsError.domain) \(nsError.code): \(nsError.localizedDescription)")
    }
}
