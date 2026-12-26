import XCTest

/// NAT-06: Apple and Google sign-in through the dev issuer's account chooser
/// (05 §17.4), driven through the page of the sign-in check. Needs the local
/// api and the dev issuer, and a Debug build made with
/// `JETLAG_NATIVE_WEB=check JETLAG_AUTH_CHECK=<api url> pnpm native:build:ios`
/// whose `JETLAG_DEV_IDP_HOST` is the issuer. Passkeys are not tested here: they
/// need a real associated domain.
@MainActor
final class AuthUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "dev.lcas.jetlagapp")
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private let safari = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")

    override func setUp() async throws {
        continueAfterFailure = false
        // These need their own build, the api and the dev issuer, so CI's
        // navigation run skips them. Set `TEST_RUNNER_JETLAG_AUTH_UI_TESTS=1`
        // on the xcodebuild command (the runner sees `JETLAG_AUTH_UI_TESTS`);
        // with it set, a missing or broken sign-in page fails the test.
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["JETLAG_AUTH_UI_TESTS"] == "1",
            "needs the auth check build: JETLAG_NATIVE_WEB=check JETLAG_AUTH_CHECK=<api> and the dev issuer"
        )
        app.terminate()
        app.launch()
        XCTAssertTrue(page("auth capabilities").waitForExistence(timeout: 30), "the sign-in check page did not load")
    }

    private func page(_ prefix: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    /// Taps the button, accepts the system's "wants to use ... to sign in" alert
    /// and picks the fixture in the chooser.
    private func signIn(button: String, fixture: String) {
        app.webViews.buttons[button].firstMatch.tap()
        let consent = springboard.alerts.buttons["Continue"]
        if consent.waitForExistence(timeout: 10) { consent.tap() }
        let choice = safari.links.matching(NSPredicate(format: "label CONTAINS %@", fixture)).firstMatch
        XCTAssertTrue(choice.waitForExistence(timeout: 20), "the chooser has no \(fixture)")
        choice.tap()
    }

    func testAppleThroughTheDevIssuer() {
        signIn(button: "Continue with Apple", fixture: "grace@example.test")
        XCTAssertTrue(
            page("auth apple ok new=").waitForExistence(timeout: 20), "Apple sign-in did not finish: \(app.debugDescription)"
        )
        XCTAssertTrue(page("auth apple ok new=").label.contains("code=true"))
    }

    func testGoogleThroughTheDevIssuer() {
        signIn(button: "Continue with Google", fixture: "Ada Lovelace")
        XCTAssertTrue(page("auth google ok new=").waitForExistence(timeout: 20), "Google sign-in did not finish")
    }

    /// The platform provider is reached and its refusal comes back as a bridge
    /// error with the system's description. The simulator has no associated
    /// domain for the RP ID, so this cannot succeed here (a device check).
    func testPasskeyOnTheSimulatorReportsTheSystemError() {
        app.webViews.buttons["Sign in with a passkey"].firstMatch.tap()
        let failed = page("auth auth-passkey-get failed code=")
        XCTAssertTrue(failed.waitForExistence(timeout: 30), "no result: \(app.debugDescription)")
        XCTAssertTrue(failed.label.contains("is not associated with domain"), failed.label)
    }

    func testClosingTheChooserIsACancellation() {
        app.webViews.buttons["Continue with Google"].firstMatch.tap()
        let consent = springboard.alerts.buttons["Continue"]
        if consent.waitForExistence(timeout: 10) { consent.tap() }
        let cancel = safari.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 20))
        cancel.tap()
        XCTAssertTrue(page("auth auth-google failed code=cancelled").waitForExistence(timeout: 10))
    }
}
