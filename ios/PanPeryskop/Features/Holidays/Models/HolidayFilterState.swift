import Foundation

enum HolidayTripTypeFilter: String, CaseIterable, Identifiable, Hashable, Sendable {
    case deals = "deals"
    case lastMinute = "last_minute"
    case firstMinute = "first_minute"
    case cityBreak = "city_break"
    case exotic = "exotic"
    case roundTrip = "round_trip"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .deals: return "Okazje -%"
        case .lastMinute: return "Last Minute"
        case .firstMinute: return "First Minute"
        case .cityBreak: return "City Break"
        case .exotic: return "Egzotyka"
        case .roundTrip: return "Objazdowe"
        }
    }
}

enum HolidayBoardFilter: String, CaseIterable, Identifiable, Hashable, Sendable {
    case allInclusive = "all_inclusive"
    case allInclusive24h = "all_inclusive_24h"
    case fullBoard = "fb"
    case halfBoard = "hb"
    case bedAndBreakfast = "bb"
    case program = "prog"
    case roomOnly = "ro"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .allInclusive: return "All Inclusive"
        case .allInclusive24h: return "All Inclusive 24h"
        case .fullBoard: return "Trzy posiłki"
        case .halfBoard: return "Dwa posiłki"
        case .bedAndBreakfast: return "Śniadania"
        case .program: return "Wg programu"
        case .roomOnly: return "Własne"
        }
    }

    func matches(_ offer: HolidayOffer) -> Bool {
        switch self {
        case .allInclusive:
            return offer.boardGroup == .allInclusive
        case .allInclusive24h:
            return offer.isAllInclusive24h
        case .fullBoard:
            return offer.boardGroup == .fb
        case .halfBoard:
            return offer.boardGroup == .hb
        case .bedAndBreakfast:
            return offer.boardGroup == .bb
        case .program:
            return offer.boardGroup == .prog
        case .roomOnly:
            return offer.boardGroup == .ro
        }
    }
}

enum HolidayStarsFilter: Int, CaseIterable, Identifiable, Hashable, Sendable {
    case fiveOnly = 5
    case fourPlus = 4
    case threePlus = 3

    var id: Int { rawValue }

    var label: String {
        switch self {
        case .fiveOnly: return "5★"
        case .fourPlus: return "4★+"
        case .threePlus: return "3★+"
        }
    }

    func matches(_ stars: Int) -> Bool {
        stars >= rawValue
    }
}

enum HolidayRatingTier: String, CaseIterable, Identifiable, Hashable, Sendable {
    case exceptional = "exceptional"
    case great = "great"
    case veryGood = "very_good"
    case good = "good"

    var id: String { rawValue }

    var minScore5: Double {
        switch self {
        case .exceptional: return 4.75
        case .great: return 4.50
        case .veryGood: return 3.80
        case .good: return 3.00
        }
    }

    func label(for region: Region) -> String {
        "Min. \(region.hotelScoreLabel(minScore5))"
    }

    func matches(_ rating: Double?) -> Bool {
        guard let rating else { return false }
        return rating >= minScore5
    }
}

enum HolidayNightsBucket: String, CaseIterable, Identifiable, Hashable, Sendable {
    case short = "1-5"
    case week = "6-8"
    case extended = "9-15"
    case longStay = "16+"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .short: return "1–5 nocy"
        case .week: return "6–8 nocy"
        case .extended: return "9–15 nocy"
        case .longStay: return "≥ 16 nocy"
        }
    }

    func matches(_ nights: Int) -> Bool {
        switch self {
        case .short: return (1...5).contains(nights)
        case .week: return (6...8).contains(nights)
        case .extended: return (9...15).contains(nights)
        case .longStay: return nights >= 16
        }
    }
}

struct HolidayDateWindow: Equatable, Hashable, Sendable, Codable {
    let fromIso: String
    let toIso: String?

    func matches(_ departureIso: String) -> Bool {
        guard departureIso >= fromIso else { return false }
        guard let toIso else { return true }
        return departureIso <= toIso
    }
}

struct HolidayFilterState: Equatable, Hashable, Sendable {
    var dateWindow: HolidayDateWindow? = nil
    var countries: Set<String> = []
    var tripTypes: Set<HolidayTripTypeFilter> = []
    var boards: Set<HolidayBoardFilter> = []
    var minStars: HolidayStarsFilter? = nil
    var minRating: HolidayRatingTier? = nil
    var nightsBuckets: Set<HolidayNightsBucket> = []
    var maxPricePLN: Int? = nil
    var sort: HolidaySortOption = .cheapest
    var searchQuery: String = ""

    var hasActiveDateFilter: Bool { dateWindow != nil }
    var hasActiveCountryFilter: Bool { !countries.isEmpty }
    var hasActiveSearch: Bool { !trimmedQuery.isEmpty }

    var trimmedQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var sheetFilterCount: Int {
        var count = 0
        count += tripTypes.count
        count += boards.count
        if minStars != nil { count += 1 }
        if minRating != nil { count += 1 }
        count += nightsBuckets.count
        if maxPricePLN != nil { count += 1 }
        return count
    }

    var isDefaultUnfiltered: Bool {
        dateWindow == nil
            && countries.isEmpty
            && tripTypes.isEmpty
            && boards.isEmpty
            && minStars == nil
            && minRating == nil
            && nightsBuckets.isEmpty
            && maxPricePLN == nil
            && !hasActiveSearch
    }

    var isExclusivelyAllInclusiveBoard: Bool {
        guard !boards.isEmpty else { return false }
        return boards.allSatisfy { $0 == .allInclusive || $0 == .allInclusive24h }
    }

    var isNarrowedBeyondTopBars: Bool {
        !countries.isEmpty
            || dateWindow != nil
            || !tripTypes.isEmpty
            || !boards.isEmpty
            || minStars != nil
            || minRating != nil
            || !nightsBuckets.isEmpty
            || maxPricePLN != nil
    }
}
