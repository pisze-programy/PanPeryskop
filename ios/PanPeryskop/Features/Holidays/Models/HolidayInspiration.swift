import Foundation

struct HolidayInspirationPreset: Equatable, Hashable, Sendable {
    let countries: Set<String>
    let dateWindow: HolidayDateWindow?
    let tripTypes: Set<HolidayTripTypeFilter>
    let boards: Set<HolidayBoardFilter>
}

struct HolidayInspiration: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let title: String
    let preset: HolidayInspirationPreset
    let locksLastMinute: Bool

    init(
        id: String,
        title: String,
        preset: HolidayInspirationPreset,
        locksLastMinute: Bool = false
    ) {
        self.id = id
        self.title = title
        self.preset = preset
        self.locksLastMinute = locksLastMinute
    }

    var baseFilterState: HolidayFilterState {
        var state = HolidayFilterState()
        state.countries = preset.countries
        state.dateWindow = preset.dateWindow
        state.tripTypes = preset.tripTypes
        state.boards = preset.boards
        return state
    }

    var locksExotic: Bool {
        if preset.tripTypes.contains(.exotic) { return true }
        guard !preset.countries.isEmpty else { return false }
        return preset.countries.allSatisfy { HolidayCatalog.exoticCountries.contains($0) }
    }

    var lockedQuickChips: Set<HolidayQuickChip> {
        var locked: Set<HolidayQuickChip> = []
        if preset.boards.contains(.allInclusive) { locked.insert(.allInclusive) }
        if preset.boards.contains(.halfBoard) { locked.insert(.halfBoard) }
        if preset.boards.contains(.program) { locked.insert(.programBoard) }
        if preset.boards.contains(.bedAndBreakfast) { locked.insert(.bedAndBreakfast) }
        if locksLastMinute || preset.tripTypes.contains(.lastMinute) { locked.insert(.lastMinute) }
        if locksExotic { locked.insert(.exotic) }
        return locked
    }

    var excludedTripTypes: Set<HolidayTripTypeFilter> {
        var excluded = preset.tripTypes
        if locksLastMinute { excluded.insert(.lastMinute) }
        if locksExotic { excluded.insert(.exotic) }
        return excluded
    }

    var excludedBoards: Set<HolidayBoardFilter> {
        preset.boards
    }
}

struct HolidayInspirationTile: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let title: String
    let subtitle: String
    let offerCount: Int
    let minPricePLN: Int
    let coverCandidates: [URL]
    let preset: HolidayInspirationPreset
    let locksLastMinute: Bool

    init(
        id: String,
        title: String,
        subtitle: String,
        offerCount: Int,
        minPricePLN: Int,
        coverCandidates: [URL],
        preset: HolidayInspirationPreset,
        locksLastMinute: Bool = false
    ) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.offerCount = offerCount
        self.minPricePLN = minPricePLN
        self.coverCandidates = coverCandidates
        self.preset = preset
        self.locksLastMinute = locksLastMinute
    }

    var inspiration: HolidayInspiration {
        HolidayInspiration(
            id: id,
            title: title,
            preset: preset,
            locksLastMinute: locksLastMinute
        )
    }

    var flagCountry: String? {
        guard preset.countries.count == 1 else { return nil }
        return preset.countries.first
    }
}

struct HolidayInspirationSection: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let trailingLabel: String?
    let tiles: [HolidayInspirationTile]
}

enum HolidayInspirationBuilder: Sendable {
    static let winter2026StartIso = "2026-11-01"
    static let winter2026EndIso = "2027-03-31"
    static let summer2027StartIso = "2027-05-01"
    static let summer2027EndIso = "2027-09-30"
    static let urgentWindowDays = 21

    private static let summerPreferredCountries: [String] = [
        "Turcja",
        "Grecja",
        "Egipt",
        "Hiszpania",
        "Cypr",
        "Malta",
    ]
    private static let maxCountryInspirationTiles = 8

    static func isWinter2026_2027(_ offer: HolidayOffer) -> Bool {
        offer.departureDate >= winter2026StartIso && offer.departureDate <= winter2026EndIso
    }

