import Foundation

enum EventSignalBadge: String, Codable, Sendable, Hashable {
    case popular
    case featured
    case new

    static let cinemaSources: Set<String> = ["helios", "multikino", "cinemacity"]
    static let promotedFlag = 1
    static let popularFlag = 2
    static let tourFlag = 4
    static let festivalFlag = 8
    static let newOverrideFlag = 16
    static let featuredRankThreshold: Double = 30
    static let newBadgeWindowMs: Double = 72 * 3_600 * 1000
    static let newBadgeFutureSkewMs: Double = 60_000

    var displayLabel: String {
        switch self {
        case .popular: return "Popularne"
        case .featured: return "Polecane"
        case .new: return "Nowe"
        }
    }

    var symbolName: String {
        switch self {
        case .popular: return "flame.fill"
        case .featured: return "sparkles"
        case .new: return "sparkle"
        }
    }

    var priority: Int {
        switch self {
        case .popular: return 3
        case .featured: return 2
        case .new: return 1
        }
    }

    static func isCinemaSource(_ source: String?) -> Bool {
        guard let normalized = source?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
            return false
        }
        return cinemaSources.contains(normalized)
    }

    static func resolve(
        badges: [String]?,
        rankScore: Double?,
        signalFlags: Int?,
        sourcesCount: Int?,
        firstSeenAtMs: Double?,
        isSoldOut: Bool,
        source: String?,
        now: Date = Date()
    ) -> EventSignalBadge? {
        guard !isSoldOut, !isCinemaSource(source) else { return nil }
        if let badges, let explicit = highestPriority(in: badges) {
            return explicit
        }
        return deriveFromSignals(
            rankScore: rankScore,
            signalFlags: signalFlags,
            sourcesCount: sourcesCount,
            firstSeenAtMs: firstSeenAtMs,
            nowMs: now.timeIntervalSince1970 * 1000
        )
    }

    private static func highestPriority(in rawBadges: [String]) -> EventSignalBadge? {
        rawBadges
            .compactMap(EventSignalBadge.init(rawValue:))
            .max(by: { $0.priority < $1.priority })
    }

    private static func deriveFromSignals(
        rankScore: Double?,
        signalFlags: Int?,
        sourcesCount: Int?,
        firstSeenAtMs: Double?,
        nowMs: Double
    ) -> EventSignalBadge? {
        let flags = max(0, signalFlags ?? 0)
        let sources = max(1, sourcesCount ?? 1)
        if sources >= 2 || (flags & popularFlag) != 0 { return .popular }
        let score = finiteScore(rankScore)
        if (flags & (promotedFlag | festivalFlag)) != 0 || score >= featuredRankThreshold { return .featured }
        if isWithinNewWindow(firstSeenAtMs: firstSeenAtMs, nowMs: nowMs) { return .new }
        return nil
    }

    private static func finiteScore(_ value: Double?) -> Double {
        guard let value, value.isFinite else { return 0 }
        return value
    }

    private static func isWithinNewWindow(firstSeenAtMs: Double?, nowMs: Double) -> Bool {
        guard let firstSeenAtMs, firstSeenAtMs.isFinite, firstSeenAtMs > 0 else { return false }
        return nowMs - firstSeenAtMs <= newBadgeWindowMs && firstSeenAtMs <= nowMs + newBadgeFutureSkewMs
    }
}
