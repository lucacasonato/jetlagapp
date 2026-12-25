import UIKit

/// System UI behind `bridge.ui` and `bridge.share` (05 §1.4): `UIAlertController`,
/// action sheets, `UIMenu`, `UIDatePicker` and the share sheet. Text comes from
/// the generated string catalog by message key; nothing visible crosses the bridge.
@MainActor
enum NativeDialogs {
    // MARK: Text

    private static func text(_ key: String, _ args: MessageArgs?) -> String {
        NativeText.resolve(key, args: args ?? [:]) ?? key
    }

    private static func style(_ style: NativeActionStyle) -> UIAlertAction.Style {
        switch style {
        case .cancel: return .cancel
        case .destructive: return .destructive
        case .default: return .default
        }
    }

    // MARK: Alert and action sheet

    /// The id of the chosen action. Alerts always end in an action.
    static func alert(_ alert: NativeAlert, from host: UIViewController) async -> String {
        await withCheckedContinuation { continuation in
            let controller = UIAlertController(
                title: text(alert.titleKey, alert.args),
                message: alert.messageKey.map { text($0, alert.args) },
                preferredStyle: .alert)
            var cancelled = false
            for action in alert.actions {
                // UIKit allows one cancel action per alert.
                let kind = action.style == .cancel && cancelled ? .default : style(action.style)
                if action.style == .cancel { cancelled = true }
                let item = UIAlertAction(title: text(action.labelKey, action.args), style: kind) { _ in
                    continuation.resume(returning: action.id)
                }
                item.accessibilityIdentifier = "alert.\(action.id)"
                controller.addAction(item)
            }
            if let preferred = controller.actions.first(where: { $0.style == .default }) {
                controller.preferredAction = preferred
            }
            host.present(controller, animated: true)
        }
    }

    /// The index of the chosen action, or nil when the sheet was cancelled or dismissed.
    static func actionSheet(_ options: ActionSheetOptions, from host: UIViewController) async -> Int? {
        await withCheckedContinuation { continuation in
            let controller = UIAlertController(
                title: options.titleKey.map { text($0, options.args) },
                message: nil,
                preferredStyle: .actionSheet)
            var finished = false
            let finish: (Int?) -> Void = { index in
                guard !finished else { return }
                finished = true
                continuation.resume(returning: index)
            }
            for (index, action) in options.actions.enumerated() {
                let isCancel = action.style == .cancel
                let item = UIAlertAction(title: text(action.labelKey, action.args), style: style(action.style)) { _ in
                    finish(isCancel ? nil : index)
                }
                item.accessibilityIdentifier = "sheet.\(action.id)"
                controller.addAction(item)
            }
            // iPad shows an action sheet as a popover: centre it, with no arrow.
            if host.traitCollection.userInterfaceIdiom == .pad, let popover = controller.popoverPresentationController {
                popover.sourceView = host.view
                popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            // A popover has no cancel button: a tap outside dismisses it and nothing else reports that.
            controller.presentationController?.delegate = DismissReporter.shared.watch { finish(nil) }
            host.present(controller, animated: true)
        }
    }

    // MARK: Menu

    /// A `UIMenu` that opens from the anchor rectangle, which is in CSS pixels
    /// of the page (the web view's points). Returns the chosen item's id.
    static func menu(_ options: MenuOptions, in host: UIView) async -> String? {
        await withCheckedContinuation { continuation in
            let button = MenuAnchorButton(frame: CGRect(
                x: options.anchor.x, y: options.anchor.y,
                width: max(options.anchor.width, 1), height: max(options.anchor.height, 1)))
            var finished = false
            let finish: (String?) -> Void = { id in
                guard !finished else { return }
                finished = true
                button.removeFromSuperview()
                continuation.resume(returning: id)
            }
            let actions = options.items.map { item -> UIAction in
                let action = UIAction(
                    title: text(item.labelKey, item.args),
                    attributes: item.style == .destructive ? .destructive : []
                ) { _ in finish(item.id) }
                action.accessibilityIdentifier = "menu.\(item.id)"
                return action
            }
            button.menu = UIMenu(title: options.titleKey.map { text($0, options.args) } ?? "", children: actions)
            button.showsMenuAsPrimaryAction = true
            button.onMenuDismissed = { finish(nil) }
            host.addSubview(button)
            button.performPrimaryAction()
        }
    }

    // MARK: Date and time

    /// The chosen date and time as an RFC 9557 string, or nil when cancelled.
    static func pickDateTime(_ options: PickDateTimeOptions, from host: UIViewController) async -> String? {
        guard
            let zone = TimeZone(identifier: options.zone),
            let initial = DateTimeCodec.parse(options.value)
        else { return nil }
        return await withCheckedContinuation { continuation in
            let picker = DateTimePickerViewController(date: initial, zone: zone) { date in
                continuation.resume(returning: date.map { DateTimeCodec.format($0, zone: zone) })
            }
            host.present(picker, animated: true)
        }
    }

    // MARK: Share

    static func share(_ payload: SharePayload, from host: UIViewController) async -> Bool {
        var items: [Any] = []
        if let key = payload.textKey { items.append(text(key, payload.args)) }
        if let url = payload.url.flatMap(URL.init(string:)) { items.append(url) }
        guard !items.isEmpty else { return false }
        return await withCheckedContinuation { continuation in
            let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
            controller.completionWithItemsHandler = { _, completed, _, _ in
                continuation.resume(returning: completed)
            }
            if let popover = controller.popoverPresentationController {
                popover.sourceView = host.view
                popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            host.present(controller, animated: true)
        }
    }

    // MARK: Settings

    static func openSettings(_ kind: SettingsKind) {
        let urlString: String
        switch kind {
        case .notifications: urlString = UIApplication.openNotificationSettingsURLString
        case .app, .location: urlString = UIApplication.openSettingsURLString
        }
        guard let url = URL(string: urlString) else { return }
        UIApplication.shared.open(url)
    }
}

/// An invisible button that anchors a `UIMenu` and reports when it closes
/// without a choice.
private final class MenuAnchorButton: UIButton {
    var onMenuDismissed: (() -> Void)?

    override func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction,
        willEndFor configuration: UIContextMenuConfiguration,
        animator: UIContextMenuInteractionAnimating?
    ) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        // A chosen item runs its handler first; `finish` ignores the second call.
        animator?.addCompletion { [weak self] in self?.onMenuDismissed?() }
    }
}

