import XCTest

/// CLI-07: the session is kept in the Keychain, so a relaunch is still signed
/// in. Signs a new account in with an email code read from the local stack's
/// Mailpit, then kills and relaunches the app. Needs the local stack and a
/// Debug build of the app (`pnpm native:build:ios Debug`). Set
/// `TEST_RUNNER_JETLAG_SESSION_UI_TESTS=1` on the xcodebuild command; CI's
/// navigation run skips it.
@MainActor
final class SessionUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "dev.lcas.jetlagapp")
    private let mailpit = URL(string: "http://localhost:8025")!

    override func setUp() async throws {
        continueAfterFailure = false
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["JETLAG_SESSION_UI_TESTS"] == "1",
            "needs the local stack and a Debug build of the app"
        )
    }

    private func button(_ name: String) -> XCUIElement { app.webViews.buttons[name].firstMatch }

    private func field(_ label: String) -> XCUIElement {
        let fields = app.webViews.textFields.matching(NSPredicate(format: "label == %@ OR placeholderValue == %@", label, label))
        return fields.firstMatch
    }

    private func tap(_ element: XCUIElement, _ what: String, timeout: TimeInterval = 20) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "no \(what): \(app.debugDescription)")
        element.tap()
    }

    private func type(_ text: String, into label: String) {
        let input = field(label)
        tap(input, "field \(label)")
        input.typeText(text)
    }

    /// The six-digit code in the newest mail to `address`.
    private func mailedCode(to address: String) async throws -> String {
        struct Search: Decodable {
            struct Message: Decodable {
                let ID: String
                let Snippet: String
            }
            let messages: [Message]?
        }
        let query = "to:\"\(address)\"".addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline {
            let (data, _) = try await URLSession.shared.data(from: URL(string: "\(mailpit)/api/v1/search?query=\(query)")!)
            let found = try JSONDecoder().decode(Search.self, from: data).messages ?? []
            for message in found {
                if let range = message.Snippet.range(of: "\\b\\d{6}\\b", options: .regularExpression) {
                    return String(message.Snippet[range])
                }
            }
            try await Task.sleep(for: .milliseconds(500))
        }
        struct NoCode: Error { let address: String }
        throw NoCode(address: address)
    }

    private var signedOut: XCUIElement { button("Get started") }
    private var home: XCUIElement { app.tabBars.firstMatch }

    func testStaysSignedInAfterARelaunch() async throws {
        app.terminate()
        app.launch()
        tap(signedOut, "Welcome", timeout: 30)
        tap(button("Continue with email"), "email sign-in")
        let address = "cli07-\(Int(Date().timeIntervalSince1970))@example.test"
        type(address, into: "Email address")
        tap(button("Send code"), "Send code")
        let code = try await mailedCode(to: address)
        type(code, into: "Code from the email")
        // A new account: the passkey offer, the name and the unlock question.
        let notNow = button("Not now")
        let without = button("Continue")
        XCTAssertTrue(notNow.waitForExistence(timeout: 20) || without.exists, "no passkey offer: \(app.debugDescription)")
        (notNow.exists ? notNow : without).tap()
        type("Ada", into: "Display name")
        tap(button("Continue"), "Continue")
        tap(button("No, or not with me right now"), "unlock question")
        tap(button("Got it"), "Got it")
        XCTAssertTrue(home.waitForExistence(timeout: 20), "not home after sign-in: \(app.debugDescription)")

        app.terminate()
        app.launch()
        XCTAssertTrue(home.waitForExistence(timeout: 30), "signed out after a relaunch: \(app.debugDescription)")
        XCTAssertFalse(signedOut.exists)
    }
}
