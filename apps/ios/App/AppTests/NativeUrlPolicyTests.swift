import XCTest
@testable import App

/// 05 §13 N1: uploads and pack downloads only go to the API and the buckets.
final class NativeUrlPolicyTests: XCTestCase {
    private let policy = NativeUrlPolicy(
        apiHost: "api.example.com",
        bucketHosts: "media.example.com,maps.example.com:8443"
    )

    func testAllowsTheConfiguredOrigins() {
        XCTAssertTrue(policy.allows("https://api.example.com/v1/media"))
        XCTAssertTrue(policy.allows("https://media.example.com/bucket/key?X-Amz-Signature=abc&partNumber=2"))
        XCTAssertTrue(policy.allows("https://maps.example.com:8443/maps/pm/v1/file.pmtiles"))
        // Host names are case insensitive, and 443 is the default port.
        XCTAssertTrue(policy.allows("HTTPS://Media.Example.COM:443/key"))
    }

    func testRefusesOtherHosts() {
        XCTAssertFalse(policy.allows("https://evil.com/key"))
        XCTAssertFalse(policy.allows("https://example.com/key"))
        XCTAssertFalse(policy.allows("https://other.example.com/key"))
    }

    func testRefusesOtherSchemes() {
        XCTAssertFalse(policy.allows("http://media.example.com/key"))
        XCTAssertFalse(policy.allows("ftp://media.example.com/key"))
        XCTAssertFalse(policy.allows("file:///etc/passwd"))
        XCTAssertFalse(policy.allows("capacitor://media.example.com/key"))
        XCTAssertFalse(policy.allows("//media.example.com/key"))
        XCTAssertFalse(policy.allows("media.example.com/key"))
        XCTAssertFalse(policy.allows(""))
    }

    func testRefusesOtherPorts() {
        XCTAssertFalse(policy.allows("https://media.example.com:8443/key"))
        XCTAssertFalse(policy.allows("https://media.example.com:444/key"))
        XCTAssertFalse(policy.allows("https://maps.example.com/key"))
        XCTAssertFalse(policy.allows("https://maps.example.com:443/key"))
    }

    func testRefusesLookalikeHosts() {
        XCTAssertFalse(policy.allows("https://api.example.com.evil.com/key"))
        XCTAssertFalse(policy.allows("https://evil-api.example.com/key"))
        XCTAssertFalse(policy.allows("https://xapi.example.com/key"))
        XCTAssertFalse(policy.allows("https://media.example.com.evil.com:8443/key"))
        XCTAssertFalse(policy.allows("https://api.example.com./key"))
        XCTAssertFalse(policy.allows("https://api%2eexample.com/key"))
        XCTAssertFalse(policy.allows("https://api.example.com%2eevil.com/key"))
        // Cyrillic "а" in place of the Latin one.
        XCTAssertFalse(policy.allows("https://\u{0430}pi.example.com/key"))
    }

    func testRefusesUserInfoTricks() {
        XCTAssertFalse(policy.allows("https://api.example.com@evil.com/key"))
        XCTAssertFalse(policy.allows("https://api.example.com:443@evil.com/key"))
        XCTAssertFalse(policy.allows("https://user@api.example.com/key"))
        XCTAssertFalse(policy.allows("https://user:pass@api.example.com/key"))
        XCTAssertFalse(policy.allows("https://evil.com#@api.example.com/key"))
        XCTAssertFalse(policy.allows("https://evil.com?@api.example.com/key"))
        XCTAssertFalse(policy.allows("https://evil.com\\@api.example.com/key"))
        XCTAssertFalse(policy.allows("https://api.example.com\\.evil.com/key"))
    }

    func testRefusesUrlsWithWhitespaceAndControlCharacters() {
        XCTAssertFalse(policy.allows(" https://api.example.com/key"))
        XCTAssertFalse(policy.allows("https://api.example.com/key "))
        XCTAssertFalse(policy.allows("https://api.example.com/\nkey"))
        XCTAssertFalse(policy.allows("https://evil.com\t.api.example.com/key"))
    }

    func testRedirectsStayInsideTheAllowedOrigins() {
        XCTAssertTrue(policy.allowsRedirect(to: URL(string: "https://media.example.com/other-key")))
        XCTAssertFalse(policy.allowsRedirect(to: URL(string: "https://evil.com/key")))
        XCTAssertFalse(policy.allowsRedirect(to: URL(string: "http://media.example.com/key")))
        XCTAssertFalse(policy.allowsRedirect(to: URL(string: "https://media.example.com.evil.com/key")))
        XCTAssertFalse(policy.allowsRedirect(to: nil))
    }

