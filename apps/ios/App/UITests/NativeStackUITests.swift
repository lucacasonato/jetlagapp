import XCTest

/// The native navigation stack (05 §1.4): pushes, the back button and the
/// edge swipe with the keyboard up, a deep link, back guards and tabs. Needs
/// the local stack (the signed-in tests read the sign-in code from Mailpit)
/// and a Debug build of the app. Set `TEST_RUNNER_JETLAG_NATIVE_STACK_UI_TESTS=1`
/// on the xcodebuild command; CI's navigation run skips it. Each step logs a
/// `NATSTACK` line, to find it in a screen recording.
@MainActor
final class NativeStackUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "dev.lcas.jetlagapp")
    /// The stack's Mailpit; `TEST_RUNNER_JETLAG_NATIVE_STACK_MAILPIT` for a
    /// stack started with `JETLAG_PORT_OFFSET`.
    private let mailpit = URL(
        string: ProcessInfo.processInfo.environment["JETLAG_NATIVE_STACK_MAILPIT"] ?? "http://localhost:8025")!

    override func setUp() async throws {
        continueAfterFailure = false
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["JETLAG_NATIVE_STACK_UI_TESTS"] == "1",
            "needs the local stack and a Debug build of the app"
        )
        app.terminate()
    }

    // MARK: Helpers

    private func button(_ name: String) -> XCUIElement { app.webViews.buttons[name].firstMatch }

    private func text(_ label: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func field(_ label: String) -> XCUIElement {
        app.webViews.textFields.matching(NSPredicate(format: "label == %@ OR placeholderValue == %@", label, label)).firstMatch
    }

    private func tap(_ element: XCUIElement, _ what: String, timeout: TimeInterval = 20) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "no \(what): \(app.debugDescription)")
        element.tap()
    }

    private func mark(_ name: String) {
        NSLog("NATSTACK %@", name)
    }

    private func pause(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    private var navTitle: String? {
        let bar = app.navigationBars.firstMatch
        return bar.exists ? bar.identifier : nil
    }

    private func waitForTitle(_ title: String, timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let bar = app.navigationBars[title]
        XCTAssertTrue(bar.waitForExistence(timeout: timeout), "bar is not \(title): \(navTitle ?? "none")", file: file, line: line)
    }

    /// A swipe from the left edge to `to` (share of the width), at `speed`
    /// points per second, holding `hold` seconds before lifting.
    private func edgeSwipe(to: CGFloat, speed: CGFloat, hold: TimeInterval) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 2, dy: 0))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: to, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: XCUIGestureVelocity(speed), thenHoldForDuration: hold)
    }

    private var keyboardUp: Bool { app.keyboards.firstMatch.exists }

    /// The profile's account row: the name and the email.
    private var accountRow: XCUIElement {
        app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "@example.test")).firstMatch
    }

    /// The six-digit code in the newest mail to `address`.
    private struct MailSearch: Decodable {
        struct Message: Decodable {
            let ID: String
            let Snippet: String
        }
        let messages: [Message]?
    }

    private func mails(to address: String) async throws -> [MailSearch.Message] {
        let query = "to:\"\(address)\"".addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!
        let (data, _) = try await URLSession.shared.data(from: URL(string: "\(mailpit)/api/v1/search?query=\(query)")!)
        return try JSONDecoder().decode(MailSearch.self, from: data).messages ?? []
    }

    /// The six-digit code in the first mail to `address` that is not in `seen`.
    private func mailedCode(to address: String, seen: Set<String> = []) async throws -> String {
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline {
            for message in try await mails(to: address) where !seen.contains(message.ID) {
                if let range = message.Snippet.range(of: "\\b\\d{6}\\b", options: .regularExpression) {
                    return String(message.Snippet[range])
                }
            }
            try await Task.sleep(for: .milliseconds(500))
        }
        // No new mail (a code sent a moment ago is still good): the newest.
        if let message = try await mails(to: address).first,
           let range = message.Snippet.range(of: "\\b\\d{6}\\b", options: .regularExpression)
        {
            return String(message.Snippet[range])
        }
        struct NoCode: Error { let address: String }
        throw NoCode(address: address)
    }

    /// Signs a new account in and lands on the games tab: through the dev
    /// issuer's Google chooser when `JETLAG_NATIVE_STACK_GOOGLE=1`, else by email.
    private func signIn() async throws {
        app.launch()
        // The session outlives the app (CLI-07): a signed-in run starts home.
        let welcome = button("Get started")
        let deadline = Date().addingTimeInterval(30)
        while !welcome.exists, !app.tabBars.firstMatch.exists, Date() < deadline { pause(0.5) }
        if app.tabBars.firstMatch.exists { return }
        tap(welcome, "Welcome", timeout: 30)
        if ProcessInfo.processInfo.environment["JETLAG_NATIVE_STACK_GOOGLE"] == "1" {
            try signInWithGoogle("Ada Lovelace")
            return
        }
        try await signInByEmail("stack-\(Int(Date().timeIntervalSince1970))@example.test")
    }

    /// From Welcome: signs a fixture identity of the dev issuer in.
    private func signInWithGoogle(_ fixture: String) throws {
        // "Continue with Google" since DS-17, "Sign in with Google" before.
        let google = app.webViews.buttons
            .matching(NSPredicate(format: "label ENDSWITH %@", "with Google")).firstMatch
        tap(google, "Google sign-in")
        let consent = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Continue"]
        if consent.waitForExistence(timeout: 10) { consent.tap() }
        let safari = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let choice = safari.links.matching(NSPredicate(format: "label CONTAINS %@", fixture)).firstMatch
        tap(choice, "the dev issuer's chooser")
        try finishNewAccount()
    }

    /// From Welcome: signs `address` in with the code Mailpit received.
    private func signInByEmail(_ address: String) async throws {
        tap(button("Continue with email"), "email sign-in")
        let email = field("Email address")
        tap(email, "email field")
        // Let the keyboard settle: keys typed while it rises can go missing.
        // The web stack ends its push transition by moving focus, so a tap
        // made during it can lose the keyboard; tap again once it has settled.
        pause(1)
        if !app.keyboards.firstMatch.exists { tap(email, "email field"); pause(1) }
        email.typeText(address)
        let seen = Set(try await mails(to: address).map(\.ID))
        tap(button("Send code"), "Send code")
        let code = try await mailedCode(to: address, seen: seen)
        let codeField = field("Code from the email")
        tap(codeField, "code field")
        codeField.typeText(code)
        try finishNewAccount()
    }

    /// The passkey offer, the name and the unlock question of a new account.
    private func finishNewAccount() throws {
        let steps = ["Not now", "No, or not with me right now", "Got it", "Continue"]
        let deadline = Date().addingTimeInterval(60)
        while !app.tabBars.firstMatch.exists, Date() < deadline {
            let name = field("Display name")
            if name.exists, (name.value as? String ?? "").isEmpty {
                name.tap()
                name.typeText("Ada")
            }
            if let step = steps.map(button).first(where: { $0.exists && $0.isHittable }) {
                step.tap()
            }
            pause(1.5)
        }
        XCTAssertTrue(app.tabBars.firstMatch.exists, "not home after sign-in: \(app.debugDescription)")
    }

    /// Launches the app signed out, signing out first if a session is left.
    private func launchSignedOut() {
        app.launch()
        let welcome = button("Get started")
        let deadline = Date().addingTimeInterval(30)
        while !welcome.exists, !app.tabBars.firstMatch.exists, Date() < deadline { pause(0.5) }
        guard app.tabBars.firstMatch.exists else { return }
        app.tabBars.firstMatch.buttons["Profile"].tap()
        tap(accountRow, "Account row")
        tap(button("Sign out of this device"), "sign-out row")
        // The dialog's "Sign out". The Profile screen has a "Sign out" row too,
        // and the screens left behind stay in the page as copies: the first
        // match can be one of those, off screen, and a tap on it goes nowhere.
        let matches = app.webViews.buttons.matching(NSPredicate(format: "label == %@", "Sign out"))
        var confirm: XCUIElement?
        let shown = Date().addingTimeInterval(20)
        while confirm == nil, Date() < shown {
            confirm = matches.allElementsBoundByIndex.first { $0.isHittable }
            if confirm == nil { pause(0.25) }
        }
        guard let confirm else { return XCTFail("no sign-out dialog: \(app.debugDescription)") }
        confirm.tap()
        XCTAssertTrue(welcome.waitForExistence(timeout: 20), "not signed out")
    }

    private func snap(_ name: String) {
        let dir = "/tmp/NAT-10-shots/game-\(ProcessInfo.processInfo.environment["JETLAG_NATIVE_STACK_SHOTS"] ?? "run")"
        let path = "\(dir)/\(name).png"
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: path))
    }

    /// A running game (`TEST_RUNNER_JETLAG_NATIVE_STACK_GAME`, from
    /// `tools/simbot/src/seed-game.ts` with the dev issuer's fixture emails,
    /// and `..._GAME_PLAYER`, the fixture's name): the game shell's insets, one
    /// sheet however often the tabs switch, and the feed's composer on the
    /// keyboard.
    func testGameShell() async throws {
        let env = ProcessInfo.processInfo.environment
        guard env["JETLAG_NATIVE_STACK_GAME"] != nil, let fixture = env["JETLAG_NATIVE_STACK_GAME_PLAYER"] else {
            throw XCTSkip("needs a seeded game")
        }
        launchSignedOut()
        tap(button("Get started"), "Welcome", timeout: 30)
        if fixture.hasPrefix("email:") {
            try await signInByEmail(String(fixture.dropFirst(6)))
        } else {
            try signInWithGoogle(fixture)
        }
        // In from the Games tab, as a player does: the game's panels come in
        // at their place.
        app.terminate()
        app.launch()
        let back = app.webViews.buttons["Return to game"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 30), "no running game on the Games tab")
        pause(2)
        snap("games")
        let rootTabs = app.tabBars.firstMatch
        for tab in ["Maps", "Rules", "Profile"] {
            rootTabs.buttons[tab].tap()
            pause(1.5)
            snap("root-\(tab.lowercased())")
        }
        rootTabs.buttons["Games"].tap()
        XCTAssertTrue(back.waitForExistence(timeout: 10), "not back on the Games tab")
        pause(1.5)
        mark("enter game")
        back.tap()
        let tabs = app.tabBars.firstMatch
        XCTAssertTrue(tabs.buttons["Feed"].waitForExistence(timeout: 30), "no game tabs")
        pause(4)
        snap("map")
        let station = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Where are you"))
        for round in 1...3 {
            tabs.buttons["Feed"].tap()
            pause(1.5)
            tabs.buttons["Map"].tap()
            pause(2)
            XCTAssertLessThanOrEqual(station.count, 1, "sheets pile up after \(round) switches")
        }
        snap("map-after-switches")
        // A sheet that peeks: open, then peeked, then open again.
        let peek = app.webViews.buttons["Peek"].firstMatch
        if peek.exists {
            peek.tap()
            pause(1.5)
            snap("sheet-peek")
            let show = app.webViews.buttons["Show"].firstMatch
            if show.waitForExistence(timeout: 3) {
                show.tap()
                pause(1.5)
                snap("sheet-open")
            }
        }
        tabs.buttons["Feed"].tap()
        pause(2)
        snap("feed")
        let composer = app.webViews.textViews.firstMatch.exists ? app.webViews.textViews.firstMatch : app.webViews.textFields.firstMatch
        mark("feed keyboard open")
        composer.tap()
        pause(2)
        snap("feed-keyboard")
        XCTAssertFalse(app.toolbars.firstMatch.exists, "the form accessory bar shows")
        mark("feed keyboard close")
        app.webViews.staticTexts.firstMatch.tap()
        pause(2)
        mark("done")
    }

    // MARK: Signed out

    /// The email screen focuses its field as it mounts: the keyboard comes up
    /// with that screen, not over the one it leaves.
    func testKeyboardComesWithThePushedScreen() {
        launchSignedOut()
        tap(button("Get started"), "Welcome", timeout: 30)
        waitForTitle("Sign in")
        pause(1)
        mark("push email")
        button("Continue with email").tap()
        // Still on the screen that is leaving: no keyboard yet.
        XCTAssertFalse(keyboardUp && navTitle == "Sign in", "keyboard over the screen that is leaving")
        waitForTitle("Your email")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "no keyboard on the email screen")
        pause(1)
        // The action pinned to the bottom sits above the keyboard.
        let send = button("Send code")
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY, "Send code under the keyboard")
        // No bar of previous, next and Done above the keyboard.
        XCTAssertFalse(app.toolbars.firstMatch.exists, "the form accessory bar shows")
        // A tap outside the field closes the keyboard.
        mark("keyboard close")
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "We send a code")).firstMatch.tap()
        pause(1.5)
        XCTAssertFalse(keyboardUp, "the keyboard stayed up")
        // A tap into the field opens it again: Send code lands above it once.
        mark("keyboard reopen")
        field("Email address").tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "no keyboard after a tap")
        pause(1.5)
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY, "Send code under the keyboard")
        mark("done")
    }

    /// Back to a root screen, which has no native bar (it draws its own
    /// title): the bar leaves with the screen, the back button keeps its place.
    func testSwipeBackToARoot() {
        launchSignedOut()
        tap(button("Get started"), "Welcome", timeout: 30)
        waitForTitle("Sign in")
        pause(1)
        mark("slow swipe to root")
        edgeSwipe(to: 0.75, speed: 200, hold: 0.3)
        pause(1.5)
        XCTAssertTrue(button("Get started").waitForExistence(timeout: 5), "not back on Welcome")

        tap(button("Get started"), "Welcome")
        waitForTitle("Sign in")
        pause(1)
        mark("cancelled swipe to root")
        edgeSwipe(to: 0.3, speed: 200, hold: 0.8)
        pause(1.5)
        waitForTitle("Sign in")

        mark("fast swipe to root")
        edgeSwipe(to: 0.4, speed: 3000, hold: 0)
        pause(1.5)
        XCTAssertTrue(button("Get started").waitForExistence(timeout: 5), "not back on Welcome")

        tap(button("Get started"), "Welcome")
        waitForTitle("Sign in")
        pause(1)
        mark("back button to root")
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)
        XCTAssertTrue(button("Get started").waitForExistence(timeout: 5), "not back on Welcome")
        mark("done")
    }

    func testSwipesWithTheKeyboardUp() {
        launchSignedOut()
        tap(button("Get started"), "Welcome", timeout: 30)
        tap(button("Continue with email"), "email sign-in")
        waitForTitle("Your email")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        pause(1)

        mark("cancelled swipe")
        edgeSwipe(to: 0.3, speed: 200, hold: 0.8)
        pause(1.5)
        waitForTitle("Your email")
        XCTAssertTrue(keyboardUp, "a cancelled swipe keeps the keyboard")
        XCTAssertTrue(button("Send code").isHittable, "Send code moved under the keyboard")

        mark("slow swipe")
        edgeSwipe(to: 0.75, speed: 250, hold: 0.3)
        pause(1.5)
        waitForTitle("Sign in")
        XCTAssertFalse(keyboardUp, "the keyboard left with the screen")

        tap(button("Continue with email"), "email sign-in")
        waitForTitle("Your email")
        pause(1.5)
        mark("fast swipe")
        edgeSwipe(to: 0.4, speed: 3000, hold: 0)
        pause(1.5)
        waitForTitle("Sign in")
        XCTAssertFalse(keyboardUp)

        tap(button("Continue with email"), "email sign-in")
        waitForTitle("Your email")
        pause(1.5)
        mark("back button")
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)
        waitForTitle("Sign in")
        XCTAssertFalse(keyboardUp)
        mark("done")
    }

    /// A deep link opens with its parents below it, drawn: the swipe shows
    /// the rules list, not a blank screen.
    func testDeepLinkHasItsParentsBelow() {
        app.launchArguments = ["-uiTestStartPath", "/rules/hiding"]
        app.launch()
        waitForTitle("Hiding", timeout: 30)
        pause(2)
        mark("deep link swipe")
        edgeSwipe(to: 0.75, speed: 250, hold: 0.3)
        pause(2)
        XCTAssertTrue(text("Rules").waitForExistence(timeout: 10), "not on the rules list")
        mark("done")
    }

    /// Rules › Quickstart back to the rules list: the back button keeps its
    /// inset from the page's edge while the page slides away, on a slow
    /// swipe, a cancelled one and the back button.
    func testRuleBackToTheRulesList() {
        app.launchArguments = ["-uiTestStartPath", "/rules/quickstart"]
        app.launch()
        waitForTitle("Quickstart", timeout: 30)
        pause(2)
        mark("rule slow swipe")
        edgeSwipe(to: 0.9, speed: 120, hold: 0.3)
        pause(2)
        let row = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(
                format: "label == %@ OR (label BEGINSWITH %@ AND label CONTAINS %@)",
                "Quickstart", "Quickstart", "articles")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "not on the rules list")

        mark("rule push")
        row.tap()
        waitForTitle("Quickstart")
        pause(1.5)
        mark("rule cancelled swipe")
        edgeSwipe(to: 0.45, speed: 120, hold: 0.8)
        pause(1.5)
        waitForTitle("Quickstart")

        mark("rule back button")
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "not on the rules list")
        mark("done")
    }

    // MARK: Signed in

    func testSignedInStack() async throws {
        try await signIn()
        let tabs = app.tabBars.firstMatch
        tabs.buttons["Games"].tap()
        pause(1)

        mark("push join")
        tap(button("Join with a code"), "Join with a code")
        pause(1.5)
        waitForTitle("Join a game")
        pause(1)
        mark("join keyboard close")
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Enter the six characters")).firstMatch.tap()
        pause(1.5)
        mark("swipe back from join")
        edgeSwipe(to: 0.75, speed: 250, hold: 0.3)
        pause(1.5)
        XCTAssertEqual(app.navigationBars.count, 0, "still on the join screen")

        mark("profile tab")
        tabs.buttons["Profile"].tap()
        pause(1.5)
        mark("tab switch back to games")
        tabs.buttons["Games"].tap()
        pause(1.5)
        tap(button("Join with a code"), "Join with a code")
        waitForTitle("Join a game")
        mark("tab switch away from a pushed screen")
        tabs.buttons["Rules"].tap()
        pause(1.5)
        XCTAssertEqual(app.navigationBars.count, 0, "a tab root shows its own large title")
        mark("done")
    }

    /// An open dialog takes back: the swipe does nothing and the back button
    /// closes the dialog. Then back pops as usual.
    func testDialogGuardsBack() async throws {
        try await signIn()
        app.tabBars.firstMatch.buttons["Profile"].tap()
        tap(accountRow, "Account row")
        waitForTitle("Account")
        tap(button("Sign out of this device"), "sign-out row")
        let cancel = button("Cancel")
        XCTAssertTrue(cancel.waitForExistence(timeout: 5), "no dialog: \(app.debugDescription)")
        pause(1)
        mark("guarded swipe")
        edgeSwipe(to: 0.75, speed: 250, hold: 0.3)
        pause(1.5)
        waitForTitle("Account")
        XCTAssertTrue(cancel.exists, "the swipe closed the dialog or left the screen")
        mark("guarded back button")
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)
        waitForTitle("Account")
        XCTAssertFalse(cancel.exists, "the back button did not close the dialog")
        mark("back button pops")
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)
        XCTAssertEqual(app.navigationBars.count, 0, "not back on the profile tab")
        mark("done")
    }

    /// How light the screen is at a point, from 0 (black) to 1 (white).
    private func lightness(at point: CGPoint) -> CGFloat {
        let shot = XCUIScreen.main.screenshot().image
        guard let image = shot.cgImage else { return -1 }
        let scale = CGFloat(image.width) / shot.size.width
        var pixel = [UInt8](repeating: 0, count: 4)
        let space = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return -1 }
        context.draw(
            image,
            in: CGRect(
                x: -point.x * scale, y: -(CGFloat(image.height) - point.y * scale),
                width: CGFloat(image.width), height: CGFloat(image.height)))
        return (CGFloat(pixel[0]) + CGFloat(pixel[1]) + CGFloat(pixel[2])) / (3 * 255)
    }

    /// The appearance setting reaches the native chrome: chosen in the page,
    /// it styles the stack's bar and the tab bar against the system's own
    /// (the simulator runs dark).
    func testAppearanceStylesTheNativeChrome() async throws {
        try await signIn()
        app.tabBars.firstMatch.buttons["Profile"].tap()
        let preferences = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH %@", "Preferences")).firstMatch
        tap(preferences, "Preferences row")
        waitForTitle("Preferences")
        let bar = app.navigationBars.firstMatch
        let back = bar.buttons.firstMatch
        let tabs = app.tabBars.firstMatch
        // Off the chevron and off the tab items: the glass itself.
        let backGlass = { CGPoint(x: back.frame.minX + 7, y: back.frame.midY) }
        let tabGlass = { CGPoint(x: tabs.frame.minX + 6, y: tabs.frame.midY) }
        // A segmented control: its options are radio buttons, not buttons.
        let option = { (label: String) in
            self.app.webViews.descendants(matching: .any)
                .matching(NSPredicate(format: "label == %@", label)).firstMatch
        }
        defer {
            option("System").tap()
            pause(1)
        }
        option("Light").tap()
        pause(1.5)
        snap("appearance-light")
        XCTAssertGreaterThan(lightness(at: backGlass()), 0.6, "the back button is not light")
        XCTAssertGreaterThan(lightness(at: tabGlass()), 0.6, "the tab bar is not light")
        option("Dark").tap()
        pause(1.5)
        snap("appearance-dark")
        XCTAssertLessThan(lightness(at: backGlass()), 0.4, "the back button is not dark")
        XCTAssertLessThan(lightness(at: tabGlass()), 0.4, "the tab bar is not dark")
    }
}
