import XCTest
@testable import App

/// The logic behind `diagnostics.lastSessionEnd` and `diagnostics.webViewCrashes`
/// (05 §9.4). The tests run inside the App host like the other AppTests:
/// `xcodebuild test -scheme AppTests -destination 'id=<simulator>'`.
final class SessionEndInferenceTests: XCTestCase {
    private let boot = Date(timeIntervalSince1970: 1_000_000)
    private let seen = Date(timeIntervalSince1970: 1_766_657_000.125)

    private func marker(
        _ state: SessionMarker.State,
        build: String = "42",
        os: String = "26.3",
        bootedAt: Date? = nil,
        memoryWarning: Bool = false
    ) -> SessionMarker {
        SessionMarker(
            state: state, at: seen, build: build, osVersion: os, bootedAt: bootedAt ?? boot, memoryWarning: memoryWarning
        )
    }

    private func infer(_ previous: SessionMarker?, crashedAt: Date? = nil, build: String = "42", os: String = "26.3") -> SessionEnd {
        SessionEndInference.infer(previous: previous, crashedAt: crashedAt, build: build, osVersion: os, bootedAt: boot)
    }

    func testFirstLaunchIsUnknownWithoutATime() {
        XCTAssertEqual(infer(nil), SessionEnd(kind: .unknown))
    }

    func testTerminatedIsClean() {
        XCTAssertEqual(infer(marker(.terminated)), SessionEnd(kind: .clean, at: "2025-12-25T10:03:20.125Z"))
    }

    func testCrashMarkWinsAndCarriesItsOwnTime() {
        let crashed = Date(timeIntervalSince1970: 1_766_657_100)
        for state in [SessionMarker.State.active, .background, .terminated] {
            XCTAssertEqual(
                infer(marker(state), crashedAt: crashed),
                SessionEnd(kind: .crash, at: "2025-12-25T10:05:00.000Z"), "\(state)"
            )
        }
        XCTAssertEqual(infer(nil, crashedAt: crashed).kind, .crash)
    }

    func testDyingInTheForegroundIsTheSystem() {
        XCTAssertEqual(infer(marker(.active)).kind, .killedBySystem)
    }

    func testDyingInTheBackgroundIsAForceQuitUnlessMemoryWasShort() {
        XCTAssertEqual(infer(marker(.background)).kind, .userForceQuit)
        XCTAssertEqual(infer(marker(.inactive)).kind, .userForceQuit)
        XCTAssertEqual(infer(marker(.background, memoryWarning: true)).kind, .killedBySystem)
    }

    func testARestartOrAnUpdateIsTheSystem() {
        XCTAssertEqual(infer(marker(.background, bootedAt: boot.addingTimeInterval(-3600))).kind, .killedBySystem)
        XCTAssertEqual(infer(marker(.background, build: "41")).kind, .killedBySystem)
        XCTAssertEqual(infer(marker(.background, os: "26.2")).kind, .killedBySystem)
        // Clock adjustments of the boot time are not a restart.
        XCTAssertEqual(infer(marker(.background, bootedAt: boot.addingTimeInterval(2))).kind, .userForceQuit)
        // A normal exit stays one across an update.
        XCTAssertEqual(infer(marker(.terminated, build: "41")).kind, .clean)
    }

    func testInstantsHaveThreeFractionDigitsAndZ() {
        XCTAssertEqual(SessionEndInference.instant(Date(timeIntervalSince1970: 0)), "1970-01-01T00:00:00.000Z")
        XCTAssertEqual(SessionEndInference.instant(seen), "2025-12-25T10:03:20.125Z")
    }

    // MARK: MetricKit

