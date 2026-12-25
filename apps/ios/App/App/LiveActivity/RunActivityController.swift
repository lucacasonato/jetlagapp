import ActivityKit
import Foundation

/// Starts, updates and ends the run Live Activity (05 §8.1). One activity at a
/// time: a new run replaces the old one. It ends by itself at the run's `until`
/// and whenever the location session stops, so it is never on screen without
/// sharing behind it.
@MainActor
final class RunActivityController {
    static let shared = RunActivityController()

    private var endTimer: Task<Void, Never>?

    var isAvailable: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    nonisolated static func contentState(of state: GameActivityState) -> RunActivityAttributes.ContentState? {
        guard let role = RunActivityAttributes.ContentState.Role(rawValue: state.role.rawValue),
              let phase = RunActivityAttributes.ContentState.Phase(rawValue: state.phase.rawValue),
              let sharing = RunActivityAttributes.ContentState.Sharing(rawValue: state.sharing.rawValue)
        else { return nil }
        var clock: RunActivityAttributes.ContentState.Clock?
        if let source = state.clock {
            guard let ms = LocationWire.milliseconds(ofInstant: source.at),
                  let direction = RunActivityAttributes.ContentState.Clock.Direction(rawValue: source.direction.rawValue)
            else { return nil }
            clock = .init(direction: direction, at: Date(timeIntervalSince1970: Double(ms) / 1000))
        }
        var deadline: RunActivityAttributes.ContentState.Deadline?
        if let source = state.pendingDeadline {
            guard let ms = LocationWire.milliseconds(ofInstant: source.at) else { return nil }
            deadline = .init(
                messageKey: source.messageKey,
                arguments: source.args.sorted { $0.key < $1.key }.map { entry in
                    switch entry.value {
                    case .string(let text): text
                    case .number(let number): String(number)
                    case .bool(let flag): String(flag)
                    }
                },
                at: Date(timeIntervalSince1970: Double(ms) / 1000)
            )
        }
        return .init(role: role, phase: phase, clock: clock, deadline: deadline, sharing: sharing)
    }

    func start(_ state: GameActivityState) async throws -> LiveActivityHandle {
        guard isAvailable else { throw MediaError.unsupported("Live Activities are off") }
        guard let content = Self.contentState(of: state),
              let untilMs = LocationWire.milliseconds(ofInstant: state.until)
        else { throw MediaError.failed("bad activity state") }
        // A new run replaces the old activity.
        await endAll()
        let until = Date(timeIntervalSince1970: Double(untilMs) / 1000)
        guard until > Date() else { throw MediaError.failed("activity already over") }
        let activity: Activity<RunActivityAttributes>
        do {
            activity = try Activity.request(
                attributes: RunActivityAttributes(gameId: state.gameId),
                content: ActivityContent(state: content, staleDate: until),
                pushType: .token
            )
        } catch {
            throw MediaError.failed("activity not started")
        }
        scheduleEnd(at: until)
        // The push token arrives a moment after the request; the web layer
        // gets it with the handle when it is quick enough.
        var token: String?
        let first = Task { () -> String? in
            for await data in activity.pushTokenUpdates { return data.map { String(format: "%02x", $0) }.joined() }
            return nil
        }
        let timeout = Task { try? await Task.sleep(for: .seconds(1)); first.cancel() }
        token = await first.value
        timeout.cancel()
        return LiveActivityHandle(activityId: activity.id, pushToken: token)
    }

    func update(activityId: String, _ state: GameActivityState) async throws {
        guard let content = Self.contentState(of: state),
              let untilMs = LocationWire.milliseconds(ofInstant: state.until)
        else { throw MediaError.failed("bad activity state") }
        let until = Date(timeIntervalSince1970: Double(untilMs) / 1000)
        guard await Self.push(activityId: activityId, ActivityContent(state: content, staleDate: until)) else {
            throw MediaError.notFound("no such activity")
        }
        scheduleEnd(at: until)
    }

    func end(activityId: String) async {
        await Self.finish(activityId: activityId)
        if Activity<RunActivityAttributes>.activities.isEmpty { endTimer?.cancel() }
    }

    func endAll() async {
        endTimer?.cancel()
        await Self.finish(activityId: nil)
    }

    // The activities never leave these functions, so they stay off the main actor.
    private nonisolated static func push(activityId: String, _ content: ActivityContent<RunActivityAttributes.ContentState>) async -> Bool {
        guard let activity = Activity<RunActivityAttributes>.activities.first(where: { $0.id == activityId }) else { return false }
        await activity.update(content)
        return true
    }

    /// Ends one activity, or every one when `activityId` is nil.
    private nonisolated static func finish(activityId: String?) async {
        for activity in Activity<RunActivityAttributes>.activities where activityId == nil || activity.id == activityId {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// Ends the activity at `until` even when the web view is not running.
    private func scheduleEnd(at until: Date) {
        endTimer?.cancel()
        endTimer = Task { [weak self] in
            let wait = until.timeIntervalSinceNow
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return }
            await self?.endAll()
        }
    }
}