/// Reports a popover being dismissed by a tap outside it.
private final class DismissReporter: NSObject, UIAdaptivePresentationControllerDelegate {
    static let shared = DismissReporter()
    private var handler: (() -> Void)?

    func watch(_ handler: @escaping () -> Void) -> DismissReporter {
        self.handler = handler
        return self
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        handler?()
        handler = nil
    }
}

/// RFC 9557 strings for the date and time picker: an offset and a bracketed zone.
enum DateTimeCodec {
    private static func formatter(_ format: String, zone: TimeZone?) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = format
        if let zone { formatter.timeZone = zone }
        return formatter
    }

    static func parse(_ value: String) -> Date? {
        // "2026-12-24T09:00:00+01:00[Europe/Paris]": the offset alone fixes the instant.
        guard let bracket = value.firstIndex(of: "[") else { return nil }
        let instant = String(value[..<bracket])
        for format in ["yyyy-MM-dd'T'HH:mm:ssxxx", "yyyy-MM-dd'T'HH:mmxxx", "yyyy-MM-dd'T'HH:mm:ss.SSSxxx"] {
            if let date = formatter(format, zone: nil).date(from: instant) { return date }
        }
        return nil
    }

    static func format(_ date: Date, zone: TimeZone) -> String {
        formatter("yyyy-MM-dd'T'HH:mm:ssxxx", zone: zone).string(from: date) + "[\(zone.identifier)]"
    }
}

/// A sheet with a wheel-or-inline `UIDatePicker`. Cancel and Done are the
/// system's own bar buttons, so they carry the system's text.
private final class DateTimePickerViewController: UIViewController, UIAdaptivePresentationControllerDelegate {
    private let picker = UIDatePicker()
    private let completion: (Date?) -> Void
    private var finished = false

    init(date: Date, zone: TimeZone, completion: @escaping (Date?) -> Void) {
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
        picker.datePickerMode = .dateAndTime
        picker.preferredDatePickerStyle = .inline
        picker.timeZone = zone
        picker.date = date
        picker.accessibilityIdentifier = "picker.dateTime"
        modalPresentationStyle = .pageSheet
        sheetPresentationController?.detents = [.medium(), .large()]
        presentationController?.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let bar = UINavigationBar()
        let item = UINavigationItem()
        item.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.finish(nil) })
        item.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
            guard let self else { return }
            finish(picker.date)
        })
        item.leftBarButtonItem?.accessibilityIdentifier = "picker.cancel"
        item.rightBarButtonItem?.accessibilityIdentifier = "picker.done"
        bar.items = [item]
        bar.translatesAutoresizingMaskIntoConstraints = false
        picker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)
        view.addSubview(picker)
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            picker.topAnchor.constraint(equalTo: bar.bottomAnchor),
            picker.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            picker.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
        ])
    }

    private func finish(_ date: Date?) {
        guard !finished else { return }
        finished = true
        dismiss(animated: true) { [completion] in completion(date) }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard !finished else { return }
        finished = true
        completion(nil)
    }
}