    private func payload(termination: String?) -> Data {
        var detail = ""
        if let termination { detail = #""terminationReason": "\#(termination)","# }
        return Data("""
        {"timeStampBegin": "2025-12-24 10:00:00 +0000", "timeStampEnd": "2025-12-25 10:30:00 +0000",
         "crashDiagnostics": [{"diagnosticMetaData": {\(detail) "exceptionType": 6, "signal": 5}}]}
        """.utf8)
    }

    func testPayloadsSayCrashOrWatchdog() {
        let crash = SessionEndInference.refinements(fromPayload: payload(termination: nil))
        XCTAssertEqual(crash.map(\.kind), [.crash])
        let watchdog = SessionEndInference.refinements(fromPayload: payload(termination: "Namespace FRONTBOARD, Code 0x8BADF00D"))
        XCTAssertEqual(watchdog.map(\.kind), [.anr])
        XCTAssertEqual(SessionEndInference.refinements(fromPayload: Data("not json".utf8)), [])
        XCTAssertEqual(SessionEndInference.refinements(fromPayload: Data(#"{"hangDiagnostics": [{}]}"#.utf8)), [])
    }

    func testAPayloadCoveringTheSessionUpgradesAGuess() {
        let guess = SessionEnd(kind: .killedBySystem, at: "2025-12-25T10:03:20.125Z")
        let refinements = SessionEndInference.refinements(fromPayload: payload(termination: nil))
        XCTAssertEqual(SessionEndInference.refine(guess, with: refinements), SessionEnd(kind: .crash, at: guess.at))
        let background = SessionEnd(kind: .userForceQuit, at: guess.at)
        XCTAssertEqual(SessionEndInference.refine(background, with: refinements).kind, .crash)
    }

    func testAPayloadOfAnotherPeriodOrAnExactAnswerChangesNothing() {
        let refinements = SessionEndInference.refinements(fromPayload: payload(termination: nil))
        let earlier = SessionEnd(kind: .killedBySystem, at: "2025-12-20T10:00:00.000Z")
        XCTAssertEqual(SessionEndInference.refine(earlier, with: refinements), earlier)
        let clean = SessionEnd(kind: .clean, at: "2025-12-25T10:03:20.125Z")
        XCTAssertEqual(SessionEndInference.refine(clean, with: refinements), clean)
        let unknownTime = SessionEnd(kind: .unknown)
        XCTAssertEqual(SessionEndInference.refine(unknownTime, with: refinements), unknownTime)
    }
}

final class SessionRecorderTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "dev.lcas.jetlagapp.tests.session"
    private let boot = Date(timeIntervalSince1970: 1_000_000)

    override func setUp() {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    private func recorder(build: String = "42", at seconds: TimeInterval) -> SessionRecorder {
        SessionRecorder(
            defaults: defaults, build: build, osVersion: "26.3", bootedAt: boot,
            now: { Date(timeIntervalSince1970: seconds) }
        )
    }

    func testTheNextLaunchReadsWhatTheLastOneLeft() {
        let first = recorder(at: 1_766_657_000)
        XCTAssertEqual(first.begin(state: .active, crashedAt: nil), SessionEnd(kind: .unknown))
        first.update(.background)

        let second = recorder(at: 1_766_658_000)
        XCTAssertEqual(
            second.begin(state: .active, crashedAt: nil),
            SessionEnd(kind: .userForceQuit, at: "2025-12-25T10:03:20.000Z")
        )
        XCTAssertEqual(second.lastSessionEnd.kind, .userForceQuit)
    }

    func testAMemoryWarningMakesABackgroundDeathTheSystems() {
        let first = recorder(at: 1_766_657_000)
        first.begin(state: .active, crashedAt: nil)
        first.noteMemoryWarning()
        first.update(.background)
        XCTAssertEqual(recorder(at: 1_766_658_000).begin(state: .active, crashedAt: nil).kind, .killedBySystem)
    }

    func testATerminatedSessionIsClean() {
        let first = recorder(at: 1_766_657_000)
        first.begin(state: .active, crashedAt: nil)
        first.update(.terminated)
        XCTAssertEqual(recorder(at: 1_766_658_000).begin(state: .active, crashedAt: nil).kind, .clean)
    }

    func testAnUpdateBetweenLaunchesIsTheSystems() {
        let first = recorder(build: "41", at: 1_766_657_000)
        first.begin(state: .active, crashedAt: nil)
        first.update(.background)
        XCTAssertEqual(recorder(build: "42", at: 1_766_658_000).begin(state: .active, crashedAt: nil).kind, .killedBySystem)
    }

    func testTheAnswerStaysWhileTheProcessRuns() {
        let first = recorder(at: 1_766_657_000)
        first.begin(state: .active, crashedAt: nil)
        first.update(.terminated)
        let second = recorder(at: 1_766_658_000)
        second.begin(state: .active, crashedAt: nil)
        second.update(.background)
        second.update(.active)
        XCTAssertEqual(second.lastSessionEnd.kind, .clean)
    }

    func testAMetricKitCrashUpgradesTheAnswer() {
        let first = recorder(at: 1_766_657_000)
        first.begin(state: .active, crashedAt: nil)
        let second = recorder(at: 1_766_658_000)
        XCTAssertEqual(second.begin(state: .active, crashedAt: nil).kind, .killedBySystem)
        let payload = Data("""
        {"timeStampBegin": "2025-12-24 10:00:00 +0000", "timeStampEnd": "2025-12-25 10:30:00 +0000",
         "crashDiagnostics": [{"diagnosticMetaData": {"exceptionType": 1, "signal": 11}}]}
        """.utf8)
        second.refine(withPayload: payload)
        XCTAssertEqual(second.lastSessionEnd.kind, .crash)
        // The refined answer is what is stored.
        let stored = defaults.data(forKey: SessionRecorder.lastKey).flatMap { try? JSONDecoder().decode(SessionEnd.self, from: $0) }
        XCTAssertEqual(stored?.kind, .crash)
    }
}

final class CrashMarkerTests: XCTestCase {
    func testAMarkIsReadOnceWithItsTime() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("crash-mark-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: url) }
        XCTAssertNil(CrashMarker.takePrevious(at: url))
        FileManager.default.createFile(atPath: url.path, contents: Data())
        XCTAssertNil(CrashMarker.takePrevious(at: url), "an empty file is no mark")
        try Data([1]).write(to: url)
        let time = Date(timeIntervalSince1970: 1_766_657_000)
        try FileManager.default.setAttributes([.modificationDate: time], ofItemAtPath: url.path)
        XCTAssertEqual(CrashMarker.takePrevious(at: url), time)
        XCTAssertNil(CrashMarker.takePrevious(at: url), "taking it empties the file")
    }
}

final class WebViewCrashLogTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "dev.lcas.jetlagapp.tests.webview"

    override func setUp() {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    private func date(_ seconds: TimeInterval) -> Date { Date(timeIntervalSince1970: seconds) }

    func testStartsEmpty() {
        let log = WebViewCrashLog(defaults: defaults)
        XCTAssertEqual(log.count, 0)
        XCTAssertEqual(log.recent, [])
        XCTAssertFalse(log.awaitingRecovery)
    }

    func testRecordsTerminationsAndTheirRecovery() {
        let log = WebViewCrashLog(defaults: defaults)
        log.recordTermination(at: date(1000))
        XCTAssertTrue(log.awaitingRecovery)
        log.recordRecovery(at: date(2500))
        XCTAssertFalse(log.awaitingRecovery)
        log.recordTermination(at: date(9000))
        XCTAssertEqual(log.count, 2)
        XCTAssertEqual(log.recent, [
            .init(at: date(1000), recoveredAt: date(2500)),
            .init(at: date(9000), recoveredAt: nil),
        ])
    }

    func testARecoveryIsRecordedOnce() {
        let log = WebViewCrashLog(defaults: defaults)
        WebViewCrashLog(defaults: defaults).recordRecovery(at: date(1))
        XCTAssertEqual(log.count, 0)
        log.recordTermination(at: date(1000))
        log.recordRecovery(at: date(2000))
        // Every later page load reports too.
        log.recordRecovery(at: date(3000))
        XCTAssertEqual(log.recent.first?.recoveredAt, date(2000))
    }

    func testSurvivesARestart() {
        WebViewCrashLog(defaults: defaults).recordTermination(at: date(1000))
        let later = WebViewCrashLog(defaults: defaults)
        XCTAssertEqual(later.count, 1)
        XCTAssertTrue(later.awaitingRecovery)
    }

    func testKeepsTheLastEntriesButCountsAll() {
        let log = WebViewCrashLog(defaults: defaults)
        for i in 0..<(WebViewCrashLog.maxRecent + 5) { log.recordTermination(at: date(Double(i) * 1000)) }
        XCTAssertEqual(log.count, WebViewCrashLog.maxRecent + 5)
        XCTAssertEqual(log.recent.count, WebViewCrashLog.maxRecent)
        XCTAssertEqual(log.recent.first?.at, date(5000))
    }

    func testIgnoresAStoredValueItCannotRead() {
        defaults.set(Data("not json".utf8), forKey: WebViewCrashLog.key)
        let log = WebViewCrashLog(defaults: defaults)
        XCTAssertEqual(log.count, 0)
        log.recordTermination(at: date(1))
        XCTAssertEqual(log.count, 1)
    }
}
