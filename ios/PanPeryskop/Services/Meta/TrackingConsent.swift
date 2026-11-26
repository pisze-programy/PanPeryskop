import AppTrackingTransparency
import UIKit

@MainActor
enum TrackingConsent {
    private static let pollInterval: UInt64 = 150_000_000
    private static let settleDelay: UInt64 = 350_000_000
    private static let maxActivePolls = 20

    static var status: ATTrackingManager.AuthorizationStatus {
        ATTrackingManager.trackingAuthorizationStatus
    }

    static var isAuthorized: Bool {
        status == .authorized
    }

    static var statusName: String {
        switch status {
        case .authorized:
            return "authorized"
        case .denied:
            return "denied"
        case .restricted:
            return "restricted"
        case .notDetermined:
            return "not_determined"
        @unknown default:
            return "not_determined"
        }
    }

    @discardableResult
    static func request() async -> ATTrackingManager.AuthorizationStatus {
        guard status == .notDetermined else { return status }
        guard await waitUntilActive() else { return status }
        // iOS drops the ATT alert if a system sheet transition is still active.
        try? await Task.sleep(nanoseconds: settleDelay)
        guard UIApplication.shared.applicationState == .active else { return status }
        return await ATTrackingManager.requestTrackingAuthorization()
    }

    private static func waitUntilActive() async -> Bool {
        var polls = 0
        while UIApplication.shared.applicationState != .active, polls < maxActivePolls {
            polls += 1
            try? await Task.sleep(nanoseconds: pollInterval)
        }
        return UIApplication.shared.applicationState == .active
    }
}
