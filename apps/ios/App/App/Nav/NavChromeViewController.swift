import Capacitor
import UIKit
import WebKit

/// The shell's root view controller (05 §1.4). It holds the one web view full
/// screen and a native `UITabBar` over its bottom edge (Liquid Glass on iOS 26).
/// The web router drives the bar through `bridge.nav`; the bar's height reaches
/// the page as `--wp-inset-bottom` (04 §3.5 rule 2), published in the same
/// transaction as the bar's own animation so content never jumps.
///
/// A standalone `UITabBar` is used on purpose: `UITabBarController` would float
/// its bar at the top on iPad, and the page needs it at the bottom.
final class NavChromeViewController: UIViewController, UITabBarDelegate {
    let content = JetlagViewController()
    /// The native stack the web view moves through, when it is switched on.
    private(set) var stack: NativeStackController?
    private let tabBar = UITabBar()

    /// Sends a tab event to the web layer. Set by `JetlagBridgePlugin`.
    var onTabSelect: ((String) -> Void)?
    var onTabReselect: ((String) -> Void)?

    private var itemIds: [String] = []
    private var selectedId: String?
    private var barHidden = false
    private var keyboardCovering = false
    private var lastPublishedInset: CGFloat?
    private var keyboardInset: CGFloat = 0
    /// False until the page has said what tabs it wants (an empty list counts).
    /// Until then the page keeps the inset it started with, the one remembered
    /// from the last run, rather than being told 0 and then the real value.
    private var configured = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .appBackground
        content.chrome = self
        // The web view inside a native navigation stack (NativeStack.swift).
        let host: UIViewController = NativeStackSettings.enabled ? NativeStackController(content: content) : content
        stack = host as? NativeStackController
        stack?.onPopEnded = { [weak self] in
            guard let self, let pending = self.deferredKeyboard else { return }
            self.deferredKeyboard = nil
            self.keyboardWillChange(pending)
        }
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)

        tabBar.delegate = self
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.accessibilityIdentifier = "nav.tabBar"
        view.addSubview(tabBar)
        NSLayoutConstraint.activate([
            tabBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        tabBar.isHidden = true

        let center = NotificationCenter.default
        center.addObserver(
            self, selector: #selector(keyboardWillChange(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(
            self, selector: #selector(keyboardWillChange(_:)),
            name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        // The kept appearance setting, before the first frame: the window is
        // known here and nothing has been drawn yet.
        if let window = view.window { Appearance.apply(to: window) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        publishInset(duration: 0)
    }

    // MARK: Tabs

    func setTabs(_ tabs: [NativeTab]) {
        configured = true
        itemIds = tabs.map(\.id)
        tabBar.items = tabs.enumerated().map { index, tab in
            let item = UITabBarItem(
                title: NativeText.resolve(tab.messageKey) ?? tab.messageKey,
                image: NavIcons.image(for: tab.icon), tag: index)
            item.accessibilityIdentifier = "tab.\(tab.id)"
            if let count = tab.badge, count > 0 {
                item.badgeValue = String(count)
            } else if tab.badge == nil, tab.dot {
                // A badge with one space is the system's way to get a dot-sized badge.
                item.badgeValue = " "
                item.accessibilityValue = NativeText.resolve("native.tab.newActivity")
            }
            return item
        }
        if let selectedId, itemIds.contains(selectedId) {
            select(id: selectedId)
        } else {
            select(id: itemIds.first)
        }
        tabBar.isHidden = barHidden || tabs.isEmpty
        view.layoutIfNeeded()
        publishInset(duration: 0)
    }

    /// Shows a tab as selected without telling the web layer.
    func select(id: String?) {
        guard let id, let index = itemIds.firstIndex(of: id), let items = tabBar.items else { return }
        selectedId = id
        tabBar.selectedItem = items[index]
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard item.tag < itemIds.count else { return }
        let id = itemIds[item.tag]
        if id == selectedId {
            onTabReselect?(id)
        } else {
            selectedId = id
            onTabSelect?(id)
        }
    }

    // MARK: Visibility

    func setBarHidden(_ hidden: Bool) {
        guard hidden != barHidden else { return }
        configured = true
        barHidden = hidden
        let duration = 0.3
        let offset = tabBar.bounds.height + 8
        if !hidden, !(tabBar.items?.isEmpty ?? true) {
            tabBar.isHidden = false
            tabBar.transform = CGAffineTransform(translationX: 0, y: offset)
            tabBar.alpha = 0
        }
        // Publish before the layout pass, or `viewDidLayoutSubviews` publishes
        // the new inset with no duration. The page animates its padding for as
        // long as the bar slides.
        publishInset(duration: duration)
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseInOut]) {
            self.tabBar.transform = hidden ? CGAffineTransform(translationX: 0, y: offset) : .identity
            self.tabBar.alpha = hidden ? 0 : 1
        } completion: { _ in
            if self.barHidden { self.tabBar.isHidden = true }
        }
    }

    // MARK: Insets

    /// The space the bar takes at the bottom: its height plus the home indicator.
    /// With no bar showing (a full-screen overlay hid it, or the screen has no
    /// tabs) it is the home indicator alone, so an action pinned to the bottom
    /// of the page sits above the indicator and not above a bar that is gone.
    private var barInset: CGFloat {
        guard !barHidden, !tabBar.isHidden, !(tabBar.items?.isEmpty ?? true) else {
            return view.safeAreaInsets.bottom
        }
        // Layout, not the slide transform used while showing and hiding.
        return max(0, view.bounds.height - (tabBar.center.y - tabBar.bounds.height / 2))
    }

    private var effectiveInset: CGFloat { keyboardCovering ? 0 : barInset }

    /// Tells the page the inset, and remembers it for the next page load.
    private func publishInset(duration: TimeInterval, easing: String = "ease-in-out") {
        guard configured else { return }
        let inset = effectiveInset
        guard inset != lastPublishedInset else { return }
        lastPublishedInset = inset
        content.insetStore.remember(inset)
        let script = NavInset.script(inset: inset, duration: duration, easing: easing, dispatch: true)
        content.webView?.evaluateJavaScript(script, completionHandler: nil)
    }

    /// The keyboard's animation curve as CSS. It is curve 7 (the keyboard's
    /// own), which has no public parameters; others map to their CSS names.
    private static func easing(of note: Notification) -> String {
        let raw = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.intValue ?? 7
        switch UIView.AnimationCurve(rawValue: raw) {
        case .easeInOut: return "ease-in-out"
        case .easeIn: return "ease-in"
        case .easeOut: return "ease-out"
        case .linear: return "linear"
        default: return KeyboardInset.keyboardEasing
        }
    }

    /// A keyboard change that arrived while a pop was running.
    private var deferredKeyboard: Notification?

    @objc private func keyboardWillChange(_ note: Notification) {
        // During a native pop the keyboard leaves with the screen: the page
        // keeps its layout until the pop is over, then takes the last change.
        // A cancelled swipe brings the keyboard back, so the page never moves.
        if let stack, stack.popping {
            deferredKeyboard = note
            return
        }
        guard let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let frame = view.convert(end, from: nil)
        let hiding = note.name == UIResponder.keyboardWillHideNotification
        let covering = !hiding && frame.height > 0 && frame.intersects(tabBar.frame)
        var duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        if duration == 0 { duration = 0.25 }
        // How far the keyboard reaches up into the page from its bottom edge.
        let inset = hiding || frame.height == 0 ? 0 : max(0, view.bounds.maxY - frame.minY).rounded()
        if inset != keyboardInset {
            // A keyboard that opens: the page takes its height at once, so
            // actions pinned above it are never behind it while it rises (a
            // message to the page arrives a frame or two late). Any other
            // change follows the keyboard with its duration and curve: one
            // that closes, and one that grows while open. The AutoFill bar
            // ("Passwords") comes in a second change a few frames after the
            // first; snapped too, it moved pinned actions twice.
            let opening = keyboardInset == 0 && inset > 0
            keyboardInset = inset
            let script = KeyboardInset.script(
                inset: inset, duration: opening ? 0 : duration, easing: Self.easing(of: note), dispatch: true)
            content.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
        guard covering != keyboardCovering else { return }
        keyboardCovering = covering
        // The tab bar's room goes with the keyboard in the same step: at once
        // as it opens (else the page's bottom rises by the keyboard and the
        // bar, then drops back), with its curve as it closes.
        publishInset(duration: covering ? 0 : duration, easing: Self.easing(of: note))
    }
}

/// Icon ids from the icon pipeline (04 §2.7) to what the tab bar draws. A
/// custom symbol in the asset catalog wins; the table covers the `nav.*`
/// icons until the pipeline exports symbols. Anything else may be an SF Symbol name.
enum NavIcons {
    private static let symbols: [String: String] = [
        "nav.map": "map",
        "nav.cards": "rectangle.stack",
        "nav.chat": "bubble.left.and.bubble.right",
        "nav.me": "person.crop.circle",
        "ui.locationPin": "mappin.and.ellipse",
        "feed.retry": "arrow.clockwise",
    ]

    static func image(for icon: String) -> UIImage? {
        UIImage(named: icon)
            ?? UIImage(systemName: symbols[icon] ?? icon)
            ?? UIImage(systemName: "circle")
    }
}
