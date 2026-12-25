import Foundation
import SQLite3

/// A queued fix with the row id the upload removes it by.
struct QueuedSample: Equatable, Sendable {
    var id: Int64
    var sample: LocationSample
}

/// The durable queue of fixes that have not been uploaded (05 §8.1): SQLite in
/// Application Support, so it survives a kill and a relaunch. It keeps at most
/// 24 hours and `maxRows` fixes. Nothing here logs a coordinate.
final class LocationQueue: @unchecked Sendable {
    static let maxAgeMs: Int64 = 24 * 3600 * 1000
    static let maxRows = 20_000

    enum QueueError: Error { case open(Int32), statement(Int32) }

    private var db: OpaquePointer?
    private let lock = NSLock()

    /// Opens or creates the database at `url`. Pass `:memory:` for tests.
    init(url: URL) throws {
        let inMemory = url.lastPathComponent == ":memory:"
        if !inMemory {
            try? FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(), withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
            )
        }
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        let code = sqlite3_open_v2(inMemory ? ":memory:" : url.path, &db, flags, nil)
        guard code == SQLITE_OK else { throw QueueError.open(code) }
        try run("PRAGMA journal_mode = WAL")
        try run("PRAGMA synchronous = NORMAL")
        try run("""
            CREATE TABLE IF NOT EXISTS fixes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at INTEGER NOT NULL,
                lat REAL NOT NULL, lng REAL NOT NULL, acc REAL NOT NULL,
                spd REAL, hdg REAL, alt REAL, alt_acc REAL,
                src TEXT NOT NULL
            )
        """)
        try run("CREATE INDEX IF NOT EXISTS fixes_at ON fixes (at)")
        try run("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    }

    deinit { sqlite3_close(db) }

    func append(_ sample: LocationSample) throws {
        try locked {
            try run(
                "INSERT INTO fixes (at, lat, lng, acc, spd, hdg, alt, alt_acc, src) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            ) { statement in
                sqlite3_bind_int64(statement, 1, sample.at)
                sqlite3_bind_double(statement, 2, sample.lat)
                sqlite3_bind_double(statement, 3, sample.lng)
                sqlite3_bind_double(statement, 4, sample.accuracy)
                Self.bind(statement, 5, sample.speed)
                Self.bind(statement, 6, sample.heading)
                Self.bind(statement, 7, sample.altitude)
                Self.bind(statement, 8, sample.altitudeAccuracy)
                sqlite3_bind_text(statement, 9, sample.source.rawValue, -1, Self.transient)
            }
            // Over the cap, the oldest go first.
            try run("DELETE FROM fixes WHERE id <= (SELECT MAX(id) FROM fixes) - \(Self.maxRows)")
        }
    }

    /// The oldest fixes, in capture order.
    func peek(limit: Int) throws -> [QueuedSample] {
        try locked {
            var rows: [QueuedSample] = []
            try query(
                "SELECT id, at, lat, lng, acc, spd, hdg, alt, alt_acc, src FROM fixes ORDER BY at, id LIMIT ?",
                bind: { sqlite3_bind_int64($0, 1, Int64(limit)) }
            ) { statement in
                rows.append(QueuedSample(
                    id: sqlite3_column_int64(statement, 0),
                    sample: LocationSample(
                        at: sqlite3_column_int64(statement, 1),
                        lat: sqlite3_column_double(statement, 2),
                        lng: sqlite3_column_double(statement, 3),
                        accuracy: sqlite3_column_double(statement, 4),
                        speed: Self.optional(statement, 5),
                        heading: Self.optional(statement, 6),
                        altitude: Self.optional(statement, 7),
                        altitudeAccuracy: Self.optional(statement, 8),
                        source: sqlite3_column_text(statement, 9).map { String(cString: $0) }
                            .flatMap(LocationSample.Source.init(rawValue:)) ?? .background
                    )
                ))
            }
            return rows
        }
    }

    func remove(ids: [Int64]) throws {
        guard !ids.isEmpty else { return }
        try locked {
            try run("BEGIN")
            do {
                for id in ids {
                    try run("DELETE FROM fixes WHERE id = ?") { sqlite3_bind_int64($0, 1, id) }
                }
                try run("COMMIT")
            } catch {
                try? run("ROLLBACK")
                throw error
            }
        }
    }

    func count() throws -> Int {
        try locked {
            var total = 0
            try query("SELECT COUNT(*) FROM fixes", bind: { _ in }) { total = Int(sqlite3_column_int64($0, 0)) }
            return total
        }
    }

    /// Deletes fixes older than 24 hours before `now` (epoch milliseconds).
    func prune(now: Int64) throws {
        try locked {
            try run("DELETE FROM fixes WHERE at < ?") { sqlite3_bind_int64($0, 1, now - Self.maxAgeMs) }
        }
    }

    func removeAll() throws {
        try locked { try run("DELETE FROM fixes") }
    }

    // MARK: Meta

    func meta(_ key: String) throws -> String? {
        try locked {
            var value: String?
            try query("SELECT value FROM meta WHERE key = ?", bind: { sqlite3_bind_text($0, 1, key, -1, Self.transient) }) {
                value = sqlite3_column_text($0, 0).map { String(cString: $0) }
            }
            return value
        }
    }

    func setMeta(_ key: String, _ value: String) throws {
        try locked {
            try run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value") {
                sqlite3_bind_text($0, 1, key, -1, Self.transient)
                sqlite3_bind_text($0, 2, value, -1, Self.transient)
            }
        }
    }

    // MARK: SQLite

    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    private func run(_ sql: String, bind: ((OpaquePointer?) -> Void)? = nil) throws {
        var statement: OpaquePointer?
        let prepared = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
        guard prepared == SQLITE_OK else { throw QueueError.statement(prepared) }
        defer { sqlite3_finalize(statement) }
        bind?(statement)
        var step = sqlite3_step(statement)
        while step == SQLITE_ROW { step = sqlite3_step(statement) }
        guard step == SQLITE_DONE else { throw QueueError.statement(step) }
    }

    private func query(_ sql: String, bind: (OpaquePointer?) -> Void, row: (OpaquePointer?) -> Void) throws {
        var statement: OpaquePointer?
        let prepared = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
        guard prepared == SQLITE_OK else { throw QueueError.statement(prepared) }
        defer { sqlite3_finalize(statement) }
        bind(statement)
        while true {
            let step = sqlite3_step(statement)
            if step == SQLITE_ROW { row(statement) } else if step == SQLITE_DONE { return } else { throw QueueError.statement(step) }
        }
    }

    private static func bind(_ statement: OpaquePointer?, _ index: Int32, _ value: Double?) {
        if let value { sqlite3_bind_double(statement, index, value) } else { sqlite3_bind_null(statement, index) }
    }

    private static func optional(_ statement: OpaquePointer?, _ column: Int32) -> Double? {
        sqlite3_column_type(statement, column) == SQLITE_NULL ? nil : sqlite3_column_double(statement, column)
    }
}
