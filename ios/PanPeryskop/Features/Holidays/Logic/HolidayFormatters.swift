import Foundation

struct HolidayISODate: Equatable, Comparable, Hashable, Sendable {
    let year: Int
    let month: Int
    let day: Int

    static func < (lhs: HolidayISODate, rhs: HolidayISODate) -> Bool {
        if lhs.year != rhs.year { return lhs.year < rhs.year }
        if lhs.month != rhs.month { return lhs.month < rhs.month }
        return lhs.day < rhs.day
    }

    var isoString: String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    var daysSinceEpoch: Int {
        let adjustedYear = month <= 2 ? year - 1 : year
        let era = (adjustedYear >= 0 ? adjustedYear : adjustedYear - 399) / 400
        let yearOfEra = adjustedYear - era * 400
        let shiftedMonth = month > 2 ? month - 3 : month + 9
        let dayOfYear = (153 * shiftedMonth + 2) / 5 + day - 1
        let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        return era * 146_097 + dayOfEra - 719_468
    }

    static func fromDaysSinceEpoch(_ z: Int) -> HolidayISODate {
        let shifted = z + 719_468
        let era = (shifted >= 0 ? shifted : shifted - 146_096) / 146_097
        let dayOfEra = shifted - era * 146_097
        let yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
        let baseYear = yearOfEra + era * 400
        let dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
        let mp = (5 * dayOfYear + 2) / 153
        let day = dayOfYear - (153 * mp + 2) / 5 + 1
        let month = mp < 10 ? mp + 3 : mp - 9
        let year = month <= 2 ? baseYear + 1 : baseYear
        return HolidayISODate(year: year, month: month, day: day)
    }

    static func parse(_ raw: String) -> HolidayISODate? {
        let parts = raw.split(separator: "-")
        guard parts.count == 3,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2]),
              (1...12).contains(month),
              (1...31).contains(day)
        else {
            return nil
        }
        return HolidayISODate(year: year, month: month, day: day)
    }
}

enum HolidayFormatters: Sendable {
    private static let polishShortMonths = [
        "", "sty", "lut", "mar", "kwi", "maj", "cze",
        "lip", "sie", "wrz", "paź", "lis", "gru",
    ]

    static func todayIso(now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Warsaw") ?? .current
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        let year = parts.year ?? 2026
        let month = parts.month ?? 1
        let day = parts.day ?? 1
        return HolidayISODate(year: year, month: month, day: day).isoString
    }

    static func referenceYear(from todayIso: String) -> Int {
        HolidayISODate.parse(todayIso)?.year ?? 2026
    }

    static func daysBetween(fromIso: String, toIso: String) -> Int? {
        guard let start = HolidayISODate.parse(fromIso),
              let end = HolidayISODate.parse(toIso)
        else {
            return nil
        }
        return end.daysSinceEpoch - start.daysSinceEpoch
    }

    static func isoByAddingDays(_ days: Int, to iso: String) -> String? {
        guard let base = HolidayISODate.parse(iso) else { return nil }
        return HolidayISODate.fromDaysSinceEpoch(base.daysSinceEpoch + days).isoString
    }

    static func dayRange(
        from window: HolidayDateWindow?,
        todayIso: String,
        maxOffset: Int = HolidayCatalog.maxHorizonOffset
    ) -> DayRange {
        guard let window,
              let startDiff = daysBetween(fromIso: todayIso, toIso: window.fromIso)
        else {
            return .defaultOpen
        }
        let clampedStart = min(max(0, startDiff), maxOffset)
        guard let toIso = window.toIso,
              let endDiff = daysBetween(fromIso: todayIso, toIso: toIso)
        else {
            return DayRange(startOffset: clampedStart, endOffset: nil)
        }
        guard endDiff >= 0 else { return .defaultOpen }
        let clampedEnd = min(max(clampedStart, endDiff), maxOffset)
        return DayRange(startOffset: clampedStart, endOffset: clampedEnd)
    }

