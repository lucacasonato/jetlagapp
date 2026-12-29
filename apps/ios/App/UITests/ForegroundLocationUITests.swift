import CoreLocation
import XCTest

/// The page's own position comes from the shell, so the OS asks once, in the
/// app's name (05 §8.1). Before, the web view read `navigator.geolocation` and
/// WKWebView asked a second time, for the page's origin ("localhost").
///
/// Needs a Debug build whose web layer is the foreground location check:
/// `JETLAG_NATIVE_WEB=check JETLAG_FOREGROUND_LOCATION_CHECK=1 pnpm native:build:ios Debug`.
/// Set `TEST_RUNNER_JETLAG_FOREGROUND_LOCATION_UI_TESTS=1` on the xcodebuild
/// command; CI's navigation run, which has another page, skips it. The check
/// page counts the calls that reach `navigator.geolocation` and shows the
/// position it read through the bridge.
@MainActor
final class ForegroundLocationUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "dev.lcas.jetlagapp")
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws {
        continueAfterFailure = false
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["JETLAG_FOREGROUND_LOCATION_UI_TESTS"] == "1",
            "needs a Debug build with the foreground location check page"
        )
        app.terminate()
        // Nobody has decided: the first read has to ask.
        app.resetAuthorizationStatus(for: .location)
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 47.3769, longitude: 8.5417))
    }

    private func text(_ prefix: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    /// The system alerts on screen, as one text each.
    private func alertTexts() -> [String] {
        springboard.alerts.allElementsBoundByIndex.map { alert in
            ([alert.label] + alert.staticTexts.allElementsBoundByIndex.map(\.label)).joined(separator: " | ")
        }
    }

    func testOnePromptInTheAppsNameAndNoCallToTheWebViewsGeolocation() {
        app.launch()

        // The first read asks the OS, through the shell's own flow.
        let alert = springboard.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 60), "no location prompt: \(app.debugDescription)")
        let prompts = alertTexts()
        NSLog("FGLOCATION prompt %@", prompts.joined(separator: " // "))
        XCTAssertFalse(
            prompts.contains { $0.localizedCaseInsensitiveContains("localhost") },
            "the web view's geolocation asked for its origin: \(prompts)"
        )
        let allow = alert.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'While Using'")).firstMatch
        XCTAssertTrue(allow.exists, "no 'Allow While Using App' in \(prompts)")
        allow.tap()

        // The position arrives through the bridge, at the simulator's location.
        let fix = text("foreground fix: 47.3769,8.5417")
        XCTAssertTrue(fix.waitForExistence(timeout: 60), "no position from the shell: \(app.debugDescription)")
        let watching = text("foreground check: watching")
        XCTAssertTrue(watching.waitForExistence(timeout: 20), "the watch did not start")
        XCTAssertTrue(text("foreground permission: whenInUse").exists)

        // Moving the device moves the page's position, from the same source.
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 47.38, longitude: 8.55))
        let moved = NSPredicate(format: "label BEGINSWITH 'foreground watch fixes:' AND NOT (label ENDSWITH ' 0')")
        let count = app.webViews.staticTexts.matching(moved).firstMatch
        XCTAssertTrue(count.waitForExistence(timeout: 30), "the watch got no position: \(app.debugDescription)")

        // No second prompt, and the web view's geolocation was never called.
        RunLoop.current.run(until: Date().addingTimeInterval(3))
        XCTAssertEqual(alertTexts(), [], "a second prompt appeared")
        XCTAssertTrue(text("web geolocation calls: 0").exists, "the page called navigator.geolocation")
    }
}
