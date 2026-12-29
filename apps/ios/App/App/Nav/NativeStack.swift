import Capacitor
import UIKit
import WebKit

// The native navigation stack (05 §1.4). A `UINavigationController` owns the
// screens; the one web view lives in the screen on top, and every screen
// below shows a still of how it looked when it was left. Push, pop, the edge
// swipe and the bar are UIKit's. The router drives it through
// `bridge.navstack`.

/// Settings > Jet Lag > Native navigation stack. Read once at launch; on
/// unless switched off.
enum NativeStackSettings {
    static let key = "nativeStack"
    static let enabled: Bool = UserDefaults.standard.object(forKey: key) as? Bool ?? true
}

/// One screen of the stack: the web view while on top, a still below.
final class WebPageViewController: UIViewController {
    private(set) var entry: NavStackEntry
    private var cover: UIView?
    /// Taps on the bar's buttons, by id.
    var onBarItem: ((String) -> Void)?
    /// A tap on the back button while the page guards back.
    var onGuardedBack: (() -> Void)?
    private var guarded = false

    init(entry: NavStackEntry) {
        self.entry = entry
        super.init(nibName: nil, bundle: nil)
        apply(entry)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .appBackground
    }

    func apply(_ entry: NavStackEntry) {
        self.entry = entry
        // A screen without the native bar has no item in it: a title there
        // would be animated into during a pop to it, while the bar slides
        // away, and pull the back button off its place.
        navigationItem.title = entry.barHidden ? nil : entry.title
        navigationItem.backButtonDisplayMode = entry.barHidden ? .minimal : .default
        navigationItem.largeTitleDisplayMode = .never
        navigationItem.rightBarButtonItems = entry.trailing.reversed().map { item in
            let button = UIBarButtonItem(
                image: NavIcons.image(for: item.icon),
                primaryAction: UIAction { [weak self] _ in self?.onBarItem?(item.id) })
            button.accessibilityLabel = item.label
            button.accessibilityIdentifier = "bar.\(item.id)"
            return button
        }
        if isViewLoaded, navigationController?.topViewController === self {
            navigationController?.setNavigationBarHidden(entry.barHidden, animated: false)
        }
    }

    /// While the page guards back, the back button asks the page instead of
    /// popping. It looks the same: a chevron.
    func setGuarded(_ guarded: Bool) {
        guard guarded != self.guarded else { return }
        self.guarded = guarded
        navigationItem.hidesBackButton = guarded
        navigationItem.leftBarButtonItem = guarded
            ? UIBarButtonItem(
                image: UIImage(systemName: "chevron.backward"),
                primaryAction: UIAction { [weak self] _ in self?.onGuardedBack?() })
            : nil
        navigationItem.leftBarButtonItem?.accessibilityLabel = navigationController?.navigationBar.backItem?.title
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if entry.barHidden, animated, let stack = navigationController as? NativeStackController,
           stack.takeBarAlongOutgoingScreen()
        {
            return
        }
        navigationController?.setNavigationBarHidden(entry.barHidden, animated: animated)
    }

    /// Puts `still` on top of everything in this screen, above the cover.
    func addStill(_ still: UIView) {
        view.addSubview(still)
    }

    var hasCover: Bool { cover != nil }

    /// Shows `still` over everything, or takes the still away.
    func setCover(_ still: UIView?) {
        cover?.removeFromSuperview()
        cover = still
        guard let still else { return }
        loadViewIfNeeded()
        still.frame = view.bounds
        still.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(still)
    }

    /// Moves the web view's controller into this screen, below the still.
    func host(_ content: UIViewController) {
        guard content.parent !== self else { return }
        loadViewIfNeeded()
        content.willMove(toParent: nil)
        content.view.removeFromSuperview()
        content.removeFromParent()
        addChild(content)
        content.view.frame = view.bounds
        content.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.insertSubview(content.view, at: 0)
        content.didMove(toParent: self)
    }
}

