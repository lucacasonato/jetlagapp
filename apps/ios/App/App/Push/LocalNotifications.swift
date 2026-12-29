import Foundation
import UserNotifications

/// Text for local notifications, from the generated `Localizable.xcstrings`
/// (`messages/en/native.json`, 05 §15.4). A message key such as
/// `native.reminder.answer.twoMinutes` names the strings `<key>.title` and
/// `<key>.body`. Native messages take at most one argument, so which value goes
/// where is never in doubt.
enum NativeText {
    static func resolve(_ key: String, args: MessageArgs = [:]) -> String? {
        let format = Bundle.main.localizedString(forKey: key, value: nil, table: nil)
        // The bundle returns the key itself for a string it doesn't have.
        if format == key { return nil }
        let values: [String] = args.sorted { $0.key < $1.key }.map { entry in
            switch entry.value {
            case .string(let text): return text
            case .number(let number): return String(number)
            case .bool(let flag): return String(flag)
            }
        }
        if values.isEmpty { return format }
        return String(format: format, arguments: values.map { $0 as CVarArg })
    }
}

/// Notification categories (05 §7.1). The ids are what a `LocalNotification`
/// carries as `category`.
enum PushCategory {
    static let deadline = "deadline"
    static let reminderAction = "review"

    static func register() {
        let review = UNNotificationAction(
            identifier: reminderAction,
            title: NativeText.resolve("native.notification.action.review") ?? "",
            options: [.foreground]
        )
        let categories: Set<UNNotificationCategory> = [
            UNNotificationCategory(identifier: deadline, actions: [review], intentIdentifiers: []),
            UNNotificationCategory(identifier: "game", actions: [], intentIdentifiers: []),
            UNNotificationCategory(identifier: "chat", actions: [], intentIdentifiers: []),
        ]
        UNUserNotificationCenter.current().setNotificationCategories(categories)
    }
}

/// Local notifications (05 §7.2 step 3): deadline reminders scheduled ahead of
/// time, so a device without signal still warns its player. iOS keeps them
/// across reboots.
enum LocalNotifications {
    /// `userInfo` key that holds the collapse id of a notification.
    static let collapseKey = "collapseId"

    static func schedule(_ notifications: [LocalNotification], now: Date = Date()) async throws {
        let center = UNUserNotificationCenter.current()
        for n in notifications {
            guard let request = request(for: n, now: now) else { continue }
            try await center.add(request)
        }
    }

    static func cancel(ids: [String]) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    /// The tap payload of a local notification: where the push's `data` would
    /// carry the same keys (`route`, `gameId`, `subject`).
    static func userInfo(for n: LocalNotification) -> [String: String] {
        let collapse = n.collapseId ?? n.id
        var info: [String: String] = [
            // The page checks the route again (`tapRoute`): a path of the app only.
            "route": n.route ?? "/games/\(n.threadId)",
            "gameId": n.threadId,
            "subject": collapse.hasPrefix(n.threadId + ":") ? String(collapse.dropFirst(n.threadId.count + 1)) : collapse,
            "notification": n.id,
        ]
        info[collapseKey] = collapse
        return info
    }

    static func request(for n: LocalNotification, now: Date) -> UNNotificationRequest? {
        guard
            let fireAt = try? Date(n.fireAt, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)),
            fireAt > now,
            let title = NativeText.resolve(n.messageKey + ".title"),
            let body = NativeText.resolve(n.messageKey + ".body", args: n.args)
        else { return nil }

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.threadIdentifier = n.threadId
        content.categoryIdentifier = n.category
        content.userInfo = userInfo(for: n)
        // Deadline reminders break through Focus modes. Needs the
        // `com.apple.developer.usernotifications.time-sensitive` entitlement.
        let urgent = n.category == PushCategory.deadline
        content.interruptionLevel = urgent ? .timeSensitive : .active
        content.relevanceScore = urgent ? 1 : 0.5

        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        var parts = utc.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fireAt)
        parts.timeZone = utc.timeZone
        let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
        return UNNotificationRequest(identifier: n.id, content: content, trigger: trigger)
    }

    /// A shown notification replaces earlier ones with the same collapse id.
    /// Reminders have distinct ids, since a pending request can't be scheduled
    /// twice, so this keeps the newest of each collapse id.
    static func collapseDelivered() {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { delivered in
            var newest: [String: (id: String, date: Date)] = [:]
            var stale: [String] = []
            for notification in delivered {
                let id = notification.request.identifier
                guard let key = notification.request.content.userInfo[collapseKey] as? String else { continue }
                if let kept = newest[key] {
                    if notification.date > kept.date {
                        stale.append(kept.id)
                        newest[key] = (id, notification.date)
                    } else {
                        stale.append(id)
                    }
                } else {
                    newest[key] = (id, notification.date)
                }
            }
            if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
        }
    }
}
