import XCTest

/// NAT-03: the native tab bar, alert, sheet, menu, picker and share sheet,
/// driven through the page of the navigation check. Build the app with
/// `JETLAG_NAV_CHECK=1 pnpm native:build:ios` first. The same behaviour is in
/// `tools/e2e/maestro/nav-check/nav.yaml`, which CI runs on Android.
@MainActor
final class NavChromeUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "dev.lcas.jetlagapp")

    override func setUp() async throws {
        continueAfterFailure = false
        app.terminate()
        app.launch()
        XCTAssertTrue(page("caps: nav.v1").waitForExistence(timeout: 30), "the navigation check page did not load")
    }

    /// A line of the page that starts with the text.
    private func page(_ prefix: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    private func button(_ name: String) -> XCUIElement { app.webViews.buttons[name].firstMatch }

    private func expectLine(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(page(text).waitForExistence(timeout: 10), "missing page line: \(text)", file: file, line: line)
    }

    func testTabBarDrivesThePage() {
        let bar = app.tabBars["nav.tabBar"]
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        XCTAssertEqual(bar.buttons.count, 3)
        // The badge count of the game tab is part of its accessibility value.
        XCTAssertTrue(bar.buttons["Game"].exists)

        bar.buttons["Feed"].tap()
        expectLine("tab: feed")
        expectLine("last: tabSelect feed")

        bar.buttons["Feed"].tap()
        expectLine("last: tabReselect feed")

        bar.buttons["Map"].tap()
        expectLine("tab: map")

        // The page can move the selection without an event coming back.
        button("Select feed").tap()
        XCTAssertTrue(bar.buttons["Feed"].isSelected)
    }

    func testInsetFollowsTheBar() {
        let bar = app.tabBars["nav.tabBar"]
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        let inset = page("inset: ")
        let shown = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'inset: ' AND NOT label CONTAINS ' 0px'")).firstMatch
        XCTAssertTrue(shown.waitForExistence(timeout: 5))
        let withBar = shown.label

        button("Toggle tab bar").tap()
        expectLine("last: tab bar hidden")
        // The home indicator stays: with no bar the page pads for it alone.
        expectation(for: NSPredicate(format: "label != %@", withBar), evaluatedWith: inset)
        waitForExpectations(timeout: 5)
        let gone = NSPredicate(format: "exists == false OR isHittable == false")
        expectation(for: gone, evaluatedWith: bar)
        waitForExpectations(timeout: 5)

        button("Toggle tab bar").tap()
        expectLine("last: tab bar shown")
        expectation(for: NSPredicate(format: "label == %@", withBar), evaluatedWith: inset)
        waitForExpectations(timeout: 5)
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
    }

    /// A full-screen overlay (the pause) sits in front of the tab bar: the bar
    /// is hidden while it shows, the page pads its bottom action for the home
    /// indicator and not for a bar that is gone, and the bar returns when it
    /// closes.
    func testTabBarIsHiddenWhilePauseOverlayShows() {
        let bar = app.tabBars["nav.tabBar"]
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        let inset = page("inset: ")
        let shown = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'inset: ' AND NOT label CONTAINS ' 0px'")).firstMatch
        XCTAssertTrue(shown.waitForExistence(timeout: 5))
        let withBar = shown.label

        button("Pause overlay").tap()
        expectLine("last: pause overlay open")
        let resume = button("Request resume")
        XCTAssertTrue(resume.waitForExistence(timeout: 5))
        let gone = NSPredicate(format: "exists == false OR isHittable == false")
        expectation(for: gone, evaluatedWith: bar)
        waitForExpectations(timeout: 5)
        // The overlay's bottom padding is this inset: the home indicator alone.
        expectation(for: NSPredicate(format: "label != %@", withBar), evaluatedWith: inset)
        waitForExpectations(timeout: 5)

        resume.tap()
        expectLine("last: pause overlay closed")
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        expectation(for: NSPredicate(format: "isHittable == true"), evaluatedWith: bar)
        waitForExpectations(timeout: 5)
        expectation(for: NSPredicate(format: "label == %@", withBar), evaluatedWith: inset)
        waitForExpectations(timeout: 5)
    }

    func testAlertReturnsTheChosenAction() {
        button("Alert").tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10))
        XCTAssertTrue(alert.staticTexts["Game events"].exists, "the title comes from the string catalog")
        alert.buttons["OK"].firstMatch.tap()
        expectLine("last: alert ok")

        button("Alert").tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 10))
        app.alerts.firstMatch.buttons["Cancel"].firstMatch.tap()
        expectLine("last: alert cancel")
    }

    func testActionSheet() {
        button("Action sheet").tap()
        let review = app.buttons["sheet.review"].firstMatch
        XCTAssertTrue(review.waitForExistence(timeout: 10))
        review.tap()
        expectLine("last: sheet 0")

        button("Action sheet").tap()
        let cancel = app.buttons["sheet.cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        cancel.tap()
        expectLine("last: sheet null")
    }

    func testMenu() {
        button("Menu").tap()
        let item = app.buttons["menu.review"]
        XCTAssertTrue(item.waitForExistence(timeout: 10), "the menu did not open")
        item.tap()
        expectLine("last: menu review")
    }

    func testDatePicker() {
        button("Date picker").tap()
        let done = app.buttons["picker.done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10))
        done.tap()
        expectLine("last: date 2026-12-24T09:00:00+01:00[Europe/Paris]")

        button("Date picker").tap()
        let cancel = app.buttons["picker.cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        cancel.tap()
        expectLine("last: date null")
    }

    func testShareSheet() {
        button("Share").tap()
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 10), "the share sheet did not open")
        // The sheet is drawn by another process: swiping it down dismisses it.
        sheet.swipeDown(velocity: .fast)
        expectLine("last: share false")
    }
}
