import Foundation

struct OutboundDeduplicator {
    let window: TimeInterval
    private var lastKey: String?
    private var lastTimestamp: Date?

    init(window: TimeInterval = 2.0) {
        self.window = window
    }

    mutating func shouldTrack(_ url: URL, now: Date = Date()) -> Bool {
        let key = normalizedKey(for: url)
        guard !isWithinWindow(key: key, now: now) else { return false }
        lastKey = key
        lastTimestamp = now
        return true
    }

    private func isWithinWindow(key: String, now: Date) -> Bool {
        guard let lastKey, let lastTimestamp, lastKey == key else { return false }
        let elapsed = now.timeIntervalSince(lastTimestamp)
        return elapsed >= 0 && elapsed < window
    }

    private func normalizedKey(for url: URL) -> String {
        url.absoluteString.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
