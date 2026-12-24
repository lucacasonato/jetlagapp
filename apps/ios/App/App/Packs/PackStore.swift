import CryptoKit
import Foundation

/// Where offline map packs live (05 §4.6.6): the app's Application Support
/// directory, left out of backups.
///
/// Layout, with `<id>` the map version id and `<name>` the last segment of a
/// file's object key (`<sha256>.<ext>`, so a name identifies its bytes):
///
///     packs/<id>/<name>               a complete pack, plus `complete.json`
///     packs/<id>.part/job.json        a download in progress
///     packs/<id>.part/<name>          a finished file of that download
///     packs/<id>.part/<name>.part     the file being assembled from chunks
///     packs/<id>.part/chunks/<name>.<n>   a chunk that arrived, not yet checked
struct PackStore: Sendable {
    let root: URL

    static let shared = PackStore(root: defaultRoot())

    private static func defaultRoot() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("jetlag-packs", isDirectory: true)
    }

    /// Ids and names come from the web layer or the page and become path components.
    static func isSafeName(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 160, name != ".", name != ".." else { return false }
        return name.unicodeScalars.allSatisfy { scalar in
            scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || "_.-".unicodeScalars.contains(scalar))
        }
    }

    func directory(_ id: String) -> URL { root.appendingPathComponent(id, isDirectory: true) }
    func stagingDirectory(_ id: String) -> URL { root.appendingPathComponent("\(id).part", isDirectory: true) }
    func retiredDirectory(_ id: String) -> URL { root.appendingPathComponent("\(id).old", isDirectory: true) }

    func prepareRoot() {
        var url = root
        try? FileManager.default.createDirectory(
            at: url, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    /// What `complete.json` says about a finished pack.
    struct Completion: Codable, Sendable {
        var files: [Entry]
        struct Entry: Codable, Sendable {
            var name: String
            var bytes: Int
        }
        var totalBytes: Int { files.reduce(0) { $0 + $1.bytes } }
    }

    func completion(_ id: String) -> Completion? {
        guard Self.isSafeName(id),
              let data = try? Data(contentsOf: directory(id).appendingPathComponent("complete.json"))
        else { return nil }
        return try? JSONDecoder().decode(Completion.self, from: data)
    }

    /// The path of a file of a complete pack, if it is there.
    func fileURL(id: String, name: String) -> URL? {
        guard Self.isSafeName(id), Self.isSafeName(name), completion(id)?.files.contains(where: { $0.name == name }) == true
        else { return nil }
        return directory(id).appendingPathComponent(name)
    }

    func completeIds() -> [String] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.filter { !$0.hasSuffix(".part") && !$0.hasSuffix(".old") && completion($0) != nil }
    }

    func stagingIds() -> [String] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.filter { $0.hasSuffix(".part") }.map { String($0.dropLast(5)) }.filter(Self.isSafeName)
    }

    /// A file named `name` of `bytes` bytes in a complete pack, to reuse for another one.
    func reusableFile(named name: String, bytes: Int) -> URL? {
        for id in completeIds() {
            let url = directory(id).appendingPathComponent(name)
            if let size = Self.size(of: url), size == bytes,
               completion(id)?.files.contains(where: { $0.name == name }) == true {
                return url
            }
        }
        return nil
    }

    static func size(of url: URL) -> Int? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int
    }

    /// Bytes on disk, a file shared by two packs counted once.
    func usedBytes() -> Int {
        guard let walker = FileManager.default.enumerator(
            at: root, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey], options: []
        ) else { return 0 }
        var seen = Set<UInt64>()
        var total = 0
        for case let url as URL in walker {
            guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
                  values.isRegularFile == true, let size = values.fileSize
            else { continue }
            if let number = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.systemFileNumber] as? UInt64 {
                if !seen.insert(number).inserted { continue }
            }
            total += size
        }
        return total
    }

    func freeBytes() -> Int {
        let values = try? root.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return Int(values?.volumeAvailableCapacityForImportantUsage ?? 0)
    }
}

func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func sha256Hex(ofFile url: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var hasher = SHA256()
    while let data = try handle.read(upToCount: 1 << 20), !data.isEmpty { hasher.update(data: data) }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

/// The work of one pack download, kept in `job.json` after every change so the
/// download survives a kill.
struct PackJob: Codable, Sendable {
    struct File: Codable, Sendable {
        var name: String
        var url: String
        var sha256: String
        var bytes: Int
        /// Bytes per chunk; the whole file when it has no chunk hashes.
        var chunkBytes: Int
        /// One hash per chunk. A file without chunk hashes has its own hash here.
        var chunkHashes: [String]
        var completedChunks: [Int]
        var done: Bool

        var chunkCount: Int { chunkHashes.count }

        func range(of chunk: Int) -> (offset: Int, length: Int) {
            let offset = chunk * chunkBytes
            return (offset, max(0, min(chunkBytes, bytes - offset)))
        }

        var completedBytes: Int {
            done ? bytes : completedChunks.reduce(0) { $0 + range(of: $1).length }
        }
    }

    var mapVersionId: String
    var expiresAt: String
    var files: [File]
    /// `queued`, `downloading`, `verifying` or `failed`.
    var state: String
    var problemCode: String?
    /// Retries used per task key, for network and server errors.
    var attempts: [String: Int]

    var totalBytes: Int { files.reduce(0) { $0 + $1.bytes } }
}
