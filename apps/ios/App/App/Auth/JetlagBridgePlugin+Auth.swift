import AuthenticationServices
import Capacitor
import UIKit

/// `bridge.auth` on iOS (05 §5.3, §1.7): passkeys and Sign in with Apple
/// through AuthenticationServices, Google through Google's SDK. In debug
/// builds with a dev issuer configured, Apple and Google open its account
/// chooser instead (`DevSignIn`).
extension JetlagBridgePlugin {
    @objc func authPasskeyCreate(_ call: CAPPluginCall) {
        guard let options = call.options["options"] as? [String: Any] else { return call.reject("missing options", "failed") }
        let boxed = Box(value: options)
        signIn(call) { anchor, _ in try await PlatformSignIn.createPasskey(options: boxed.value, anchor: anchor) }
    }

    @objc func authPasskeyGet(_ call: CAPPluginCall) {
        guard let options = call.options["options"] as? [String: Any],
              let mode = (call.options["mode"] as? String).flatMap(PasskeyMode.init(rawValue:))
        else { return call.reject("missing options", "failed") }
        let boxed = Box(value: options)
        signIn(call) { anchor, _ in try await PlatformSignIn.getPasskey(options: boxed.value, mode: mode, anchor: anchor) }
    }

    @objc func authSignInWithApple(_ call: CAPPluginCall) {
        guard let nonceHash = call.getString("nonceHash") else { return call.reject("missing nonceHash", "failed") }
        let config = AuthConfig()
        signIn(call) { anchor, _ in
            #if DEBUG
            if let host = config.devIssuerHost {
                let answer = try await DevSignIn.signIn(host: host, provider: "apple", nonce: nonceHash, anchor: anchor)
                guard let code = answer.code else { throw AuthError.failed("dev issuer sent no authorization code") }
                return try AppleSignInResult(idToken: answer.idToken, authorizationCode: code).jsObject()
            }
            #endif
            return try await PlatformSignIn.signInWithApple(nonceHash: nonceHash, anchor: anchor).jsObject()
        }
    }

    @objc func authSignInWithGoogle(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce") else { return call.reject("missing nonce", "failed") }
        let config = AuthConfig()
        signIn(call) { anchor, presenter in
            #if DEBUG
            if let host = config.devIssuerHost {
                let answer = try await DevSignIn.signIn(host: host, provider: "google", nonce: nonce, anchor: anchor)
                return try GoogleSignInResult(idToken: answer.idToken).jsObject()
            }
            #endif
            return try await GoogleSignInFlow.signIn(nonce: nonce, config: config, presenter: presenter).jsObject()
        }
    }

    /// Runs a sign-in on the main actor, over whatever is on top, and resolves
    /// or rejects the call with its answer.
    private func signIn(
        _ call: CAPPluginCall,
        _ body: @escaping @MainActor (ASPresentationAnchor, UIViewController) async throws -> [String: Any]
    ) {
        let boxed = Box(value: call)
        let chrome = self.chrome
        Task { @MainActor in
            guard let chrome, let window = chrome.view.window else {
                return boxed.value.reject("no window", "unsupported")
            }
            do {
                boxed.value.resolve(try await body(window, chrome.presenter))
            } catch let error as AuthError {
                boxed.value.reject(error.message, error.code, error)
            } catch {
                boxed.value.reject(error.localizedDescription, "failed", error)
            }
        }
    }
}
