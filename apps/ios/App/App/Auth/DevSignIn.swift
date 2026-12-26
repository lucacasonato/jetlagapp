import AuthenticationServices
import UIKit

#if DEBUG
/// Debug builds only (05 §17.4). Apple and Google sign-in open the dev
/// issuer's account chooser instead of the system sheet and the Google SDK,
/// so fixture identities work offline. The issuer redirects to
/// `jetlag-dev://auth#id_token=...&code=...&state=...`; the server verifies
/// the token with the same code as a real one.
enum DevSignIn {
    static let callbackScheme = "jetlag-dev"

    struct Answer: Equatable {
        var idToken: String
        var code: String?
    }

    static func chooserURL(host: String, provider: String, nonce: String, state: String) -> URL? {
        var components = URLComponents(string: "http://\(host)/\(provider)/authorize")
        components?.queryItems = [
            URLQueryItem(name: "nonce", value: nonce),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "redirect_uri", value: "\(callbackScheme)://auth"),
        ]
        return components?.url
    }

    /// The token and code in the redirect's fragment, if `state` matches.
    static func answer(from callback: URL, state: String) -> Answer? {
        guard let fragment = callback.fragment else { return nil }
        var components = URLComponents()
        components.query = fragment
        let items = Dictionary(
            (components.queryItems ?? []).compactMap { item in item.value.map { (item.name, $0) } },
            uniquingKeysWith: { first, _ in first }
        )
        guard items["state"] == state, let token = items["id_token"], !token.isEmpty else { return nil }
        return Answer(idToken: token, code: items["code"])
    }

    @MainActor
    static func signIn(host: String, provider: String, nonce: String, anchor: ASPresentationAnchor) async throws -> Answer {
        let state = UUID().uuidString
        guard let url = chooserURL(host: host, provider: provider, nonce: nonce, state: state) else {
            throw AuthError.failed("bad dev issuer address")
        }
        let session = SessionRunner(anchor: anchor)
        let callback = try await session.run(url: url)
        guard let answer = answer(from: callback, state: state) else { throw AuthError.failed("dev issuer sent no token") }
        return answer
    }

    @MainActor
    private final class SessionRunner: NSObject, ASWebAuthenticationPresentationContextProviding {
        private let anchor: ASPresentationAnchor
        private var session: ASWebAuthenticationSession?

        init(anchor: ASPresentationAnchor) { self.anchor = anchor }

        func run(url: URL) async throws -> URL {
            try await withCheckedThrowingContinuation { continuation in
                let session = ASWebAuthenticationSession(url: url, callbackURLScheme: DevSignIn.callbackScheme) { callback, error in
                    if let callback {
                        continuation.resume(returning: callback)
                    } else if let error = error as NSError?, error.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                        continuation.resume(throwing: AuthError.cancelled)
                    } else {
                        continuation.resume(throwing: AuthError.failed(error?.localizedDescription ?? "dev sign-in failed"))
                    }
                }
                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = true
                self.session = session
                if !session.start() { continuation.resume(throwing: AuthError.failed("could not start dev sign-in")) }
            }
        }

        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor }
    }
}
#endif
