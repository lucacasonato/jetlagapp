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
        content.chrome = self
        addChild(content)
        content.view.frame = view.bounds
        content.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(content.view)
        content.didMove(toParent: self)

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
    private var barInset: CGFloat {
        guard !barHidden, !tabBar.isHidden, !(tabBar.items?.isEmpty ?? true) else { return 0 }
        // Layout, not the slide transform used while showing and hiding.
        return max(0, view.bounds.height - (tabBar.center.y - tabBar.bounds.height / 2))
    }

    private var effectiveInset: CGFloat { keyboardCovering ? 0 : barInset }

    /// Tells the page the inset, and remembers it for the next page load.
    private func publishInset(duration: TimeInterval) {
        guard configured else { return }
        let inset = effectiveInset
        guard inset != lastPublishedInset else { return }
        lastPublishedInset = inset
        content.insetStore.remember(inset)
        let script = NavInset.script(inset: inset, duration: duration, dispatch: true)
        content.webView?.evaluateJavaScript(script, completionHandler: nil)
    }

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let frame = view.convert(end, from: nil)
        let hiding = note.name == UIResponder.keyboardWillHideNotification
        let covering = !hiding && frame.height > 0 && frame.intersects(tabBar.frame)
        let keyboardDuration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? Int
        let duration = keyboardDuration == 0 ? 0.25 : keyboardDuration
        // How far the keyboard reaches up into the page from its bottom edge.
        let inset = hiding || frame.height == 0 ? 0 : max(0, view.bounds.maxY - frame.minY).rounded()
        if inset != keyboardInset {
            keyboardInset = inset
            KeyboardInset.remember(inset: inset, duration: keyboardDuration)
            // Sent as the keyboard starts to move, with its duration and curve.
            let script = KeyboardInset.script(
                inset: inset, expected: KeyboardInset.expected, duration: keyboardDuration,
                easing: KeyboardInset.easing(curve: curve), dispatch: true)
            content.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
        guard covering != keyboardCovering else { return }
        keyboardCovering = covering
        publishInset(duration: duration)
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
    ]

    static func image(for icon: String) -> UIImage? {
        UIImage(named: icon)
            ?? UIImage(systemName: symbols[icon] ?? icon)
            ?? UIImage(systemName: "circle")
    }
}
