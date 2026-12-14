import AppTrackingTransparency
import FirebaseAnalytics
import FirebaseCore
import Foundation

@MainActor
enum ProductAnalytics {
    private static var started = false
    private static var screenTracker = ScreenTracker()
    private static var outboundDeduplicator = OutboundDeduplicator()
    private static let lastTrackingStatusKey = "analytics_last_tracking_status"

    static var isCollectionEnabled: Bool {
        #if DEBUG
        false
        #else
        true
        #endif
    }

    static func start() {
        guard !started else { return }
        started = true
        FirebaseApp.configure()
        Analytics.setAnalyticsCollectionEnabled(isCollectionEnabled)
    }

    static func trackingAnswered() {
        let status = trackingStatusName(ATTrackingManager.trackingAuthorizationStatus)
        guard UserDefaults.standard.string(forKey: lastTrackingStatusKey) != status else { return }
        UserDefaults.standard.set(status, forKey: lastTrackingStatusKey)
        emit("tracking_consent", ["status": status])
    }

    static func authStarted() {
        emit("auth_start", [AnalyticsParameterMethod: "apple"])
    }

    static func authCancelled() {
        emit("auth_cancel", [AnalyticsParameterMethod: "apple"])
    }

    static func authFailed(reason: String) {
        emit(AnalyticsPayload.authFailed(reason: reason))
    }

    static func registered() {
        emit(AnalyticsEventSignUp, [AnalyticsParameterMethod: "apple"])
    }

    static func loggedIn() {
        emit(AnalyticsEventLogin, [AnalyticsParameterMethod: "apple"])
    }

    static func contentOpened(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        extra: [String: String] = [:]
    ) {
        emit(AnalyticsPayload.contentOpened(kind: kind, id: id, name: name, extra: extra))
    }

    static func holidayOfferOpened(
        id: String,
        name: String,
        country: String? = nil,
        origin: String? = nil,
        source: String? = nil
    ) {
        let extra = AnalyticsPayload.holidayOfferExtra(
            country: country,
            origin: origin,
            source: source
        )
        contentOpened(kind: .holiday, id: id, name: name, extra: extra)
    }

    static func bookingTapped(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        extra: [String: String] = [:]
    ) {
        emit(AnalyticsPayload.bookingTapped(kind: kind, id: id, name: name, extra: extra))
    }

    static func outbound(
        url: URL,
        name: String? = nil,
        id: String? = nil,
        kind: ContentKind? = nil,
        extra: [String: String] = [:]
    ) {
        guard let partner = MetaTaxonomy.partner(for: url) else { return }
        guard outboundDeduplicator.shouldTrack(url) else { return }
        let mergedExtra = AnalyticsPayload.outboundExtra(
            partnerHost: partner.id,
            customId: id,
            extra: extra
        )
        bookingTapped(
            kind: kind ?? partner.kind,
            id: id ?? partner.id,
            name: name,
            extra: mergedExtra
        )
    }

    static func shareTapped(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        surface: String? = nil
    ) {
        emit(AnalyticsPayload.shareTapped(kind: kind, id: id, name: name, surface: surface))
    }

    static func screen(_ name: String, force: Bool = false) {
        guard screenTracker.shouldTrack(name, force: force) else { return }
        guard let payload = AnalyticsPayload.screen(name) else { return }
        emit(payload)
    }

    static func resumeScreen() {
        guard let lastScreen = screenTracker.lastScreen else { return }
        screen(lastScreen, force: true)
    }

    static func pinTapped(kind: String, id: String, name: String? = nil) {
        emit(AnalyticsPayload.pinTapped(kind: kind, id: id, name: name))
    }

    static func placesOpened(kind: String, day: String) {
        emit(AnalyticsPayload.placesOpened(kind: kind, day: day))
    }

    static func search(surface: String, queryLength: Int, resultsCount: Int) {
        emit(AnalyticsPayload.search(surface: surface, queryLength: queryLength, resultsCount: resultsCount))
    }

    static func filterChanged(surface: String, filter: String, value: String) {
        emit(AnalyticsPayload.filterChanged(surface: surface, filter: filter, value: value))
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

    private static func emit(_ payload: AnalyticsEventPayload) {
        emit(payload.name, payload.parameters)
    }

    private static func emit(_ name: String, _ parameters: [String: Any] = [:]) {
        guard isCollectionEnabled else { return }
        Analytics.logEvent(name, parameters: parameters)
    }
}