/// The stack. Tells the page when a pop it did not ask for has finished.
final class NativeStackController: UINavigationController, UINavigationControllerDelegate,
    UIGestureRecognizerDelegate
{
    let content: JetlagViewController
    var onDidPop: ((String, Int) -> Void)?
    var onBackRequested: (() -> Void)?
    var onBarItem: ((String) -> Void)?

    /// A pop is running: the keyboard leaves with the screen, so the page
    /// on its way out keeps its layout (`NavChromeViewController`).
    private(set) var popping = false {
        didSet { if oldValue, !popping { onPopEnded?() } }
    }
    /// Called when a pop has finished or was cancelled.
    var onPopEnded: (() -> Void)?

    /// The page would take back itself (an open dialog, a form that asks).
    private var backGuarded = false
    /// How many screens the stack had when the last transition started.
    private var countBefore = 1

    init(content: JetlagViewController) {
        self.content = content
        let root = WebPageViewController(
            entry: NavStackEntry(route: "/", title: "", barHidden: true, trailing: []))
        super.init(rootViewController: root)
        wire(root)
        root.host(content)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        // Root screens draw their own large title, which collapses as their
        // body scrolls; the native one cannot follow a scroll inside the page.
        navigationBar.prefersLargeTitles = false
        // The bar is hidden on some screens: keep the edge swipe working there.
        interactivePopGestureRecognizer?.delegate = self
        // The full-width back swipe would take horizontal drags from the page
        // (maps, carousels). The edge swipe stays.
        if #available(iOS 26.0, *) {
            interactiveContentPopGestureRecognizer?.isEnabled = false
        }
        setNavigationBarHidden(true, animated: false)
    }

    private var top: WebPageViewController? { topViewController as? WebPageViewController }

    private func wire(_ page: WebPageViewController) {
        page.onBarItem = { [weak self] id in self?.onBarItem?(id) }
        page.onGuardedBack = { [weak self] in self?.onBackRequested?() }
        page.setGuarded(backGuarded && page !== viewControllers.first)
    }

    /// A still of the web view as it is on screen now.
    private func still() -> UIView? {
        content.webView?.snapshotView(afterScreenUpdates: false)
    }

    /// Back to a screen without the bar: the bar leaves inside the screen it
    /// belongs to, as a still, so its back button keeps its inset from that
    /// screen's edge the whole way. UIKit's own slide lays the bar's buttons
    /// out again as it goes; on a device the back button ends up flush with
    /// the screen's edge. The real bar hides at once; a still of the page
    /// keeps the page as it was without it. A cancelled swipe puts both back.
    /// Returns false when there is no bar to take along.
    func takeBarAlongOutgoingScreen() -> Bool {
        guard !isNavigationBarHidden,
              let coordinator = transitionCoordinator,
              let from = coordinator.viewController(forKey: .from) as? WebPageViewController,
              let bar = navigationBar.snapshotView(afterScreenUpdates: false)
        else { return false }
        bar.frame = from.view.convert(navigationBar.bounds, from: navigationBar)
        let covered = from.hasCover
        if !covered { from.setCover(still()) }
        from.addStill(bar)
        setNavigationBarHidden(true, animated: false)
        coordinator.animate(alongsideTransition: nil) { [weak self, weak from] context in
            bar.removeFromSuperview()
            guard context.isCancelled, let self, let from else { return }
            self.setNavigationBarHidden(false, animated: false)
            if !covered { from.setCover(nil) }
        }
        return true
    }

    // MARK: Calls from the page

    func cover() {
        top?.setCover(still())
    }

    func uncover() {
        top?.setCover(nil)
    }

    /// Calls `done` once the web view is in the new screen, so the page can
    /// give a field focus on the screen it belongs to.
    func push(_ entry: NavStackEntry, done: @escaping () -> Void) {
        guard let below = top else { return done() }
        if !below.hasCover { below.setCover(still()) }
        let page = WebPageViewController(entry: entry)
        wire(page)
        page.host(content)
        countBefore = viewControllers.count
        pushViewController(page, animated: true)
        // The web view is in the new screen now: a field it focuses gets
        // the keyboard as that screen slides in, as UIKit does it.
        done()
    }

    func replace(_ entry: NavStackEntry) {
        guard let current = top else { return }
        current.apply(entry)
        current.setCover(nil)
    }

    /// Screens at the same place with the same route stay, with their stills.
    func reset(_ entries: [NavStackEntry]) {
        guard let last = entries.last else { return }
        let current = viewControllers.compactMap { $0 as? WebPageViewController }
        let pages = entries.enumerated().map { index, entry in
            if index < entries.count - 1, index < current.count, current[index].entry.route == entry.route {
                current[index].apply(entry)
                return current[index]
            }
            let page = WebPageViewController(entry: entry)
            wire(page)
            return page
        }
        pages.last?.host(content)
        pages.last?.setCover(nil)
        countBefore = pages.count
        setViewControllers(pages, animated: false)
        setNavigationBarHidden(last.barHidden, animated: false)
        setBackGuarded(backGuarded)
    }

    private var frozen: UIView?

    /// Freezes the whole stack, bar included, while the page draws screens
    /// it does not show (the screens below a deep link).
    func freeze() {
        frozen?.removeFromSuperview()
        guard let still = view.snapshotView(afterScreenUpdates: false) else { return }
        still.frame = view.bounds
        still.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(still)
        frozen = still
    }

    func thaw() {
        frozen?.removeFromSuperview()
        frozen = nil
    }

    /// The web view as it is now becomes the still of the screen at `index`.
    func capture(_ index: Int) {
        guard index < viewControllers.count - 1,
              let page = viewControllers[index] as? WebPageViewController
        else { return }
        page.setCover(still())
    }

    func pop(_ count: Int) {
        let target = max(0, viewControllers.count - 1 - count)
        guard target < viewControllers.count - 1 else { return }
        countBefore = viewControllers.count
        popping = true
        popToViewController(viewControllers[target], animated: true)
    }

    func update(_ entry: NavStackEntry) {
        top?.apply(entry)
    }

    func setBackGuarded(_ guarded: Bool) {
        backGuarded = guarded
        for case let page as WebPageViewController in viewControllers {
            page.setGuarded(guarded && page !== viewControllers.first)
        }
    }

    // MARK: UINavigationControllerDelegate

    func navigationController(
        _ navigationController: UINavigationController,
        willShow viewController: UIViewController,
        animated: Bool
    ) {
        guard let coordinator = transitionCoordinator else {
            popping = false
            return
        }
        popping = content.parent !== viewController
        if popping {
            coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.popping = false }
        }
        if coordinator.isInteractive {
            countBefore = max(countBefore, viewControllers.count + 1)
        }
    }

    func navigationController(
        _ navigationController: UINavigationController,
        didShow viewController: UIViewController,
        animated: Bool
    ) {
        defer { countBefore = viewControllers.count }
        guard let page = viewController as? WebPageViewController else { return }
        // A push, or a cancelled swipe: the web view is already here.
        guard content.parent !== page else { return }
        // A pop finished. The page shows its still until the web view has
        // drawn the route again (a screen below a deep link has a still taken
        // when the stack was built; a blank one only if that failed).
        if !page.hasCover {
            let blank = UIView()
            blank.backgroundColor = .appBackground
            page.setCover(blank)
        }
        let popped = max(1, countBefore - viewControllers.count)
        // The field that had focus is gone with its screen. Blur it in the
        // page before the web view is back in a window: WebKit gives a focused
        // field the keyboard again as soon as it is, which shows as a flicker.
        content.view.endEditing(true)
        let route = page.entry.route
        let finish: () -> Void = { [weak self, weak page] in
            guard let self, let page, self.topViewController === page else { return }
            page.host(self.content)
            self.onDidPop?(route, popped)
        }
        if let webView = content.webView {
            webView.evaluateJavaScript("document.activeElement&&document.activeElement.blur();void 0") { _, _ in
                MainActor.assumeIsolated { finish() }
            }
        } else {
            finish()
        }
    }

    override func popViewController(animated: Bool) -> UIViewController? {
        // The keyboard's notifications come before `willShow`.
        popping = true
        return super.popViewController(animated: animated)
    }

    // MARK: UIGestureRecognizerDelegate

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        let begin = viewControllers.count > 1 && transitionCoordinator == nil && !backGuarded
        // The keyboard starts to leave before `willShow`: mark the pop now.
        if begin { popping = true }
        return begin
    }
}

