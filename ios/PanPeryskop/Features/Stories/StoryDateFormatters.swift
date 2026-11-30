import Foundation

enum EventDateFormatter {
    static func eventDay(_ ms: Int64, now: Date = Date()) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000)
        let calendar = AppConstants.warsawCalendar
        let day = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        let diff = calendar.dateComponents([.day], from: today, to: day).day ?? 0
        return label(for: date, diff: diff, now: now)
    }

    private static func label(for date: Date, diff: Int, now: Date) -> String {
        if let relative = DayLabels.relative(offset: diff) { return relative }
        if diff == 2 { return "Pojutrze" }
        if (3...6).contains(diff) {
            return AppConstants.weekdayFullFormatter.string(from: date)
        }
        return AppConstants.shortDayMonthText(date, now: now)
    }
}
