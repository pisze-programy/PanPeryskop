import Foundation

enum EventsDateHeaderFormatter {
    static func title(for date: Date, now: Date = Date()) -> String {
        let calendar = AppConstants.warsawCalendar
        let targetDay = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        let diff = calendar.dateComponents([.day], from: today, to: targetDay).day ?? 0
        let dayMonth = AppConstants.shortDayNoYearFormatter.string(from: date)
        switch diff {
        case 0:
            return "Dziś, \(dayMonth)"
        case 1:
            return "Jutro, \(dayMonth)"
        default:
            let weekday = AppConstants.weekdayFullFormatter.string(from: date).capitalized
            return "\(dayMonth), \(weekday)"
        }
    }

    static func title(isoDay: String, now: Date = Date()) -> String {
        guard let date = AppConstants.isoDayFormatter.date(from: isoDay) else { return isoDay }
        return title(for: date, now: now)
    }

    static func title(dayOffset: Int, now: Date = Date()) -> String {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: now)
        let date = calendar.date(byAdding: .day, value: dayOffset, to: today) ?? now
        return title(for: date, now: now)
    }
}