    static func isSummer2027(_ offer: HolidayOffer) -> Bool {
        offer.departureDate >= summer2027StartIso && offer.departureDate <= summer2027EndIso
    }

    static func isUrgentWindow(_ offer: HolidayOffer, todayIso: String) -> Bool {
        guard let days = HolidayFormatters.daysBetween(fromIso: todayIso, toIso: offer.departureDate) else {
            return false
        }
        return (0...urgentWindowDays).contains(days)
    }

    static func allSections(
        from offers: [HolidayOffer],
        todayIso: String,
        region: Region = .fallback
    ) -> [HolidayInspirationSection] {
        [
            travelStylesSection(from: offers, region: region),
            summer2027Section(from: offers, region: region),
            urgentLastMinuteSection(from: offers, todayIso: todayIso, region: region),
        ].compactMap { $0 }
    }

    static func travelStylesSection(
        from offers: [HolidayOffer],
        region: Region = .fallback
    ) -> HolidayInspirationSection? {
        let winterWindow = HolidayDateWindow(fromIso: winter2026StartIso, toIso: winter2026EndIso)
        let summerWindow = HolidayDateWindow(fromIso: summer2027StartIso, toIso: summer2027EndIso)

        let tiles: [HolidayInspirationTile] = [
            makeStyleTile(
                id: "style-all-inclusive",
                title: "All Inclusive",
                matching: offers.filter { $0.boardGroup == .allInclusive },
                preset: HolidayInspirationPreset(countries: [], dateWindow: nil, tripTypes: [], boards: [.allInclusive])
            ),
            makeStyleTile(
                id: "style-last-minute",
                title: "Wakacje Last Minute",
                matching: offers.filter { $0.tagFlags.contains(.lastMinute) || $0.signalFlags.contains(.lastMinute) },
                preset: HolidayInspirationPreset(countries: [], dateWindow: nil, tripTypes: [.lastMinute], boards: []),
                locksLastMinute: true
            ),
            makeStyleTile(
                id: "style-exotic",
                title: "Egzotyka",
                matching: offers.filter { $0.tagFlags.contains(.exotic) || HolidayCatalog.exoticCountries.contains($0.country) },
                preset: HolidayInspirationPreset(countries: [], dateWindow: nil, tripTypes: [.exotic], boards: [])
            ),
            makeStyleTile(
                id: "style-round-trip",
                title: "Wycieczki objazdowe",
                matching: offers.filter(\.isRoundTrip),
                preset: HolidayInspirationPreset(countries: [], dateWindow: nil, tripTypes: [.roundTrip], boards: [])
            ),
            makeStyleTile(
                id: "style-winter-2026-2027",
                title: "Zima 2026/2027",
                matching: offers.filter(isWinter2026_2027),
                preset: HolidayInspirationPreset(countries: [], dateWindow: winterWindow, tripTypes: [], boards: [])
            ),
            makeStyleTile(
                id: "style-summer-2027",
                title: "Lato 2027",
                matching: offers.filter(isSummer2027),
                preset: HolidayInspirationPreset(countries: [], dateWindow: summerWindow, tripTypes: [], boards: [])
            ),
        ].compactMap { $0 }

        guard !tiles.isEmpty else { return nil }
        return HolidayInspirationSection(
            id: "travel-as-you-like",
            title: "Podróżuj tak, jak lubisz",
            trailingLabel: nil,
            tiles: tiles
        )
    }

    static func summer2027Section(
        from offers: [HolidayOffer],
        region: Region = .fallback
    ) -> HolidayInspirationSection? {
        let summerOffers = offers.filter(isSummer2027)
        guard !summerOffers.isEmpty else { return nil }
        let grouped = Dictionary(grouping: summerOffers, by: \.country)
        let orderedCountries = orderedSummerCountries(from: grouped)
        let summerWindow = HolidayDateWindow(fromIso: summer2027StartIso, toIso: summer2027EndIso)
        let tiles = orderedCountries.compactMap { country in
            makeCountryWindowTile(
                id: "summer-2027-\(countrySlug(country))",
                title: "\(country) 2027",
                country: country,
                offers: grouped[country] ?? [],
                window: summerWindow,
                region: region
            )
        }
        guard !tiles.isEmpty else { return nil }
        return HolidayInspirationSection(
            id: "summer-2027-inspirations",
            title: "Inspiracje na Lato 2027",
            trailingLabel: HolidayFormatters.destinationsCountText(tiles.count),
            tiles: tiles
        )
    }

