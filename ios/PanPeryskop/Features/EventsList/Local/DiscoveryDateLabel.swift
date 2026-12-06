import Foundation

enum DiscoveryDateLabel {
    private static let separator = " · "

    static func format(post: Post, now: Date = Date()) -> String {
        format(
            createdAtMs: post.created_at,
            time: ProviderSortRank.effectiveTime(for: post),
            now: now
        )
    }

    static func format(createdAtMs: Int64, time: String?, now: Date = Date()) -> String {
        format(date: date(fromMs: createdAtMs), time: time, now: now)
    }

    static func format(isoDay: String, time: String?, now: Date = Date()) -> String? {
        guard let parsed = AppConstants.isoDayFormatter.date(from: isoDay) else { return nil }
        return format(date: parsed, time: time, now: now)
    }

    static func format(date: Date, time: String?, now: Date = Date()) -> String {
        let dayText = dayToken(for: date, now: now)
        guard let normalizedTime = ProviderSortRank.normalizedTime(time) else {
            return dayText
        }
        return "\(dayText)\(separator)\(normalizedTime)"
    }

    static func isTodayOrTomorrow(post: Post, now: Date = Date()) -> Bool {
        isTodayOrTomorrow(date: date(fromMs: post.created_at), now: now)
    }

    static func isTodayOrTomorrow(date: Date, now: Date = Date()) -> Bool {
        DayLabels.relative(offset: dayOffset(for: date, now: now)) != nil
    }

    private static func date(fromMs ms: Int64) -> Date {
        Date(timeIntervalSince1970: TimeInterval(ms) / 1000)
    }

    private static func dayToken(for date: Date, now: Date) -> String {
        let offset = dayOffset(for: date, now: now)
        return DayLabels.relative(offset: offset) ?? AppConstants.dayShortMonthFormatter.string(from: date)
    }

    private static func dayOffset(for date: Date, now: Date) -> Int {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: now)
        let target = calendar.startOfDay(for: date)
        return calendar.dateComponents([.day], from: today, to: target).day ?? 0
    }
}
