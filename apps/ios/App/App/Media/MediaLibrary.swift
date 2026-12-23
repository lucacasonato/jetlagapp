import Foundation

/// Why a media call failed. `code` is one of the bridge's error codes.
enum MediaError: Error {
    case permissionDenied(String)
    case cancelled
    case notFound(String)
    case busy(String)
    case failed(String)
    case unsupported(String)

    var code: String {
        switch self {
        case .permissionDenied: "permissionDenied"
        case .cancelled: "cancelled"
        case .notFound: "notFound"
        case .busy: "busy"
        case .failed: "failed"
        case .unsupported: "unsupported"
        }
    }

    var message: String {
        switch self {
        case .permissionDenied(let m), .notFound(let m), .busy(let m), .failed(let m), .unsupported(let m): m
        case .cancelled: "cancelled"
        }
    }
}

/// Where captured files live (05 §3.4, §13): the app's private Application
/// Support directory, left out of backups. Nothing is ever written to shared
/// storage, and only files that went through `MediaStripper` end up here.
///
/// Layout: `<root>/files/<fileId>/main.<ext>` and `thumb.jpg`, and
/// `<root>/uploads/<mediaId>.json` for upload state.
struct MediaLibrary: Sendable {
    let root: URL

    static let shared = MediaLibrary(root: defaultRoot())

    private static func defaultRoot() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("jetlag-media", isDirectory: true)
    }

    var filesDirectory: URL { root.appendingPathComponent("files", isDirectory: true) }
    var uploadsDirectory: URL { root.appendingPathComponent("uploads", isDirectory: true) }
    var partsDirectory: URL { root.appendingPathComponent("parts", isDirectory: true) }

    /// Ids come from the web layer and become path components.
    static func isSafeId(_ id: String) -> Bool {
        !id.isEmpty && id.count <= 64 && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }

    func newFileId() -> String { UUID().uuidString.lowercased() }

    func directory(for fileId: String) throws -> URL {
        guard Self.isSafeId(fileId) else { throw MediaError.notFound("bad file id") }
        return filesDirectory.appendingPathComponent(fileId, isDirectory: true)
    }

    func thumbURL(for fileId: String) throws -> URL {
        try directory(for: fileId).appendingPathComponent("thumb.jpg")
    }

    func mainURL(for fileId: String, ext: String) throws -> URL {
        try directory(for: fileId).appendingPathComponent("main.\(ext)")
    }

    /// The stored file, whatever its extension.
    func existingMainURL(for fileId: String) throws -> URL {
        let dir = try directory(for: fileId)
        let names = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        guard let name = names.first(where: { $0.hasPrefix("main.") }) else {
            throw MediaError.notFound("no file \(fileId)")
        }
        return dir.appendingPathComponent(name)
    }

    func uploadRecordURL(mediaId: String) throws -> URL {
        guard Self.isSafeId(mediaId) else { throw MediaError.notFound("bad media id") }
        return uploadsDirectory.appendingPathComponent("\(mediaId).json")
    }

    /// Creates the directory for a new file. Background uploads read it while
    /// the device is locked, so it is readable after the first unlock.
    func makeDirectory(for fileId: String) throws -> URL {
        let dir = try directory(for: fileId)
        try prepare(directory: filesDirectory)
        try FileManager.default.createDirectory(
            at: dir, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        return dir
    }

    func prepareUploadDirectories() throws {
        try prepare(directory: uploadsDirectory)
        try prepare(directory: partsDirectory)
    }

    private func prepare(directory: URL) throws {
        var url = directory
        try FileManager.default.createDirectory(
            at: url, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        var rootURL = root
        try? rootURL.setResourceValues(values)
    }

    func remove(fileId: String) {
        guard let dir = try? directory(for: fileId) else { return }
        try? FileManager.default.removeItem(at: dir)
    }
}
