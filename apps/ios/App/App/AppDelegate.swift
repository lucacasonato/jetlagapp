import UIKit
import Capacitor

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // How the last session ended, before anything can crash (05 §9.4).
        MainActor.assumeIsolated { SessionTracker.shared.start() }
        // MetricKit reports of the last run, sent before the web view loads (05 §9.4).
        CrashReporter.shared.start()
        MainActor.assumeIsolated { PushCenter.shared.start() }
        // Reattaches the background upload session, so uploads that finished
        // while the app was not running are delivered.
        MediaUploader.shared.start()
        PackDownloader.shared.start()
        Courier.shared.start()
        // The run's location session comes back at once after the system ended
        // the app, before the web view loads (05 §8.1).
        MainActor.assumeIsolated { AppActivity.shared.start() }
        Task { await LocationRunSession.shared.resumeAfterLaunch() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { PushCenter.shared.didRegister(token: deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        MainActor.assumeIsolated { PushCenter.shared.didFailToRegister(error: error) }
    }

    func application(
        _ application: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        // UIKit calls this on the main thread and wants the handler called there.
        nonisolated(unsafe) let handler = completionHandler
        switch identifier {
        case MediaUploader.sessionIdentifier: MediaUploader.shared.setBackgroundCompletion { handler() }
        case PackDownloader.sessionIdentifier: PackDownloader.shared.setBackgroundCompletion { handler() }
        case Courier.sessionIdentifier: Courier.shared.setBackgroundCompletion { handler() }
        default: handler()
        }
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
