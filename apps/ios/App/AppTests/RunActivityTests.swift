import XCTest
@testable import App

final class RunActivityTests: XCTestCase {
    private func state(sharing: GameActivityStateSharing = .sharing) -> GameActivityState {
        GameActivityState(
            gameId: "g1", role: .seeker, phase: .seeking,
            clock: GameActivityStateClock(direction: .up, at: "2026-12-25T10:00:00.000Z"),
            until: "2026-12-25T18:00:00.000Z",
            pendingDeadline: GameActivityStatePendingDeadline(
                messageKey: "native.liveActivity.deadline.answer.seeker", args: ["n": .number(2)], at: "2026-12-25T10:05:00.000Z"
            ),
            sharing: sharing
        )
    }

    func testBridgeStateBecomesActivityState() throws {
        let content = try XCTUnwrap(RunActivityController.contentState(of: state()))
        XCTAssertEqual(content.role, .seeker)
        XCTAssertEqual(content.phase, .seeking)
        XCTAssertEqual(content.sharing, .sharing)
        XCTAssertEqual(content.clock?.direction, .up)
        XCTAssertEqual(content.clock?.at, Date(timeIntervalSince1970: 1_798_192_800))
        XCTAssertEqual(content.deadline?.at, Date(timeIntervalSince1970: 1_798_193_100))
        XCTAssertEqual(content.deadline?.messageKey, "native.liveActivity.deadline.answer.seeker")
    }

    func testStoppedSharingIsKept() throws {
        let content = try XCTUnwrap(RunActivityController.contentState(of: state(sharing: .stopped)))
        XCTAssertEqual(content.sharing, .stopped)
    }

    func testBadTimesAreRefused() {
        var bad = state()
        bad.clock = GameActivityStateClock(direction: .down, at: "yesterday")
        XCTAssertNil(RunActivityController.contentState(of: bad))
    }

    func testContentStateRoundTripsAsActivityKitStoresIt() throws {
        let content = try XCTUnwrap(RunActivityController.contentState(of: state()))
        let data = try JSONEncoder().encode(content)
        XCTAssertEqual(try JSONDecoder().decode(RunActivityAttributes.ContentState.self, from: data), content)
    }

    func testCatalogHasTheTextTheActivityShows() {
        let keys = [
            "native.liveActivity.role.hider", "native.liveActivity.role.seeker",
            "native.liveActivity.phase.hiding", "native.liveActivity.phase.seeking", "native.liveActivity.phase.endgame",
            "native.liveActivity.phase.paused", "native.liveActivity.phase.rest",
            "native.liveActivity.clock.up", "native.liveActivity.clock.down",
            "native.liveActivity.sharing.sharing", "native.liveActivity.sharing.stopped", "native.liveActivity.sharing.off",
            "native.liveActivity.resume",
            "native.liveActivity.deadline.answer.hider", "native.liveActivity.deadline.answer.seeker",
        ]
        for key in keys {
            let text = Bundle.main.localizedString(forKey: key, value: nil, table: nil)
            XCTAssertNotEqual(text, key, key)
        }
    }
}
