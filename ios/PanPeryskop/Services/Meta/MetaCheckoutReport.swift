import AdSupport
import FBSDKCoreKit
import Foundation
import UIKit

@MainActor
enum MetaCheckoutReport {
    private static let maxFieldLength = 128
    private static let zeroIDFA = "00000000-0000-0000-0000-000000000000"

    static func send(eventId: String, kind: ContentKind, id: String, label: String, trackingEnabled: Bool) {
        let hold = BackgroundHold()
        hold.begin()
        Task {
            defer { hold.end() }
            await post(eventId: eventId, kind: kind, id: id, label: label, trackingEnabled: trackingEnabled)
        }
    }

    private static func post(eventId: String, kind: ContentKind, id: String, label: String, trackingEnabled: Bool) async {
        guard let url = URL(string: "\(APIClient.baseURL)/meta/checkout") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(clientToken, forHTTPHeaderField: "x-pp-client")
        request.httpBody = try? JSONEncoder().encode(Payload(
            eventId: eventId,
            kind: kind.rawValue,
            contentId: clampedField(id),
            label: clampedField(label),
            anonId: anonID,
            madid: advertisingID(trackingEnabled: trackingEnabled),
            trackingEnabled: trackingEnabled ? 1 : 0,
            extinfo: extinfo
        ))
        _ = try? await URLSession.shared.data(for: request)
    }

    private static func clampedField(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "unknown" }
        return String(trimmed.prefix(maxFieldLength))
    }

    private static func advertisingID(trackingEnabled: Bool) -> String? {
        guard trackingEnabled else { return nil }
        let value = ASIdentifierManager.shared().advertisingIdentifier.uuidString
        guard value != zeroIDFA else { return nil }
        return value
    }

    private static var anonID: String {
        AppEvents.shared.anonymousID
    }

    private static var clientToken: String {
        Bundle.main.object(forInfoDictionaryKey: "FacebookClientToken") as? String ?? ""
    }

    @MainActor
    private final class BackgroundHold {
        private var identifier: UIBackgroundTaskIdentifier = .invalid

        func begin() {
            identifier = UIApplication.shared.beginBackgroundTask(withName: "MetaCheckoutReport") { [weak self] in
                self?.end()
            }
        }

        func end() {
            guard identifier != .invalid else { return }
            let current = identifier
            identifier = .invalid
            UIApplication.shared.endBackgroundTask(current)
        }
    }

    private struct Payload: Encodable {
        let eventId: String
        let kind: String
        let contentId: String
        let label: String
        let anonId: String
        let madid: String?
        let trackingEnabled: Int
        let extinfo: [String]

        enum CodingKeys: String, CodingKey {
            case kind
            case label
            case madid
            case extinfo
            case contentId = "content_id"
            case eventId = "event_id"
            case anonId = "anon_id"
            case trackingEnabled = "tracking_enabled"
        }
    }

    private static var extinfo: [String] {
        [
            "i2",
            Bundle.main.bundleIdentifier ?? "",
            Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "",
            Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
            UIDevice.current.systemVersion,
            machine,
            Locale.current.identifier,
            TimeZone.current.abbreviation() ?? "",
            "",
            String(Int(UIScreen.main.bounds.width)),
            String(Int(UIScreen.main.bounds.height)),
            String(format: "%.2f", UIScreen.main.scale),
            String(ProcessInfo.processInfo.processorCount),
            "-1",
            "-1",
            TimeZone.current.identifier
        ]
    }

    private static var machine: String {
        var names = utsname()
        uname(&names)
        let pointer = withUnsafePointer(to: &names.machine) {
            UnsafeRawPointer($0).assumingMemoryBound(to: CChar.self)
        }
        return String(cString: pointer)
    }
}
