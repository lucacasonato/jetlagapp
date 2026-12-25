import Darwin
import Foundation

/// The descriptor of the mark file, opened before any crash: a signal handler
/// may only call async-signal-safe functions, and `open` is not one of the
/// ones to rely on there.
nonisolated(unsafe) private var markDescriptor: Int32 = -1

/// Leaves a mark when the process dies of a fatal signal (a Swift trap is
/// `SIGTRAP`, a failed assertion `SIGABRT`), so the next launch knows the
/// session ended in a crash without waiting for MetricKit, which can take a day.
/// The handler writes one byte and lets the signal run its default action, so
/// the system's own crash report is made as before.
enum CrashMarker {
    static let signals: [Int32] = [SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGSYS, SIGTRAP]

    /// When the previous session left its mark, nil if it left none. Then empties the file.
    static func takePrevious(at url: URL) -> Date? {
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        let size = (attributes?[.size] as? NSNumber)?.intValue ?? 0
        let date = attributes?[.modificationDate] as? Date
        if size > 0 { try? Data().write(to: url) }
        return size > 0 ? date : nil
    }

    /// Installs the handlers. Call after `takePrevious`.
    static func install(at url: URL) {
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        markDescriptor = open(url.path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        guard markDescriptor >= 0 else { return }
        var action = sigaction()
        action.__sigaction_u.__sa_handler = { signal in
            var byte: UInt8 = 1
            _ = write(markDescriptor, &byte, 1)
            Darwin.signal(signal, SIG_DFL)
            raise(signal)
        }
        sigemptyset(&action.sa_mask)
        action.sa_flags = SA_RESETHAND
        for signal in signals { sigaction(signal, &action, nil) }
    }
}
