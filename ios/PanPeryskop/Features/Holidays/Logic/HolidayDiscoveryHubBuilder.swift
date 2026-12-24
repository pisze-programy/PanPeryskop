import Foundation

struct HolidaySearchQuickPreset: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let title: String
    let query: String
    let systemImage: String
}

struct HolidaySearchDiscoveryHubData: Equatable, Sendable {
    let quickPresets: [HolidaySearchQuickPreset]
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
        quickPresets: [],
        popularCountries: [],
        recommendedShelf: nil,
        valueShelf: nil,
        countryShelves: []
    )
}

enum HolidayDiscoveryHubBuilder: Sendable {
    private static let maximumCountryTiles = 10
    private static let maximumCountryShelves = 3

    private static let allInclusivePreset = HolidaySearchQuickPreset(
        id: "all_inclusive",
        title: "All Inclusive",
        query: "All Inclusive",
        systemImage: "fork.knife"
    )
    private static let lastMinutePreset = HolidaySearchQuickPreset(
        id: "last_minute",
        title: "Last Minute",
        query: "Last Minute",
        systemImage: "bolt.fill"
    )
    private static let dealsPreset = HolidaySearchQuickPreset(
        id: "deals",
        title: "Okazje -%",
        query: "Okazje",
        systemImage: "tag.fill"
    )
    private static let exoticPreset = HolidaySearchQuickPreset(
        id: "exotic",
        title: "Egzotyka",
        query: "Egzotyka",
        systemImage: "sun.horizon.fill"
    )
    private static let cityBreakPreset = HolidaySearchQuickPreset(
        id: "city_break",
        title: "City Break",
        query: "City Break",
        systemImage: "building.2.fill"
    )
    private static let fiveStarsPreset = HolidaySearchQuickPreset(
        id: "five_stars",
        title: "5★",
        query: "5 gwiazdek",
        systemImage: "star.fill"
    )

    private struct ShelfContext {
        let originLabel: String
        let showsOriginTag: Bool
        let originCityByCode: [String: String]
        let todayIso: String
        let referenceYear: Int
        let region: Region
    }

    private struct QuickPresetMatches {
        var hasAllInclusive = false
        var hasLastMinute = false
        var dealsCount = 0
        var hasExotic = false
        var hasCityBreak = false
        var hasFiveStars = false
        var nonExoticCountries: Set<String> = []

        var hasEnoughDeals: Bool {
            dealsCount >= HolidayFiltering.minimumDealsForChip
        }

        var allFound: Bool {
            hasAllInclusive
                && hasLastMinute
                && hasEnoughDeals
                && hasExotic
                && hasCityBreak
                && hasFiveStars
        }

        mutating func record(_ offer: HolidayOffer, todayIso: String) {
            recordAllInclusive(offer)
            recordLastMinute(offer, todayIso: todayIso)
            recordDeal(offer)
            recordExotic(offer)
            recordCityBreak(offer)
            recordFiveStars(offer)
        }

        private mutating func recordAllInclusive(_ offer: HolidayOffer) {
            guard !hasAllInclusive else { return }
            hasAllInclusive = HolidayBoardFilter.allInclusive.matches(offer)
                || offer.tagFlags.contains(.ultraOr24hAllInclusive)
        }

        private mutating func recordLastMinute(_ offer: HolidayOffer, todayIso: String) {
            guard !hasLastMinute else { return }
            hasLastMinute = HolidayFiltering.matchesTripType(offer, type: .lastMinute, todayIso: todayIso)
        }

        private mutating func recordDeal(_ offer: HolidayOffer) {
            guard !hasEnoughDeals else { return }
            guard HolidayFiltering.matchesTripType(offer, type: .deals) else { return }
            dealsCount += 1
        }

        private mutating func recordExotic(_ offer: HolidayOffer) {
            guard !hasExotic else { return }
            if offer.tagFlags.contains(.exotic) {
                hasExotic = true
                return
            }
            guard !nonExoticCountries.contains(offer.country) else { return }
            if HolidayCatalog.isExoticCountry(offer.country) {
                hasExotic = true
            } else {
                nonExoticCountries.insert(offer.country)
            }
        }

        private mutating func recordCityBreak(_ offer: HolidayOffer) {
            guard !hasCityBreak else { return }
            hasCityBreak = HolidayFiltering.matchesTripType(offer, type: .cityBreak)
        }

        private mutating func recordFiveStars(_ offer: HolidayOffer) {
            guard !hasFiveStars else { return }
            hasFiveStars = offer.stars >= 5
        }
    }

