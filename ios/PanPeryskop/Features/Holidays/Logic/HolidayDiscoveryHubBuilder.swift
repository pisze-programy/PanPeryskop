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
        region: Region = .fallback,
        countryFacets: [HolidayCountryFacet]? = nil
    ) -> HolidaySearchDiscoveryHubData {
        guard !offers.isEmpty else { return .empty }
        let referenceYear = HolidayFormatters.referenceYear(from: todayIso)
        var usedIDs: Set<String> = []

        let popularCountries = resolvePopularCountries(from: offers, precomputed: countryFacets)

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

    private static func resolvePopularCountries(
        from offers: [HolidayOffer],
        precomputed: [HolidayCountryFacet]?
    ) -> [HolidayCountryFacet] {
        if let precomputed, !precomputed.isEmpty {
            return Array(precomputed.prefix(maximumCountryTiles))
        }
        return buildTopCountryFacets(from: offers, limit: maximumCountryTiles)
    }

    private static func buildTopCountryFacets(
        from offers: [HolidayOffer],
        limit: Int
    ) -> [HolidayCountryFacet] {
        var grouped: [String: [HolidayOffer]] = [:]
        for offer in offers {
            grouped[offer.country, default: []].append(offer)
        }
        let sortedEntries = grouped.sorted { lhs, rhs in
            if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
            return lhs.key < rhs.key
        }

        var facets: [HolidayCountryFacet] = []
        facets.reserveCapacity(min(limit, sortedEntries.count))
        var popularAssigned = 0
        for (country, items) in sortedEntries {
            if facets.count == limit { break }
            appendTopCountryFacet(
                country: country,
                items: items,
                popularAssigned: &popularAssigned,
                into: &facets
            )
        }
        return facets
    }

    private static func appendTopCountryFacet(
        country: String,
        items: [HolidayOffer],
        popularAssigned: inout Int,
        into facets: inout [HolidayCountryFacet]
    ) {
        let isExotic = HolidayCatalog.isExoticCountry(country)
        let isTopPopular = !isExotic && popularAssigned < HolidayCatalog.popularCountryLimit
        if isTopPopular {
            popularAssigned += 1
        }
        guard let facet = makeCountryFacet(country: country, offers: items, isTopPopular: isTopPopular) else {
            return
        }
        facets.append(facet)
    }

    private static func makeCountryFacet(
        country: String,
        offers: [HolidayOffer],
        isTopPopular: Bool
    ) -> HolidayCountryFacet? {
        let candidates = HolidayCoverRanker.rankCoverCandidates(from: offers)
        guard let cover = candidates.first,
              let cheapest = offers.min(by: { $0.pricePerPerson < $1.pricePerPerson })
        else {
            return nil
        }
        return HolidayCountryFacet(
            country: country,
            offerCount: offers.count,
            minPricePLN: cheapest.pricePerPerson,
            coverImageURL: cover,
            coverCandidates: candidates,
            group: HolidayCatalog.destinationGroup(for: country, isTopPopular: isTopPopular)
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
