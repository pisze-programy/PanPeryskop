import Foundation

// Reuse DateFormatter instances because creating them per row is expensive.
extension AppConstants {
    static let isoDayFormatter: DateFormatter = makeFormatter("yyyy-MM-dd", locale: Locale(identifier: "en_US_POSIX"))
    static let shortDayFormatter: DateFormatter = makeFormatter("dd.MM")
    static let shortDayYearFormatter: DateFormatter = makeFormatter("dd.MM.yy")
    static let weekdayFormatter: DateFormatter = makeFormatter("EEE")
    static let weekdayFullFormatter: DateFormatter = makeFormatter("EEEE")
    static let dayMonthFormatter: DateFormatter = makeFormatter("d MMMM")
    static let dayMonthYearFormatter: DateFormatter = makeFormatter("d MMMM yyyy")
    static let dayShortMonthFormatter: DateFormatter = makeFormatter("d MMM")
    static let dayOnlyFormatter: DateFormatter = makeFormatter("d")
    static let fullDateFormatter: DateFormatter = makeFormatter("d MMM yyyy")
    static let monthFormatter: DateFormatter = makeFormatter("LLLL")
    static let monthShortFormatter: DateFormatter = makeFormatter("LLL")
    static let monthShortYearFormatter: DateFormatter = makeFormatter("LLL yyyy")
    static let monthYearFormatter: DateFormatter = makeFormatter("LLLL yyyy")
    static let hourFormatter: DateFormatter = makeFormatter("HH:mm", locale: Locale(identifier: "en_US_POSIX"))

    static func isSameYear(_ date: Date, as reference: Date = Date()) -> Bool {
        warsawCalendar.component(.year, from: date) == warsawCalendar.component(.year, from: reference)
    }

    static func shortDayText(_ date: Date, now: Date = Date()) -> String {
        isSameYear(date, as: now)
            ? shortDayFormatter.string(from: date)
            : shortDayYearFormatter.string(from: date)
    }

    static func dayMonthText(_ date: Date, now: Date = Date()) -> String {
        isSameYear(date, as: now)
            ? dayMonthFormatter.string(from: date)
            : dayMonthYearFormatter.string(from: date)
    }

    static func shortDayMonthText(_ date: Date, now: Date = Date()) -> String {
        isSameYear(date, as: now)
            ? dayShortMonthFormatter.string(from: date)
            : fullDateFormatter.string(from: date)
    }

    private static func makeFormatter(_ format: String, locale: Locale = Region.fallback.locale) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = warsawCalendar
        formatter.timeZone = warsawTimeZone
        formatter.locale = locale
        formatter.dateFormat = format
        return formatter
    }
}
