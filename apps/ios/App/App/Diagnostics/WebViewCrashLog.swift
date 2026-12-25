import Foundation

/// Content process terminations of the web view, kept across launches
/// (`diagnostics.webViewCrashes`, 05 §9.4). WebKit calls
/// `webViewWebContentProcessDidTerminate` when the process that renders the page
/// crashed or the system killed it for memory. The shell records that, reloads
/// the page and records when the page is back.
///
/// Only times are kept, never a URL.
final class WebViewCrashLog: @unchecked Sendable {
    struct Entry: Codable, Equatable, Sendable {
        var at: Date
        /// When the page loaded again, if it did.
        var recoveredAt: Date?
    }

    private struct State: Codable {
        var count = 0
        var recent: [Entry] = []
    }

    static let key = "jetlag.diagnostics.webViewCrashes"
    static let maxRecent = 20

    private let defaults: UserDefaults
    private let lock = NSLock()

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// Terminations since the app was installed.
    var count: Int { locked { load().count } }

    /// The most recent terminations, oldest first.
    var recent: [Entry] { locked { load().recent } }

    /// True if the latest termination has no recovery yet.
    var awaitingRecovery: Bool { locked { load().recent.last.map { $0.recoveredAt == nil } ?? false } }

    func recordTermination(at date: Date) {
        locked {
            var state = load()
            state.count += 1
            state.recent = Array((state.recent + [Entry(at: date)]).suffix(Self.maxRecent))
            save(state)
        }
    }

    /// Marks the latest termination as recovered. Does nothing if it already is.
    func recordRecovery(at date: Date) {
        locked {
            var state = load()
            guard var last = state.recent.last, last.recoveredAt == nil else { return }
            last.recoveredAt = date
            state.recent[state.recent.count - 1] = last
            save(state)
        }
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    private func load() -> State {
        defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(State.self, from: $0) } ?? State()
    }

    private func save(_ state: State) {
        defaults.set(try? JSONEncoder().encode(state), forKey: Self.key)
    }
}
