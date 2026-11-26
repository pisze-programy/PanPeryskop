import AppTrackingTransparency
import FirebaseAnalytics
import FirebaseCore
import Foundation

@MainActor
enum ProductAnalytics {
    private static var started = false
    private static let lastTrackingStatusKey = "analytics_last_tracking_status"

    static func start() {
        guard !started else { return }
        started = true
        FirebaseApp.configure()
    }

    static func trackingAnswered() {
        let status = trackingStatusName(ATTrackingManager.trackingAuthorizationStatus)
        guard UserDefaults.standard.string(forKey: lastTrackingStatusKey) != status else { return }
        UserDefaults.standard.set(status, forKey: lastTrackingStatusKey)
        event("tracking_consent", ["status": status])
    }

    static func authStarted() {
        event("auth_start", [AnalyticsParameterMethod: "apple"])
    }

    static func authCancelled() {
        event("auth_cancel", [AnalyticsParameterMethod: "apple"])
    }

    static func authFailed(reason: String) {
        event("auth_error", [
            AnalyticsParameterMethod: "apple",
            "reason": String(reason.prefix(100))
        ])
    }

    static func registered() {
        event(AnalyticsEventSignUp, [AnalyticsParameterMethod: "apple"])
    }

    static func loggedIn() {
        event(AnalyticsEventLogin, [AnalyticsParameterMethod: "apple"])
    }

    static func contentOpened(kind: ContentKind, id: String) {
        event("content_open", ["content_kind": kind.rawValue, "content_id": id])
    }

    static func bookingTapped(kind: ContentKind, id: String) {
        event("booking_tap", ["content_kind": kind.rawValue, "content_id": id])
    }

    static func outbound(url: URL) {
        guard let partner = MetaTaxonomy.partner(for: url) else { return }
        bookingTapped(kind: partner.kind, id: partner.id)
    }

    static func screen(_ name: String) {
        event(AnalyticsEventScreenView, [
            AnalyticsParameterScreenName: name,
            AnalyticsParameterScreenClass: name
        ])
    }

    static func pinTapped(kind: String, id: String) {
        event("pin_tap", ["pin_kind": kind, "content_id": id])
    }

    static func placesOpened(kind: String, day: String) {
        event("place_sheet_open", ["place_kind": kind, "day": day])
    }

    private static func trackingStatusName(_ status: ATTrackingManager.AuthorizationStatus) -> String {
        switch status {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "not_determined"
        @unknown default: return "unknown"
        }
    }

    private static func event(_ name: String, _ parameters: [String: Any] = [:]) {
        Analytics.logEvent(name, parameters: parameters)
    }
}
