import Foundation

enum DayLabels {
    static func date(offset: Int, now: Date = Date()) -> Date {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: now)
        return calendar.date(byAdding: .day, value: offset, to: today) ?? now
    }

    static func relative(offset: Int) -> String? {
        switch offset {
        case 0: return "Dziś"
        case 1: return "Jutro"
        default: return nil
        }
    }

    static func title(offset: Int, now: Date = Date()) -> String {
        if let relative = relative(offset: offset) { return relative }
        return title(for: date(offset: offset, now: now), now: now)
    }

    static func title(for date: Date, now: Date = Date()) -> String {
        let day = AppConstants.shortDayNoYearFormatter.string(from: date)
        let weekday = AppConstants.weekdayFullFormatter.string(from: date).capitalized
        return "\(day), \(weekday)"
    }

    static func short(offset: Int, now: Date = Date()) -> String {
        AppConstants.shortDayNoYearFormatter.string(from: date(offset: offset, now: now))
    }

    static func pill(offset: Int, now: Date = Date()) -> String {
        relative(offset: offset) ?? short(offset: offset, now: now)
    }

    static func rangePill(_ range: DayRange, now: Date = Date()) -> String {
        guard let endOffset = range.endOffset else {
            return openRangePill(startOffset: range.startOffset, now: now)
        }
        if endOffset <= range.startOffset {
            return pill(offset: range.startOffset, now: now)
        }
        return "\(pill(offset: range.startOffset, now: now)) – \(short(offset: endOffset, now: now))"
    }

    static func monthTitle(offset: Int, now: Date = Date()) -> String {
        monthTitle(for: date(offset: offset, now: now))
    }

    static func monthTitle(for date: Date) -> String {
        AppConstants.monthYearFormatter.string(from: date).capitalized
    }

    private static func openRangePill(startOffset: Int, now: Date) -> String {
        switch startOffset {
        case 0: return "Od dziś"
        case 1: return "Od jutra"
        default: return "Od \(short(offset: startOffset, now: now))"
        }
    }
}

// Store an absolute date so a past selection resets to today on a later launch.
enum StoredDay {
    static func loadOffset(key: String) -> Int? {
        guard let iso = UserDefaults.standard.string(forKey: key),
              let stored = AppConstants.isoDayFormatter.date(from: iso)
        else { return nil }
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: Date())
        let days = calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: stored)).day ?? 0
        return days >= 0 ? days : nil
    }

    static func save(offset: Int, key: String) {
        let iso = AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: offset))
        UserDefaults.standard.set(iso, forKey: key)
    }
}
