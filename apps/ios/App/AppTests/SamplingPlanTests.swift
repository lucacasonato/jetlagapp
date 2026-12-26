import XCTest
@testable import App

final class SamplingPlanTests: XCTestCase {
    private func sample(_ at: Int64, lat: Double = 47.0, lng: Double = 8.0, acc: Double = 5) -> LocationSample {
        LocationSample(at: at, lat: lat, lng: lng, accuracy: acc, speed: nil, heading: nil, altitude: nil, altitudeAccuracy: nil, source: .background)
    }

    func testProfilesMapToPlans() {
        let active = SamplingPlan.plan(for: .active)
        XCTAssertEqual(active?.minDistance, 15)
        XCTAssertEqual(active?.mode, .otherNavigation)
        let endgame = SamplingPlan.plan(for: .endgameHider)
        XCTAssertEqual(endgame?.minDistance, 5)
        XCTAssertEqual(endgame?.heartbeat, 60)
        XCTAssertEqual(endgame?.mode, .fitness)
        // Pauses, rests and off stop all updates and release the sessions.
        XCTAssertNil(SamplingPlan.plan(for: .paused))
        XCTAssertNil(SamplingPlan.plan(for: .rest))
        XCTAssertNil(SamplingPlan.plan(for: .off))
    }

    func testFirstFixIsKept() {
        var filter = SampleFilter(plan: SamplingPlan.plan(for: .active)!)
        XCTAssertEqual(filter.evaluate(sample(1_000)), .keep(moved: true))
    }

    func testCloseFixesAreDroppedUntilTheHeartbeat() {
        var filter = SampleFilter(plan: SamplingPlan.plan(for: .active)!)
        _ = filter.evaluate(sample(0))
        // About 1 m east.
        XCTAssertEqual(filter.evaluate(sample(5_000, lng: 8.0000132)), .drop(.tooClose))
        XCTAssertEqual(filter.evaluate(sample(59_000, lng: 8.0000132)), .drop(.tooClose))
        XCTAssertEqual(filter.evaluate(sample(60_000, lng: 8.0000132)), .keep(moved: false))
    }

    func testMovingPastTheFilterKeepsTheFix() {
        var filter = SampleFilter(plan: SamplingPlan.plan(for: .active)!)
        _ = filter.evaluate(sample(0))
        // About 20 m east: past 15 m.
        XCTAssertEqual(filter.evaluate(sample(5_000, lng: 8.000264)), .keep(moved: true))
    }

    func testEndgameHiderKeepsFiveMeterSteps() {
        var filter = SampleFilter(plan: SamplingPlan.plan(for: .endgameHider)!)
        _ = filter.evaluate(sample(0))
        // About 6.6 m east: kept by the 5 m filter, dropped by the 15 m one.
        XCTAssertEqual(filter.evaluate(sample(3_000, lng: 8.00009)), .keep(moved: true))
        var active = SampleFilter(plan: SamplingPlan.plan(for: .active)!)
        _ = active.evaluate(sample(0))
        XCTAssertEqual(active.evaluate(sample(3_000, lng: 8.00009)), .drop(.tooClose))
    }

    func testBadFixesAreDropped() {
        var filter = SampleFilter(plan: SamplingPlan.plan(for: .active)!)
        XCTAssertEqual(filter.evaluate(sample(0, acc: -1)), .drop(.invalid))
        XCTAssertEqual(filter.evaluate(sample(0, lat: 91)), .drop(.invalid))
        XCTAssertEqual(filter.evaluate(sample(0, acc: 201)), .drop(.inaccurate))
        XCTAssertEqual(filter.evaluate(sample(10, acc: 200)), .keep(moved: true))
        XCTAssertEqual(filter.evaluate(sample(10, lng: 9)), .drop(.notNewer))
        XCTAssertEqual(filter.evaluate(sample(5, lng: 9)), .drop(.notNewer))
    }

    func testDistance() {
        let a = sample(0, lat: 0, lng: 0)
        let b = sample(1, lat: 0, lng: 1)
        XCTAssertEqual(SampleFilter.meters(from: a, to: b), 111_195, accuracy: 50)
        XCTAssertEqual(SampleFilter.meters(from: a, to: a), 0, accuracy: 0.001)
    }
}
