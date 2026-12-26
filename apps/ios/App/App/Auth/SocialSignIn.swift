import AuthenticationServices
import GoogleSignIn
import UIKit

/// Where the sign-in ids come from. Both are build settings (`Base.xcconfig`).
struct AuthConfig {
    /// The iOS OAuth client id of the app. Empty or a placeholder while the
    /// product owner hasn't created it.
    var googleClientId: String?
    /// `host:port` of the dev OIDC issuer (05 §17.4). Set in debug builds only.
    var devIssuerHost: String?

    init(bundle: Bundle = .main) {
        googleClientId = Self.value(bundle, "GIDClientID").flatMap { $0.hasSuffix(".apps.googleusercontent.com") ? $0 : nil }
        #if DEBUG
        devIssuerHost = Self.value(bundle, "JetlagDevIdpHost")
        #else
        devIssuerHost = nil
        #endif
    }

    private static func value(_ bundle: Bundle, _ key: String) -> String? {
        guard let text = (bundle.object(forInfoDictionaryKey: key) as? String)?.trimmingCharacters(in: .whitespaces),
              !text.isEmpty, !text.hasPrefix("$(")
        else { return nil }
        return text
    }
}

/// Google sign-in with Google's iOS SDK (05 §5.3). The SDK puts `nonce` into
/// the ID token's `nonce` claim as given.
enum GoogleSignInFlow {
    @MainActor
    static func signIn(nonce: String, config: AuthConfig, presenter: UIViewController) async throws -> GoogleSignInResult {
        guard let clientId = config.googleClientId else {
            throw AuthError.failed("Google sign-in has no iOS client id")
        }
        GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientId)
        do {
            let result = try await GIDSignIn.sharedInstance.signIn(
                withPresenting: presenter, hint: nil, additionalScopes: nil, nonce: nonce
            )
            guard let token = result.user.idToken?.tokenString else { throw AuthError.failed("Google gave no ID token") }
            return GoogleSignInResult(idToken: token)
        } catch let error as AuthError {
            throw error
        } catch {
            let nsError = error as NSError
            if nsError.domain == kGIDSignInErrorDomain, nsError.code == GIDSignInError.canceled.rawValue {
                throw AuthError.cancelled
            }
            throw AuthError.failed("\(nsError.domain) \(nsError.code): \(nsError.localizedDescription)")
        }
    }
}