    static func dateWindow(from range: DayRange, todayIso: String) -> HolidayDateWindow? {
        guard !range.isDefaultOpen,
              let fromIso = isoByAddingDays(range.startOffset, to: todayIso)
        else {
            return nil
        }
        guard let endOffset = range.endOffset else {
            return HolidayDateWindow(fromIso: fromIso, toIso: nil)
        }
        let toIso = isoByAddingDays(max(range.startOffset, endOffset), to: todayIso)
        return HolidayDateWindow(fromIso: fromIso, toIso: toIso)
    }

    static func dateRangePill(_ window: HolidayDateWindow?, referenceYear: Int) -> String {
        guard let window, let start = HolidayISODate.parse(window.fromIso) else {
            return "Kiedy"
        }
        guard let toIso = window.toIso, let end = HolidayISODate.parse(toIso) else {
            return "Od \(shortMonthText(start, includeYear: start.year != referenceYear))"
        }
        if end <= start {
            return shortMonthText(start, includeYear: start.year != referenceYear)
        }
        let startHasYear = start.year != referenceYear && start.year != end.year
        let endHasYear = end.year != referenceYear
        let startText = shortMonthText(start, includeYear: startHasYear)
        let endText = shortMonthText(end, includeYear: endHasYear)
        return "\(startText) – \(endText)"
    }

    static func cardDepartureDate(_ iso: String, referenceYear: Int) -> String {
        guard let parsed = HolidayISODate.parse(iso) else { return iso }
        if parsed.year <= referenceYear + 1 {
            return "\(parsed.day) \(polishShortMonths[parsed.month])"
        }
        return String(format: "%02d.%02d.%02d", parsed.day, parsed.month, parsed.year % 100)
    }

    static func nightsLabel(_ nights: Int) -> String {
        if nights == 1 { return "1 noc" }
        let mod100 = abs(nights) % 100
        let mod10 = abs(nights) % 10
        if (2...4).contains(mod10) && !(12...14).contains(mod100) {
            return "\(nights) noce"
        }
        return "\(nights) nocy"
    }

    static func offersCountCTA(_ count: Int) -> String {
        if count == 1 { return "Pokaż 1 ofertę" }
        return "Pokaż \(offersCountText(count))"
    }

    static func offersCountText(_ count: Int) -> String {
        if count == 1 { return "1 oferta" }
        let mod100 = abs(count) % 100
        let mod10 = abs(count) % 10
        if (2...4).contains(mod10) && !(12...14).contains(mod100) {
            return "\(count) oferty"
        }
        return "\(count) ofert"
    }

    static func displayBoardLabel(for offer: HolidayOffer, languageCode: String) -> String? {
        guard offer.boardGroup != .ro else { return nil }
        let label = boardLabel(for: offer, languageCode: languageCode)
        return label == HolidayBoardGroup.ro.polishLabel ? nil : label
    }

    static func boardLabel(for offer: HolidayOffer, languageCode: String) -> String {
        if let translated = Vocabulary.word(offer.boardDescription, language: languageCode) {
            return translated
        }
        if offer.isAllInclusive24h {
            return "All Inclusive 24h"
        }
        return offer.boardGroup.polishLabel
    }

    static func starsText(_ stars: Int) -> String {
        let clamped = max(0, min(5, stars))
        return String(repeating: "★", count: clamped)
    }

    static func starsAccessibilityLabel(_ stars: Int) -> String? {
        let clamped = max(0, min(5, stars))
        guard clamped > 0 else { return nil }
        if clamped == 1 { return "1 gwiazdka" }
        if (2...4).contains(clamped) { return "\(clamped) gwiazdki" }
        return "\(clamped) gwiazdek"
    }

    static func operatorSavingsText(for offer: HolidayOffer, region: Region) -> String? {
        guard let savings = offer.operatorSpreadSavingsPLN, savings >= 100 else {
            return nil
        }
        return "\(region.localPrice(savings)) taniej"
    }

    static func destinationPillTitle(for countries: Set<String>) -> String {
        guard !countries.isEmpty else { return "Kierunek" }
        if countries.count == 1, let only = countries.first {
            return only
        }
        return "Kierunki (\(countries.count))"
    }