    static func urgentLastMinuteSection(
        from offers: [HolidayOffer],
        todayIso: String,
        region: Region = .fallback
    ) -> HolidayInspirationSection? {
        let urgentOffers = offers.filter { isUrgentWindow($0, todayIso: todayIso) }
        guard !urgentOffers.isEmpty,
              let endIso = HolidayFormatters.isoByAddingDays(urgentWindowDays, to: todayIso)
        else {
            return nil
        }
        let urgentWindow = HolidayDateWindow(fromIso: todayIso, toIso: endIso)
        let grouped = Dictionary(grouping: urgentOffers, by: \.country)
        let rankedCountries = grouped
            .sorted { lhs, rhs in
                if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
                return lhs.key < rhs.key
            }
            .prefix(maxCountryInspirationTiles)
            .map(\.key)

        let tiles = rankedCountries.compactMap { country in
            makeCountryWindowTile(
                id: "urgent-\(countrySlug(country))",
                title: "\(country) Last Minute",
                country: country,
                offers: grouped[country] ?? [],
                window: urgentWindow,
                region: region,
                locksLastMinute: true
            )
        }
        guard !tiles.isEmpty else { return nil }
        return HolidayInspirationSection(
            id: "urgent-last-minute",
            title: "Wakacje na już",
            trailingLabel: "Wylot do 21 dni",
            tiles: tiles
        )
    }

    private static func makeStyleTile(
        id: String,
        title: String,
        matching offers: [HolidayOffer],
        preset: HolidayInspirationPreset,
        locksLastMinute: Bool = false
    ) -> HolidayInspirationTile? {
        guard !offers.isEmpty,
              let minPrice = offers.map(\.pricePerPerson).min()
        else {
            return nil
        }
        let candidates = HolidayCoverRanker.rankCoverCandidates(from: offers)
        guard !candidates.isEmpty else { return nil }
        return HolidayInspirationTile(
            id: id,
            title: title,
            subtitle: HolidayFormatters.offersCountText(offers.count),
            offerCount: offers.count,
            minPricePLN: minPrice,
            coverCandidates: candidates,
            preset: preset,
            locksLastMinute: locksLastMinute
        )
    }

    private static func makeCountryWindowTile(
        id: String,
        title: String,
        country: String,
        offers: [HolidayOffer],
        window: HolidayDateWindow,
        region: Region,
        locksLastMinute: Bool = false
    ) -> HolidayInspirationTile? {
        guard !offers.isEmpty,
              let minPrice = offers.map(\.pricePerPerson).min()
        else {
            return nil
        }
        let candidates = HolidayCoverRanker.rankCoverCandidates(from: offers)
        guard !candidates.isEmpty else { return nil }
        let preset = HolidayInspirationPreset(
            countries: [country],
            dateWindow: window,
            tripTypes: [],
            boards: []
        )
        return HolidayInspirationTile(
            id: id,
            title: title,
            subtitle: "od \(region.localPrice(minPrice))",
            offerCount: offers.count,
            minPricePLN: minPrice,
            coverCandidates: candidates,
            preset: preset,
            locksLastMinute: locksLastMinute
        )
    }

    private static func orderedSummerCountries(from grouped: [String: [HolidayOffer]]) -> [String] {
        var result = summerPreferredCountries.filter { (grouped[$0]?.isEmpty == false) }
        let picked = Set(result)
        let extras = grouped
            .filter { !picked.contains($0.key) && !$0.value.isEmpty }
            .sorted { lhs, rhs in
                if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
                return lhs.key < rhs.key
            }
            .map(\.key)
        result.append(contentsOf: extras)
        return Array(result.prefix(maxCountryInspirationTiles))
    }

    private static func countrySlug(_ country: String) -> String {
        PolishFuzzyMatcher.normalize(country).replacingOccurrences(of: " ", with: "-")
    }
}