    func testAnEmptyOrBrokenConfigurationAllowsNothing() {
        let empty = NativeUrlPolicy(apiHost: nil, bucketHosts: nil)
        XCTAssertFalse(empty.allows("https://api.example.com/key"))
        // An unresolved build setting is not a host.
        let broken = NativeUrlPolicy(
            apiHost: "$(JETLAG_API_HOST)",
            bucketHosts: "$(JETLAG_BUCKET_HOSTS), ,*,*.example.com,a:b:c,x:0,y:99999"
        )
        XCTAssertFalse(broken.allows("https://evil.com/key"))
        XCTAssertFalse(broken.allows("https://x.example.com/key"))
        XCTAssertFalse(broken.allows("https://example.com/key"))
    }

    func testLocalStackHostsOfADebugBuild() {
        let debug = NativeUrlPolicy(apiHost: "localhost:8443", bucketHosts: "localhost:9443")
        XCTAssertTrue(debug.allows("https://localhost:9443/bucket/key?X-Amz-Signature=abc"))
        XCTAssertTrue(debug.allows("https://localhost:8443/v1/health"))
        XCTAssertFalse(debug.allows("http://localhost:9443/key"))
        XCTAssertFalse(debug.allows("https://localhost:9444/key"))
        XCTAssertFalse(debug.allows("https://localhost/key"))
        XCTAssertFalse(debug.allows("https://127.0.0.1:9443/key"))
    }

    func testReadsTheBuildConfiguration() {
        // The test bundle runs inside the shell, so `Bundle.main` is its Info.plist.
        let built = NativeUrlPolicy.main
        XCTAssertFalse(built.allows("https://evil.com/key"))
        XCTAssertFalse(built.allows("http://localhost:9443/key"))
        let host = Bundle.main.object(forInfoDictionaryKey: "JetlagBucketHosts") as? String
        XCTAssertNotNil(host)
        XCTAssertFalse(host?.contains("$(") ?? true)
        if let first = host?.split(separator: ",").first {
            XCTAssertTrue(built.allows("https://\(first)/key"))
        }
    }

    // MARK: Plans and manifests, as `media.upload` and `packs.download` take them

    private func plan(thumb: String? = nil, upload: MultipartPlanUpload) -> MultipartPlan {
        MultipartPlan(mediaId: "m1", thumb: thumb.map { MultipartPlanThumb(url: $0) }, upload: upload)
    }

    private func multipart(_ urls: [String]) -> MultipartPlanUpload {
        .multipart(MultipartPlanUploadMultipart(
            uploadId: "u", partSize: 5,
            parts: urls.enumerated().map { MultipartPlanUploadMultipartPartsItem(n: $0.offset + 1, url: $0.element) },
            expiresAt: "2030-01-01T00:00:00Z"
        ))
    }

    func testAcceptsAPlanWithAllowedUrls() throws {
        try policy.validate(plan(
            thumb: "https://media.example.com/t",
            upload: .single(MultipartPlanUploadSingle(url: "https://media.example.com/s"))
        ))
        try policy.validate(plan(upload: multipart(["https://media.example.com/p1", "https://media.example.com/p2"])))
    }

    func testRefusesAPlanWithOneBadUrl() {
        XCTAssertThrowsError(try policy.validate(plan(
            upload: .single(MultipartPlanUploadSingle(url: "https://evil.com/s"))
        ))) { error in
            XCTAssertEqual((error as? MediaError)?.message, "url not allowed")
            XCTAssertEqual((error as? MediaError)?.code, "failed")
        }
        XCTAssertThrowsError(try policy.validate(plan(
            thumb: "http://media.example.com/t",
            upload: .single(MultipartPlanUploadSingle(url: "https://media.example.com/s"))
        )))
        XCTAssertThrowsError(try policy.validate(plan(
            upload: multipart(["https://media.example.com/p1", "https://media.example.com.evil.com/p2"])
        )))
    }

    private func manifest(_ urls: [String]) -> PackManifest {
        PackManifest(
            mapVersionId: "v1",
            files: urls.enumerated().map {
                PackManifestFilesItem(path: "maps/pm/v1/f\($0.offset).pmtiles", url: $0.element, sha256: "00", bytes: 1)
            },
            expiresAt: "2030-01-01T00:00:00Z"
        )
    }

    func testPackManifests() throws {
        try policy.validate(manifest(["https://maps.example.com:8443/a", "https://media.example.com/b"]))
        XCTAssertThrowsError(try policy.validate(manifest(["https://maps.example.com:8443/a", "https://evil.com/b"])))
        XCTAssertThrowsError(try policy.validate(manifest(["http://maps.example.com:8443/a"])))
        XCTAssertThrowsError(try policy.validate(manifest(["https://api.example.com@evil.com/a"])))
    }
}
