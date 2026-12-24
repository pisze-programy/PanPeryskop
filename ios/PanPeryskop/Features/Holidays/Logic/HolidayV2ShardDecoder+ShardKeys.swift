import Foundation

extension HolidayV2ShardDecoder {
    static func isAggregateOrigin(_ origin: String) -> Bool {
        let upper = origin.uppercased()
        return upper == HolidayCatalog.allOriginCode || upper == HolidayCatalog.polandOriginCode
    }

    static func termShardKeys(
        forOrigin origin: String,
        dateWindow: HolidayDateWindow,
        availableKeys: [String]? = nil,
        matchReturnDate: Bool = true
    ) -> [String] {
        guard let fromDate = HolidayISODate.parse(dateWindow.fromIso) else { return [] }
        let aggregate = isAggregateOrigin(origin)
        guard let toIso = dateWindow.toIso else {
            return openEndedShardKeys(
                fromDate: fromDate,
                fromIso: dateWindow.fromIso,
                aggregate: aggregate,
                availableKeys: availableKeys
            )
        }
        guard let toDate = HolidayISODate.parse(toIso) else { return [] }
        let lastDeparture = resolvedLastDeparture(
            fromDate: fromDate,
            toDate: toDate,
            matchReturnDate: matchReturnDate
        )
        let generated = aggregate
            ? generateAggregateShardKeys(from: fromDate, through: lastDeparture)
            : generateMonthlyShardKeys(from: fromDate, through: lastDeparture)
        return filterAvailableKeys(generated, availableKeys: availableKeys)
    }

    static func shardKey(forDepartureIso iso: String, aggregate: Bool) -> String? {
        guard let date = HolidayISODate.parse(iso) else { return nil }
        guard aggregate else {
            return formatMonthlyKey(year: date.year, month: date.month)
        }
        return formatAggregateKey(year: date.year, month: date.month, decade: decadeBucket(forDay: date.day))
    }

    static func bucketEndIso(forShardKey key: String) -> String? {
        if key.count == 7 {
            return "\(key)-31"
        }
        guard key.count == 10 else { return nil }
        let monthPrefix = String(key.prefix(7))
        let suffix = String(key.suffix(3))
        switch suffix {
        case "-d1": return "\(monthPrefix)-10"
        case "-d2": return "\(monthPrefix)-20"
        case "-d3": return "\(monthPrefix)-31"
        default: return nil
        }
    }

    private static func resolvedLastDeparture(
        fromDate: HolidayISODate,
        toDate: HolidayISODate,
        matchReturnDate: Bool
    ) -> HolidayISODate {
        guard matchReturnDate, toDate > fromDate else { return max(fromDate, toDate) }
        return HolidayISODate.fromDaysSinceEpoch(toDate.daysSinceEpoch - 1)
    }

    private static func openEndedShardKeys(
        fromDate: HolidayISODate,
        fromIso: String,
        aggregate: Bool,
        availableKeys: [String]?
    ) -> [String] {
        if let availableKeys {
            return filterOpenEndedAvailableKeys(availableKeys, fromIso: fromIso)
        }
        if aggregate {
            return [formatAggregateKey(year: fromDate.year, month: fromDate.month, decade: decadeBucket(forDay: fromDate.day))]
        }
        return [formatMonthlyKey(year: fromDate.year, month: fromDate.month)]
    }

    private static func filterOpenEndedAvailableKeys(
        _ availableKeys: [String],
        fromIso: String
    ) -> [String] {
        let matching = availableKeys.filter { isShardKeyAtOrAfter($0, fromIso: fromIso) }
        return Array(Set(matching)).sorted()
    }

    private static func isShardKeyAtOrAfter(_ key: String, fromIso: String) -> Bool {
        guard let endIso = bucketEndIso(forShardKey: key) else { return false }
        return endIso >= fromIso
    }

    private static func generateAggregateShardKeys(
        from start: HolidayISODate,
        through end: HolidayISODate
    ) -> [String] {
        var year = start.year
        var month = start.month
        var decade = decadeBucket(forDay: start.day)
        let endYear = end.year
        let endMonth = end.month
        let endDecade = decadeBucket(forDay: end.day)
        var keys: [String] = []
        while compareDecadeCursor(year, month, decade, to: endYear, endMonth, endDecade) <= 0 {
            keys.append(formatAggregateKey(year: year, month: month, decade: decade))
            advanceDecadeCursor(year: &year, month: &month, decade: &decade)
        }
        return keys
    }

    private static func generateMonthlyShardKeys(
        from start: HolidayISODate,
        through end: HolidayISODate
    ) -> [String] {
        var year = start.year
        var month = start.month
        var keys: [String] = []
        while compareMonthCursor(year, month, to: end.year, end.month) <= 0 {
            keys.append(formatMonthlyKey(year: year, month: month))
            advanceMonthCursor(year: &year, month: &month)
        }
        return keys
    }

    private static func filterAvailableKeys(
        _ generated: [String],
        availableKeys: [String]?
    ) -> [String] {
        guard let availableKeys else { return generated }
        let availableSet = Set(availableKeys)
        return generated.filter { availableSet.contains($0) }
    }

    private static func decadeBucket(forDay day: Int) -> Int {
        if day <= 10 { return 1 }
        if day <= 20 { return 2 }
        return 3
    }

    private static func formatMonthlyKey(year: Int, month: Int) -> String {
        String(format: "%04d-%02d", year, month)
    }

    private static func formatAggregateKey(year: Int, month: Int, decade: Int) -> String {
        String(format: "%04d-%02d-d%d", year, month, decade)
    }

    private static func compareMonthCursor(
        _ year: Int,
        _ month: Int,
        to endYear: Int,
        _ endMonth: Int
    ) -> Int {
        if year != endYear { return year < endYear ? -1 : 1 }
        if month != endMonth { return month < endMonth ? -1 : 1 }
        return 0
    }

    private static func compareDecadeCursor(
        _ year: Int,
        _ month: Int,
        _ decade: Int,
        to endYear: Int,
        _ endMonth: Int,
        _ endDecade: Int
    ) -> Int {
        let monthCmp = compareMonthCursor(year, month, to: endYear, endMonth)
        if monthCmp != 0 { return monthCmp }
        if decade != endDecade { return decade < endDecade ? -1 : 1 }
        return 0
    }

    private static func advanceMonthCursor(year: inout Int, month: inout Int) {
        if month < 12 {
            month += 1
            return
        }
        month = 1
        year += 1
    }

    private static func advanceDecadeCursor(year: inout Int, month: inout Int, decade: inout Int) {
        if decade < 3 {
            decade += 1
            return
        }
        decade = 1
        advanceMonthCursor(year: &year, month: &month)
    }
}
