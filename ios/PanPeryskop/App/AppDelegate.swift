import AppTrackingTransparency
import FBSDKCoreKit
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        ApplicationDelegate.shared.application(application, didFinishLaunchingWithOptions: launchOptions)
        enableMetaAutoLogIfDetermined()
        ProductAnalytics.start()
        return true
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        ApplicationDelegate.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([any UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        ApplicationDelegate.shared.application(application, continue: userActivity)
    }

    private func enableMetaAutoLogIfDetermined() {
        guard ATTrackingManager.trackingAuthorizationStatus != .notDetermined else { return }
        Settings.shared.isAutoLogAppEventsEnabled = true
    }
}