// MARK: Bridge

extension JetlagBridgePlugin {
    /// Wires the stack's events. Called from `load()`.
    func connectNavStack() {
        let emitter = PluginEmitter(plugin: self)
        let chrome = self.chrome
        Task { @MainActor in
            guard let stack = chrome?.stack else { return }
            stack.onDidPop = { route, count in
                emitter.emit("navstackDidPop", ["route": route, "count": count])
            }
            stack.onBackRequested = { emitter.emit("navstackBackRequested", [:]) }
            stack.onBarItem = { id in emitter.emit("navstackBarItem", ["id": id]) }
        }
    }

    @objc func navstackCover(_ call: CAPPluginCall) {
        onStack(call) { stack in stack.cover() }
    }

    @objc func navstackUncover(_ call: CAPPluginCall) {
        onStack(call) { stack in stack.uncover() }
    }

    @objc func navstackPush(_ call: CAPPluginCall) {
        let entry: NavStackEntry
        do { entry = try call.mediaDecode(NavStackEntry.self, key: "entry") } catch { return call.reject(error) }
        let boxed = Box(value: call)
        let chrome = self.chrome
        Task { @MainActor in
            guard let stack = chrome?.stack else { return boxed.value.reject("no stack", "unsupported") }
            stack.push(entry) { boxed.value.resolve() }
        }
    }

