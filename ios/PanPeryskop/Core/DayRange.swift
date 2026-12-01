import Foundation

struct DayRange: Equatable, Sendable {
    let startOffset: Int
    let endOffset: Int?

    static let defaultOpen = DayRange(startOffset: 0, endOffset: nil)

    var isDefaultOpen: Bool {
        self == .defaultOpen
    }

    init(startOffset: Int, endOffset: Int? = nil) {
        self.startOffset = startOffset
        self.endOffset = endOffset
    }

    func resolvedEnd(maxOffset: Int) -> Int {
        min(max(startOffset, endOffset ?? maxOffset), maxOffset)
    }

    func clamped(maxOffset: Int) -> DayRange {
        let upper = max(0, maxOffset)
        let clampedStart = min(max(0, startOffset), upper)
        guard let endOffset else {
            return DayRange(startOffset: clampedStart, endOffset: nil)
        }
        let clampedEnd = min(max(clampedStart, endOffset), upper)
        return DayRange(startOffset: clampedStart, endOffset: clampedEnd)
    }

    func contains(_ offset: Int) -> Bool {
        guard offset >= startOffset else { return false }
        guard let endOffset else { return true }
        return offset <= endOffset
    }
}

struct DayRangeDraft: Equatable, Sendable {
    enum Phase: Equatable, Sendable {
        case freshStart
        case pickingEnd
    }

    var range: DayRange
    var phase: Phase = .freshStart

    init(range: DayRange, phase: Phase = .freshStart) {
        self.range = range
        self.phase = phase
    }

    mutating func applyTap(_ offset: Int) {
        self = applyingTap(offset)
    }

    func applyingTap(_ offset: Int) -> DayRangeDraft {
        switch phase {
        case .freshStart:
            return applyFreshStartTap(offset)
        case .pickingEnd:
            return applyPickingEndTap(offset)
        }
    }

    private func applyFreshStartTap(_ offset: Int) -> DayRangeDraft {
        let singleDay = DayRange(startOffset: offset, endOffset: offset)
        if range == singleDay {
            return DayRangeDraft(range: .defaultOpen, phase: .freshStart)
        }
        return DayRangeDraft(range: singleDay, phase: .pickingEnd)
    }

    private func applyPickingEndTap(_ offset: Int) -> DayRangeDraft {
        if offset > range.startOffset {
            return DayRangeDraft(
                range: DayRange(startOffset: range.startOffset, endOffset: offset),
                phase: .freshStart
            )
        }
        if offset == range.startOffset {
            return DayRangeDraft(range: .defaultOpen, phase: .freshStart)
        }
        return DayRangeDraft(
            range: DayRange(startOffset: offset, endOffset: offset),
            phase: .pickingEnd
        )
    }
}

// Store ISO dates so an expired saved range resets to open-ended on a later launch.
enum StoredDayRange {
    private static let fromKey = "from"
    private static let toKey = "to"

    static func load(
        key: String,
        maxOffset: Int,
        now: Date = Date(),
        defaults: UserDefaults = .standard
    ) -> DayRange {
        guard let payload = defaults.dictionary(forKey: key) as? [String: String],
              let fromIso = payload[fromKey]
        else { return .defaultOpen }
        let today = AppConstants.warsawCalendar.startOfDay(for: now)
        guard let fromOffset = dayOffset(for: fromIso, today: today) else { return .defaultOpen }
        return resolveLoadedRange(
            fromOffset: fromOffset,
            toIso: payload[toKey],
            today: today,
            maxOffset: maxOffset
        )
    }

    static func save(
        _ range: DayRange,
        key: String,
        now: Date = Date(),
        defaults: UserDefaults = .standard
    ) {
        let fromIso = AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: range.startOffset, now: now))
        var payload = [fromKey: fromIso]
        if let endOffset = range.endOffset {
            payload[toKey] = AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: endOffset, now: now))
        }
        defaults.set(payload, forKey: key)
    }

    private static func resolveLoadedRange(
        fromOffset: Int,
        toIso: String?,
        today: Date,
        maxOffset: Int
    ) -> DayRange {
        let upper = max(0, maxOffset)
        guard fromOffset <= upper else { return .defaultOpen }
        guard let toIso else {
            return fromOffset < 0 ? .defaultOpen : DayRange(startOffset: fromOffset, endOffset: nil)
        }
        guard let toOffset = dayOffset(for: toIso, today: today),
              toOffset >= 0,
              toOffset >= fromOffset
        else { return .defaultOpen }
        return DayRange(startOffset: max(0, fromOffset), endOffset: toOffset).clamped(maxOffset: upper)
    }

    private static func dayOffset(for iso: String, today: Date) -> Int? {
        guard let parsed = AppConstants.isoDayFormatter.date(from: iso) else { return nil }
        let calendar = AppConstants.warsawCalendar
        let target = calendar.startOfDay(for: parsed)
        return calendar.dateComponents([.day], from: today, to: target).day
    }
}
