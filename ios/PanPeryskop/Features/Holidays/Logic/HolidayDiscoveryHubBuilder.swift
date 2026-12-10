import Foundation

struct HolidaySearchDiscoveryHubData: Equatable, Sendable {
    let travelStylesSection: HolidayInspirationSection?
    let summer2027Section: HolidayInspirationSection?
    let urgentLastMinuteSection: HolidayInspirationSection?
    let themes: [DiscoveryHubCategory]
    let recommendedShelf: HolidayOfferShelf?
    let popularCountries: [HolidayCountryFacet]
    let valueShelf: HolidayOfferShelf?
    let countryShelves: [HolidayOfferShelf]

    var isEmpty: Bool {
        travelStylesSection == nil
            && summer2027Section == nil
            && urgentLastMinuteSection == nil
            && themes.isEmpty
            && recommendedShelf == nil
            && popularCountries.isEmpty
            && valueShelf == nil
            && countryShelves.isEmpty
    }

    static let empty = HolidaySearchDiscoveryHubData(
        travelStylesSection: nil,
        summer2027Section: nil,
        urgentLastMinuteSection: nil,
        themes: [],
        recommendedShelf: nil,
        popularCountries: [],
        valueShelf: nil,
        countryShelves: []
    )
}

enum HolidayDiscoveryHubBuilder: Sendable {
    private static let maximumCountryTiles = 10
    private static let maximumCountryShelves = 3

    static func build(
        offers: [HolidayOffer],
        originLabel: String,
        showsOriginTag: Bool,
        originCityByCode: [String: String] = [:],
        todayIso: String,
        region: Region = .fallback
    ) -> HolidaySearchDiscoveryHubData {
        guard !offers.isEmpty else { return .empty }
        let referenceYear = HolidayFormatters.referenceYear(from: todayIso)
        let travelStylesSection = HolidayInspirationBuilder.travelStylesSection(from: offers, region: region)
        let summer2027Section = HolidayInspirationBuilder.summer2027Section(from: offers, region: region)
        let urgentLastMinuteSection = HolidayInspirationBuilder.urgentLastMinuteSection(
            from: offers,
            todayIso: todayIso,
            region: region
        )
        let themes = buildThemes(from: offers)
        var usedIDs: Set<String> = []

        let recommendedOffers = HolidayDiscoveryPlanner.selectBalancedRecommended(
            from: offers,
            todayIso: todayIso,
            limit: HolidayDiscoveryPlanner.maximumShelfCards,
            excluding: usedIDs
        )
        let recommendedShelf = buildShelfIfEligible(
            id: "hub-recommended",
            title: recommendedTitle(for: originLabel),
            offers: recommendedOffers,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region,
            usedIDs: &usedIDs
        )

        let popularCountries = Array(
            HolidayDiscoveryPlanner.buildCountryFacets(from: offers).prefix(maximumCountryTiles)
        )

        let valueOffers = HolidayDiscoveryPlanner.selectValueForMoney(
            from: offers,
            limit: HolidayDiscoveryPlanner.maximumShelfCards,
            excluding: usedIDs
        )
        let valueShelf = buildShelfIfEligible(
            id: "hub-value",
            title: "Świetna cena do jakości",
            offers: valueOffers,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region,
            usedIDs: &usedIDs
        )

        let countryShelves = HolidayDiscoveryPlanner.buildDynamicCountryShelves(
            from: offers,
            limit: maximumCountryShelves,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region,
            usedIDs: &usedIDs
        )

        return HolidaySearchDiscoveryHubData(
            travelStylesSection: travelStylesSection,
            summer2027Section: summer2027Section,
            urgentLastMinuteSection: urgentLastMinuteSection,
            themes: themes,
            recommendedShelf: recommendedShelf,
            popularCountries: popularCountries,
            valueShelf: valueShelf,
            countryShelves: countryShelves
        )
    }

    private static func recommendedTitle(for originLabel: String) -> String {
        let trimmed = originLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != "Wszystkie" else { return "Polecane" }
        return "Polecane · \(trimmed)"
    }

    private static func buildShelfIfEligible(
        id: String,
        title: String,
        offers: [HolidayOffer],
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        todayIso: String,
        referenceYear: Int,
        region: Region,
        usedIDs: inout Set<String>
    ) -> HolidayOfferShelf? {
        guard offers.count >= HolidayDiscoveryPlanner.minimumShelfCards else { return nil }
        usedIDs.formUnion(offers.map(\.id))
        return HolidayDiscoveryPlanner.makeShelf(
            id: id,
            title: title,
            offers: offers,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region
        )
    }

    private struct ThemeCounts {
        var allInclusive = 0
        var allInclusive24h = 0
        var lastMinute = 0
        var exotic = 0
        var cityBreak = 0
        var summer2027 = 0
        var fiveStars = 0
        var deals = 0
    }

    private static func buildThemes(from offers: [HolidayOffer]) -> [DiscoveryHubCategory] {
        var counts = ThemeCounts()
        for offer in offers {
            accumulateThemes(for: offer, into: &counts)
        }
        let specs: [(id: String, label: String, symbol: String, count: Int, query: String, minCount: Int)] = [
            ("all-inclusive", "All Inclusive", "fork.knife", counts.allInclusive, "All Inclusive", 1),
            ("all-inclusive-24h", "All Inclusive 24h", "clock.badge.checkmark", counts.allInclusive24h, "All Inclusive 24h", 1),
            ("last-minute", "Last Minute", "clock.fill", counts.lastMinute, "Last Minute", 1),
            ("exotic", "Egzotyka", "sun.max.fill", counts.exotic, "Egzotyka", 1),
            ("city-break", "City Break", "building.2.fill", counts.cityBreak, "City Break", 1),
            ("summer-2027", "Lato 2027", "calendar", counts.summer2027, "Lato 2027", 1),
            ("five-stars", "5★", "star.fill", counts.fiveStars, "5 gwiazdek", 1),
            ("deals", "Okazje -%", "tag.fill", counts.deals, "Okazje", HolidayFiltering.minimumDealsForChip),
        ]

        return specs.compactMap { spec in
            guard spec.count >= spec.minCount else { return nil }
            return DiscoveryHubCategory(
                id: spec.id,
                label: spec.label,
                symbolName: spec.symbol,
                count: spec.count,
                query: spec.query
            )
        }
    }

    private static func accumulateThemes(for offer: HolidayOffer, into counts: inout ThemeCounts) {
        if offer.boardGroup == .allInclusive { counts.allInclusive += 1 }
        if offer.isAllInclusive24h { counts.allInclusive24h += 1 }
        if offer.tagFlags.contains(.lastMinute) || offer.signalFlags.contains(.lastMinute) {
            counts.lastMinute += 1
        }
        if offer.tagFlags.contains(.exotic) || HolidayCatalog.exoticCountries.contains(offer.country) {
            counts.exotic += 1
        }
        if offer.tagFlags.contains(.cityBreak) { counts.cityBreak += 1 }
        if offer.tagFlags.contains(.firstMinute) && offer.departureDate >= HolidayDiscoveryPlanner.summer2027StartIso {
            counts.summer2027 += 1
        }
        if offer.stars >= 5 { counts.fiveStars += 1 }
        if offer.hasVerifiedDiscount { counts.deals += 1 }
    }
}
