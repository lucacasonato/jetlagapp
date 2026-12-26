import XCTest
@testable import App

/// 05 §1.7: the courier sends only to the API, on the courier route.
final class CourierRulesTests: XCTestCase {
    private let policy = NativeUrlPolicy(apiHost: "api.example.com", bucketHosts: "media.example.com")
    private let origin = "https://api.example.com"

    func testAllowsTheCourierRouteWithAValidGameId() {
        XCTAssertTrue(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents"))
        XCTAssertTrue(CourierRules.isAllowedPath("/v1/games/0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e/courier/intents"))
        XCTAssertTrue(CourierRules.isAllowedPath("/v1/media/med_01/complete"))
    }

    func testRefusesTheIntentsRouteAndOtherPaths() {
        // A courier token on `/intents` gets 403.
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents/"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/locations"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/locations"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/../courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games//courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/a/b/courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents/x"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/media/med_01/courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v2/games/gam_01/courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("//evil.example/v1/games/g/courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath("https://evil.example/v1/games/g/courier/intents"))
        XCTAssertFalse(CourierRules.isAllowedPath(""))
    }

    func testRefusesQueryStringsAndFragments() {
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents?x=1"))
        XCTAssertFalse(CourierRules.isAllowedPath("/v1/games/gam_01/courier/intents#x"))
        XCTAssertNil(CourierRules.url(origin: origin, path: "/v1/games/gam_01/courier/intents?x=1", policy: policy))
    }

    func testBuildsTheUrlOnlyForTheConfiguredApiOrigin() {
        let path = "/v1/games/gam_01/courier/intents"
        XCTAssertEqual(CourierRules.url(origin: origin, path: path, policy: policy)?.absoluteString, origin + path)
        XCTAssertNil(CourierRules.url(origin: "https://evil.example.com", path: path, policy: policy))
        XCTAssertNil(CourierRules.url(origin: "http://api.example.com", path: path, policy: policy))
        XCTAssertNil(CourierRules.url(origin: "https://api.example.com:8443", path: path, policy: policy))
        XCTAssertNil(CourierRules.url(origin: origin, path: "/v1/games/gam_01/intents", policy: policy))
        XCTAssertNotNil(CourierRules.url(origin: "https://api.example.com:443", path: path, policy: policy))
    }

    func testHeadersMustCarryTheRequestIdAsKey() {
        let id = "0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e"
        let ok = CourierRules.headers(["Idempotency-Key": id, "Authorization": "Bearer t"], id: id)
        XCTAssertEqual(ok?["idempotency-key"], id)
        XCTAssertNil(CourierRules.headers(["Authorization": "Bearer t"], id: id))
        XCTAssertNil(CourierRules.headers(["Idempotency-Key": id, "Host": "evil.example"], id: id))
    }
}