    static func build(
        offers: [HolidayOffer],
        originLabel: String,
        showsOriginTag: Bool,
        originCityByCode: [String: String] = [:],
        todayIso: String,
        region: Region = .fallback,
        countryFacets: [HolidayCountryFacet]? = nil
    ) -> HolidaySearchDiscoveryHubData {
        let activeOffers = HolidayFiltering.activeOffers(offers, todayIso: todayIso)
        guard !activeOffers.isEmpty else { return .empty }
        let context = ShelfContext(
            originLabel: originLabel,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: HolidayFormatters.referenceYear(from: todayIso),
            region: region
        )
        var usedIDs: Set<String> = []
        let quickPresets = buildQuickPresets(from: activeOffers, todayIso: todayIso)
        let popularCountries = resolvePopularCountries(from: activeOffers, precomputed: countryFacets)
        let recommendedShelf = buildRecommendedShelf(from: activeOffers, context: context, usedIDs: &usedIDs)
        let valueShelf = buildValueShelf(from: activeOffers, context: context, usedIDs: &usedIDs)
        let countryShelves = buildCountryShelves(from: activeOffers, context: context, usedIDs: &usedIDs)

        return HolidaySearchDiscoveryHubData(
            quickPresets: quickPresets,
            popularCountries: popularCountries,
            recommendedShelf: recommendedShelf,
            valueShelf: valueShelf,
            countryShelves: countryShelves
        )
    }

    private static func buildQuickPresets(
        from offers: [HolidayOffer],
        todayIso: String
    ) -> [HolidaySearchQuickPreset] {
        var matches = QuickPresetMatches()
        var index = 0
        while index < offers.count && !matches.allFound {
            matches.record(offers[index], todayIso: todayIso)
            index += 1
        }
        return assembleQuickPresets(from: matches)
    }

    private static func assembleQuickPresets(
        from matches: QuickPresetMatches
    ) -> [HolidaySearchQuickPreset] {
        var presets: [HolidaySearchQuickPreset] = []
        presets.reserveCapacity(6)
        appendPresetIfMatched(matches.hasAllInclusive, allInclusivePreset, into: &presets)
        appendPresetIfMatched(matches.hasLastMinute, lastMinutePreset, into: &presets)
        appendPresetIfMatched(matches.hasEnoughDeals, dealsPreset, into: &presets)
        appendPresetIfMatched(matches.hasExotic, exoticPreset, into: &presets)
        appendPresetIfMatched(matches.hasCityBreak, cityBreakPreset, into: &presets)
        appendPresetIfMatched(matches.hasFiveStars, fiveStarsPreset, into: &presets)
        return presets
    }

    private static func appendPresetIfMatched(
        _ matched: Bool,
        _ preset: HolidaySearchQuickPreset,
        into presets: inout [HolidaySearchQuickPreset]
    ) {
        guard matched else { return }
        presets.append(preset)
    }

    private static func buildRecommendedShelf(
        from offers: [HolidayOffer],
        context: ShelfContext,
        usedIDs: inout Set<String>
    ) -> HolidayOfferShelf? {
        let recommendedOffers = HolidayDiscoveryPlanner.selectBalancedRecommended(
            from: offers,
            todayIso: context.todayIso,
            limit: HolidayDiscoveryPlanner.maximumShelfCards,
            excluding: usedIDs
        )
        return buildShelfIfEligible(
            id: "hub-recommended",
            title: recommendedTitle(for: context.originLabel),
            offers: recommendedOffers,
            context: context,
            usedIDs: &usedIDs
        )
    }

    private static func buildValueShelf(
        from offers: [HolidayOffer],
        context: ShelfContext,
        usedIDs: inout Set<String>
    ) -> HolidayOfferShelf? {
        let valueOffers = HolidayDiscoveryPlanner.selectValueForMoney(
            from: offers,
            limit: HolidayDiscoveryPlanner.maximumShelfCards,
            excluding: usedIDs
        )
        return buildShelfIfEligible(
            id: "hub-value",
            title: "Świetna cena do jakości",
            offers: valueOffers,
            context: context,
            usedIDs: &usedIDs
        )
    }

    private static func buildCountryShelves(
        from offers: [HolidayOffer],
        context: ShelfContext,
        usedIDs: inout Set<String>
    ) -> [HolidayOfferShelf] {
        HolidayDiscoveryPlanner.buildDynamicCountryShelves(
            from: offers,
            limit: maximumCountryShelves,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region,
            usedIDs: &usedIDs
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
        var index = 0
        while index < sortedEntries.count && facets.count < limit {
            let entry = sortedEntries[index]
            appendTopCountryFacet(
                country: entry.key,
                items: entry.value,
                popularAssigned: &popularAssigned,
                into: &facets
            )
            index += 1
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
        context: ShelfContext,
        usedIDs: inout Set<String>
    ) -> HolidayOfferShelf? {
        guard offers.count >= HolidayDiscoveryPlanner.minimumShelfCards else { return nil }
        usedIDs.formUnion(offers.map(\.id))
        return HolidayDiscoveryPlanner.makeShelf(
            id: id,
            title: title,
            offers: offers,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region
        )
    }
}