    @objc func navstackReplace(_ call: CAPPluginCall) {
        let entry: NavStackEntry
        do { entry = try call.mediaDecode(NavStackEntry.self, key: "entry") } catch { return call.reject(error) }
        onStack(call) { stack in stack.replace(entry) }
    }

    @objc func navstackReset(_ call: CAPPluginCall) {
        let entries: [NavStackEntry]
        do { entries = try call.mediaDecode([NavStackEntry].self, key: "entries") } catch { return call.reject(error) }
        onStack(call) { stack in stack.reset(entries) }
    }

    @objc func navstackFreeze(_ call: CAPPluginCall) {
        onStack(call) { stack in stack.freeze() }
    }

    @objc func navstackThaw(_ call: CAPPluginCall) {
        onStack(call) { stack in stack.thaw() }
    }

    @objc func navstackCapture(_ call: CAPPluginCall) {
        guard let index = call.getInt("index") else { return call.reject("missing index", "failed") }
        onStack(call) { stack in stack.capture(index) }
    }

    @objc func navstackPop(_ call: CAPPluginCall) {
        let count = call.getInt("count") ?? 1
        onStack(call) { stack in stack.pop(count) }
    }

    @objc func navstackUpdate(_ call: CAPPluginCall) {
        let entry: NavStackEntry
        do { entry = try call.mediaDecode(NavStackEntry.self, key: "entry") } catch { return call.reject(error) }
        onStack(call) { stack in stack.update(entry) }
    }

    @objc func navstackSetBackGuarded(_ call: CAPPluginCall) {
        guard let guarded = call.getBool("guarded") else { return call.reject("missing guarded", "failed") }
        onStack(call) { stack in stack.setBackGuarded(guarded) }
    }

    private func onStack(_ call: CAPPluginCall, _ body: @escaping @MainActor (NativeStackController) -> Void) {
        let boxed = Box(value: call)
        let chrome = self.chrome
        Task { @MainActor in
            guard let stack = chrome?.stack else { return boxed.value.reject("no stack", "unsupported") }
            body(stack)
            boxed.value.resolve()
        }
    }
}
