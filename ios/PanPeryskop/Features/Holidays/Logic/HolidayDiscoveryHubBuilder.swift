import Foundation

struct HolidaySearchDiscoveryHubData: Equatable, Sendable {
    let popularCountries: [HolidayCountryFacet]
    let recommendedShelf: HolidayOfferShelf?
    let valueShelf: HolidayOfferShelf?
    let countryShelves: [HolidayOfferShelf]

    var isEmpty: Bool {
        popularCountries.count < HolidayDiscoveryPlanner.minimumShelfCards
            && recommendedShelf == nil
            && valueShelf == nil
            && countryShelves.isEmpty
    }

    static let empty = HolidaySearchDiscoveryHubData(
        popularCountries: [],
        recommendedShelf: nil,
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
        var usedIDs: Set<String> = []

        let popularCountries = Array(
            HolidayDiscoveryPlanner.buildCountryFacets(from: offers).prefix(maximumCountryTiles)
        )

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
            popularCountries: popularCountries,
            recommendedShelf: recommendedShelf,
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
}
