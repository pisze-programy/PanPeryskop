import Foundation

enum StayRange {
    static func nights(from checkin: String, to checkout: String) -> Int {
        guard let start = day(checkin), let end = day(checkout) else { return 1 }
        let count = AppConstants.warsawCalendar.dateComponents([.day], from: start, to: end).day ?? 1
        return max(1, count)
    }

    static func label(from checkin: String, to checkout: String, now: Date = Date()) -> String {
        let count = nights(from: checkin, to: checkout)
        return "\(count) \(nightsWord(count)), \(dates(checkin, checkout, now: now))"
    }

    static func totalPriceLabel(from checkin: String, to checkout: String, now: Date = Date()) -> String {
        "Za całość (\(label(from: checkin, to: checkout, now: now)))"
    }

    private static func dates(_ checkin: String, _ checkout: String, now: Date) -> String {
        guard let start = day(checkin), let end = day(checkout) else { return "" }
        let calendar = AppConstants.warsawCalendar
        let sameYear = calendar.isDate(start, equalTo: end, toGranularity: .year)
        guard sameYear else {
            let startText = AppConstants.dayMonthYearFormatter.string(from: start)
            let endText = AppConstants.dayMonthYearFormatter.string(from: end)
            return "\(startText) - \(endText)"
        }
        let endText = AppConstants.dayMonthText(end, now: now)
        let sameMonth = calendar.isDate(start, equalTo: end, toGranularity: .month)
        guard sameMonth else {
            return "\(AppConstants.dayMonthFormatter.string(from: start)) - \(endText)"
        }
        return "\(dayOnly(start))-\(endText)"
    }

    // Polish teens (12-14) always take "nocy" regardless of the last digit.
    static func nightsWord(_ count: Int) -> String {
        let lastTwo = count % 100
        if lastTwo >= 12 && lastTwo <= 14 { return "nocy" }
        switch count % 10 {
        case 1: return "noc"
        case 2, 3, 4: return "noce"
        default: return "nocy"
        }
    }

    private static func day(_ iso: String) -> Date? {
        AppConstants.isoDayFormatter.date(from: iso)
    }

    private static func dayOnly(_ date: Date) -> String {
        AppConstants.dayOnlyFormatter.string(from: date)
    }
}
