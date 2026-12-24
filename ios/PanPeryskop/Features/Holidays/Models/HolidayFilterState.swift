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

    var v2BitMask: Int {
        switch self {
        case .allInclusive: return (1 << 0) | (1 << 5)
        case .allInclusive24h: return 1 << 5
        case .halfBoard: return 1 << 1
        case .bedAndBreakfast: return 1 << 2
        case .fullBoard: return 1 << 3
        case .roomOnly: return 1 << 4
        case .program: return 1 << 6
        }
    }

    func matches(_ offer: HolidayOffer) -> Bool {
        if matchesSingleOffer(offer) { return true }
        return offer.browseCapabilities?.matches(board: self) ?? false
    }

    private func matchesSingleOffer(_ offer: HolidayOffer) -> Bool {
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

    func matches(_ offer: HolidayOffer) -> Bool {
        guard let rating = HolidayScoring.bayesianRating(for: offer) else { return false }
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

    var v2BitMask: Int {
        switch self {
        case .short: return 1 << 0
        case .week: return 1 << 1
        case .extended: return 1 << 2
        case .longStay: return 1 << 3
        }
    }

    static func bitMask(forNights nights: Int) -> Int {
        guard nights >= 1 else { return 0 }
        if nights <= 5 { return HolidayNightsBucket.short.v2BitMask }
        if nights <= 8 { return HolidayNightsBucket.week.v2BitMask }
        if nights <= 15 { return HolidayNightsBucket.extended.v2BitMask }
        return HolidayNightsBucket.longStay.v2BitMask
    }

    func matches(_ nights: Int) -> Bool {
        switch self {
        case .short: return (1...5).contains(nights)
        case .week: return (6...8).contains(nights)
        case .extended: return (9...15).contains(nights)
        case .longStay: return nights >= 16
        }
    }

    func matches(_ offer: HolidayOffer) -> Bool {
        if matches(offer.nights) { return true }
        return offer.browseCapabilities?.matches(nightsBucket: self) ?? false
    }
}

struct HolidayDateWindow: Equatable, Hashable, Sendable, Codable {
    let fromIso: String
    let toIso: String?

    func matches(departureIso: String, nights: Int) -> Bool {
        guard departureIso >= fromIso else { return false }
        guard let toIso else { return true }
        if toIso <= fromIso {
            return departureIso == fromIso
        }
        guard nights > 0,
              let returnIso = HolidayFormatters.isoByAddingDays(nights, to: departureIso)
        else {
            return false
        }
        return returnIso <= toIso
    }
}

struct HolidayTravelers: Equatable, Hashable, Sendable {
    static let adultsRange = 1...6
    static let childrenRange = 0...4
    static let `default` = HolidayTravelers(adults: 2, children: 0)

    var adults: Int {
        didSet {
            let clamped = Self.clampAdults(adults)
            if adults != clamped { adults = clamped }
        }
    }

    var children: Int {
        didSet {
            let clamped = Self.clampChildren(children)
            if children != clamped { children = clamped }
        }
    }

    init(adults: Int = 2, children: Int = 0) {
        self.adults = Self.clampAdults(adults)
        self.children = Self.clampChildren(children)
    }

    var isDefault: Bool {
        self == Self.default
    }

    var totalCount: Int {
        adults + children
    }

    private static func clampAdults(_ value: Int) -> Int {
        min(max(value, adultsRange.lowerBound), adultsRange.upperBound)
    }

    private static func clampChildren(_ value: Int) -> Int {
        min(max(value, childrenRange.lowerBound), childrenRange.upperBound)
    }
}

struct HolidayFilterState: Equatable, Hashable, Sendable {
    var dateWindow: HolidayDateWindow? = nil
    var countries: Set<String> = []
    var travelers: HolidayTravelers = .default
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
    var hasActiveTravelersFilter: Bool { !travelers.isDefault }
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

    var hasActiveFilters: Bool {
        isNarrowedBeyondTopBars || !travelers.isDefault
    }
}