    static func travelersPillTitle(for travelers: HolidayTravelers) -> String {
        guard !travelers.isDefault else { return "Liczba osób" }
        if travelers.children > 0 {
            return "\(travelers.adults)+\(travelers.children) os."
        }
        if travelers.adults == 1 {
            return "1 dorosły"
        }
        return "\(travelers.adults) dorosłych"
    }

    private static func shortMonthText(_ date: HolidayISODate, includeYear: Bool) -> String {
        let monthName = polishShortMonths[date.month]
        guard includeYear else {
            return "\(date.day) \(monthName)"
        }
        return "\(date.day) \(monthName) \(date.year)"
    }
}

enum HolidayAnalyticsFormatter: Sendable {
    private static let maxListedCountries = 3

    static func originValue(
        for codes: Set<String>,
        in options: [HolidayAirportOption]
    ) -> String {
        let normalized = HolidayCatalog.normalizedOriginSelection(codes)
        let ordered = HolidayCatalog.orderedOriginCodes(normalized, in: options)
        guard !ordered.isEmpty else { return "all" }
        return ordered.joined(separator: ",")
    }

    static func dateWindowValue(_ window: HolidayDateWindow?) -> String {
        guard let window else { return "clear" }
        guard let toIso = window.toIso else { return "from_only" }
        guard let span = HolidayFormatters.daysBetween(fromIso: window.fromIso, toIso: toIso) else {
            return "custom"
        }
        return dateSpanBucket(max(0, span))
    }

    static func countriesValue(for countries: Set<String>) -> String {
        guard !countries.isEmpty else { return "clear" }
        let sorted = countries.sorted()
        guard sorted.count <= maxListedCountries else {
            return "multi_\(sorted.count)"
        }
        return sorted.joined(separator: ",")
    }

    static func travelersValue(for travelers: HolidayTravelers) -> String {
        "\(travelers.adults)_\(travelers.children)"
    }

    static func filterSheetValue(for filter: HolidayFilterState) -> String {
        let tokens = activeSheetTokens(for: filter)
        guard !tokens.isEmpty else { return "clear" }
        return tokens.joined(separator: "|")
    }

    static func paginationValue(visibleCount: Int, pageSize: Int) -> String {
        let safeSize = max(1, pageSize)
        let page = (max(1, visibleCount) + safeSize - 1) / safeSize
        return "page_\(page)"
    }

    static func toggleValue(name: String, isNowActive: Bool) -> String {
        "\(name)_\(isNowActive ? "on" : "off")"
    }

    static func outboundExtra(for offer: HolidayOffer) -> [String: String] {
        [
            "country": offer.country,
            "origin": offer.originCode,
        ]
    }

    private static func dateSpanBucket(_ days: Int) -> String {
        if days == 0 { return "1d" }
        if days <= 6 { return "2-7d" }
        if days <= 13 { return "8-14d" }
        if days <= 29 { return "15-30d" }
        return "31+d"
    }

    private static func activeSheetTokens(for filter: HolidayFilterState) -> [String] {
        var tokens: [String] = []
        appendCSVToken("trip", values: filter.tripTypes.map(\.rawValue).sorted(), to: &tokens)
        appendCSVToken("board", values: filter.boards.map(\.rawValue).sorted(), to: &tokens)
        if let stars = filter.minStars {
            tokens.append("stars:\(stars.rawValue)+")
        }
        if let rating = filter.minRating {
            tokens.append("rating:\(rating.rawValue)")
        }
        appendCSVToken("nights", values: filter.nightsBuckets.map(\.rawValue).sorted(), to: &tokens)
        if let maxPrice = filter.maxPricePLN {
            tokens.append("max:\(maxPrice)")
        }
        return tokens
    }

    private static func appendCSVToken(
        _ prefix: String,
        values: [String],
        to tokens: inout [String]
    ) {
        guard !values.isEmpty else { return }
        tokens.append("\(prefix):\(values.joined(separator: ","))")
    }
}
