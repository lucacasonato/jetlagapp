import ActivityKit
import Foundation

/// The run Live Activity (05 §8.1, 03 §7.3), shared by the app, which starts
/// and updates it, and the widget extension, which draws it. Everything it
/// shows comes from here: roles and states are enums the extension maps to
/// catalog strings, and times are `Date`s the system counts with
/// `Text(timerInterval:)`, so the activity ticks without updates.
struct RunActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        enum Role: String, Codable, Hashable { case hider, seeker }
        enum Phase: String, Codable, Hashable { case hiding, seeking, endgame, paused, rest }
        enum Sharing: String, Codable, Hashable { case sharing, stopped, off }

        struct Clock: Codable, Hashable {
            enum Direction: String, Codable, Hashable { case up, down }
            var direction: Direction
            var at: Date
        }

        struct Deadline: Codable, Hashable {
            /// A key of `Localizable.xcstrings` and its arguments (05 §15.4).
            var messageKey: String
            var arguments: [String]
            var at: Date
        }

        var role: Role
        var phase: Phase
        var clock: Clock?
        var deadline: Deadline?
        var sharing: Sharing
    }

    var gameId: String
}
