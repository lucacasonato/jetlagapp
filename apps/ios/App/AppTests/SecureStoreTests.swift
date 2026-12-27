import XCTest
@testable import App

/// `bridge.secureStore` on iOS: the Keychain wrapper the session lives in
/// (05 §4.6.2). Runs inside the App host, which has a Keychain.
final class SecureStoreTests: XCTestCase {
    private var store: SecureStore!

    override func setUpWithError() throws {
        store = SecureStore(service: "dev.lcas.jetlagapp.tests.\(UUID().uuidString)")
    }

    override func tearDownWithError() throws {
        try store.delete("session")
        try store.delete("other")
    }

    func testMissingKeyIsNil() throws {
        XCTAssertNil(try store.get("session"))
    }

    func testSetThenGet() throws {
        try store.set("session", #"{"userId":"u1"}"#)
        XCTAssertEqual(try store.get("session"), #"{"userId":"u1"}"#)
    }

    func testSetReplaces() throws {
        try store.set("session", "one")
        try store.set("session", "two")
        XCTAssertEqual(try store.get("session"), "two")
    }

    func testKeysAreSeparate() throws {
        try store.set("session", "a")
        try store.set("other", "b")
        XCTAssertEqual(try store.get("session"), "a")
        XCTAssertEqual(try store.get("other"), "b")
    }

    func testDeleteRemovesAndIsIdempotent() throws {
        try store.set("session", "a")
        try store.delete("session")
        XCTAssertNil(try store.get("session"))
        try store.delete("session")
    }

    func testAnotherInstanceReadsTheSameItem() throws {
        try store.set("session", "kept")
        let again = SecureStore(service: store.service)
        XCTAssertEqual(try again.get("session"), "kept")
    }

    func testUnicodeRoundTrips() throws {
        try store.set("session", "Zürich 🚆")
        XCTAssertEqual(try store.get("session"), "Zürich 🚆")
    }

    func testKeyRuleMatchesTheBridgeSchema() {
        XCTAssertTrue(SecureStore.isKey("session"))
        XCTAssertTrue(SecureStore.isKey("a.b-c_D9"))
        XCTAssertFalse(SecureStore.isKey(""))
        XCTAssertFalse(SecureStore.isKey("Session"))
        XCTAssertFalse(SecureStore.isKey("has space"))
        XCTAssertFalse(SecureStore.isKey("a" + String(repeating: "b", count: 64)))
    }
}
