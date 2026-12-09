import Foundation

struct HolidayOfferShelf: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let offers: [HolidayOffer]
    let showsOriginTag: Bool
}

struct HolidayCountryFacet: Identifiable, Equatable, Hashable, Sendable {
    let country: String
    let offerCount: Int
    let minPricePLN: Int
    let coverImageURL: URL
    let group: HolidayDestinationGroup

    var id: String { country }
}

struct HolidayHeroBanner: Identifiable, Equatable, Sendable {
    let id: String
    let badgeText: String
    let title: String
    let subtitle: String
    let offer: HolidayOffer
    let heroImageURL: URL
}

enum HolidayDiscoveryModule: Identifiable, Equatable, Sendable {
    case offerShelf(HolidayOfferShelf)
    case countryTiles(id: String, title: String, countries: [HolidayCountryFacet])
    case heroBanner(HolidayHeroBanner)

    var id: String {
        switch self {
        case .offerShelf(let shelf): return "shelf:\(shelf.id)"
        case .countryTiles(let id, _, _): return "countries:\(id)"
        case .heroBanner(let banner): return "banner:\(banner.id)"
        }
    }

    var isHeroBanner: Bool {
        if case .heroBanner = self { return true }
        return false
    }
}

enum HolidayFeedEntry: Identifiable, Equatable, Sendable {
    case offer(HolidayOffer, isHighlighted: Bool)
    case module(HolidayDiscoveryModule)

    var id: String {
        switch self {
        case .offer(let offer, _): return "offer:\(offer.id)"
        case .module(let module): return "module:\(module.id)"
        }
    }
}

struct HolidayFeedPlan: Equatable, Sendable {
    let filteredOffers: [HolidayOffer]
    let topModules: [HolidayDiscoveryModule]
    let verticalEntries: [HolidayFeedEntry]
    let emptyFallbackShelves: [HolidayOfferShelf]
    let countryFacets: [HolidayCountryFacet]
    let dealsOfferCount: Int
    let totalMatchingCount: Int

    static let empty = HolidayFeedPlan(
        filteredOffers: [],
        topModules: [],
        verticalEntries: [],
        emptyFallbackShelves: [],
        countryFacets: [],
        dealsOfferCount: 0,
        totalMatchingCount: 0
    )
}

enum HolidayDiscoveryPlanner: Sendable {
    static let minimumShelfCards = 3
    static let minimumDropsShelfCards = 4
    static let maximumShelfCards = 10
    static let maxPerHotel = 1
    static let maxPerCountryRecommended = 2
    static let maxPerCountryOther = 3
    static let firstInlineModuleAfterRow = 10
    static let inlineModuleInterval = 12
    static let minimumTrailingRows = 4

    static func buildPlan(
        originOffers: [HolidayOffer],
        allCountryFallbackOffers: [HolidayOffer],
        originCode: String,
        originCityLabel: String,
        filter: HolidayFilterState,
        todayIso: String
    ) -> HolidayFeedPlan {
        let filtered = HolidayFiltering.filterAndSort(originOffers, state: filter, todayIso: todayIso)
        let dealsCount = HolidayFiltering.dealsCount(in: originOffers)
        let countryFacets = buildCountryFacets(from: originOffers)
        let referenceYear = HolidayFormatters.referenceYear(from: todayIso)

        guard !filtered.isEmpty else {
            let fallbacks = buildEmptyFallbackShelves(
                originOffers: originOffers,
                allFallbackOffers: allCountryFallbackOffers,
                originCode: originCode,
                originCityLabel: originCityLabel,
                filter: filter,
                todayIso: todayIso
            )
            return HolidayFeedPlan(
                filteredOffers: [],
                topModules: [],
                verticalEntries: [],
                emptyFallbackShelves: fallbacks,
                countryFacets: countryFacets,
                dealsOfferCount: dealsCount,
                totalMatchingCount: 0
            )
        }

        guard !filter.hasActiveSearch else {
            let searchEntries = filtered.map { HolidayFeedEntry.offer($0, isHighlighted: false) }
            return HolidayFeedPlan(
                filteredOffers: filtered,
                topModules: [],
                verticalEntries: searchEntries,
                emptyFallbackShelves: [],
                countryFacets: countryFacets,
                dealsOfferCount: dealsCount,
                totalMatchingCount: filtered.count
            )
        }

        let showsOriginTag = originCode == HolidayCatalog.allOriginCode
        var usedShelfIDs: Set<String> = []
        let topModules = buildTopModules(
            filtered: filtered,
            countryFacets: countryFacets,
            filter: filter,
            showsOriginTag: showsOriginTag,
            usedIDs: &usedShelfIDs
        )
        let inlineModules = buildInlineModules(
            filtered: filtered,
            filter: filter,
            showsOriginTag: showsOriginTag,
            todayIso: todayIso,
            referenceYear: referenceYear,
            usedIDs: &usedShelfIDs
        )
        let highlightedID = pickHighlightedOfferID(from: filtered, excluding: usedShelfIDs)
        let verticalEntries = interleave(
            offers: filtered,
            highlightedID: highlightedID,
            inlineModules: inlineModules
        )

        return HolidayFeedPlan(
            filteredOffers: filtered,
            topModules: topModules,
            verticalEntries: verticalEntries,
            emptyFallbackShelves: [],
            countryFacets: countryFacets,
            dealsOfferCount: dealsCount,
            totalMatchingCount: filtered.count
        )
    }

    static func selectDiverse(
        from offers: [HolidayOffer],
        limit: Int,
        maxPerCountry: Int,
        excluding usedIDs: Set<String>
    ) -> [HolidayOffer] {
        var result: [HolidayOffer] = []
        var seenHotels: Set<String> = []
        var countryCounts: [String: Int] = [:]
        for offer in offers where result.count < limit {
            appendIfDiverse(
                offer,
                maxPerCountry: maxPerCountry,
                excluding: usedIDs,
                seenHotels: &seenHotels,
                countryCounts: &countryCounts,
                into: &result
            )
        }
        return result
    }

    static func buildCountryFacets(from offers: [HolidayOffer]) -> [HolidayCountryFacet] {
        var grouped: [String: [HolidayOffer]] = [:]
        for offer in offers {
            grouped[offer.country, default: []].append(offer)
        }
        return grouped.compactMap { country, items in
            makeCountryFacet(country: country, offers: items)
        }
        .sorted(by: compareCountryFacets)
    }

    private static func makeCountryFacet(country: String, offers: [HolidayOffer]) -> HolidayCountryFacet? {
        guard let best = offers.max(by: { $0.score < $1.score }),
              let cheapest = offers.min(by: { $0.pricePerPerson < $1.pricePerPerson })
        else {
            return nil
        }
        return HolidayCountryFacet(
            country: country,
            offerCount: offers.count,
            minPricePLN: cheapest.pricePerPerson,
            coverImageURL: best.imageURL,
            group: HolidayCatalog.destinationGroup(for: country)
        )
    }

    private static func compareCountryFacets(_ lhs: HolidayCountryFacet, _ rhs: HolidayCountryFacet) -> Bool {
        if lhs.offerCount != rhs.offerCount { return lhs.offerCount > rhs.offerCount }
        return lhs.country < rhs.country
    }

    private static func appendIfDiverse(
        _ offer: HolidayOffer,
        maxPerCountry: Int,
        excluding usedIDs: Set<String>,
        seenHotels: inout Set<String>,
        countryCounts: inout [String: Int],
        into result: inout [HolidayOffer]
    ) {
        guard !usedIDs.contains(offer.id) else { return }
        let hotelKey = normalizedHotelKey(offer)
        guard !seenHotels.contains(hotelKey) else { return }
        let currentCountryCount = countryCounts[offer.country, default: 0]
        guard currentCountryCount < maxPerCountry else { return }
        seenHotels.insert(hotelKey)
        countryCounts[offer.country] = currentCountryCount + 1
        result.append(offer)
    }

    private static func normalizedHotelKey(_ offer: HolidayOffer) -> String {
        let folded = PolishFuzzyMatcher.normalize(offer.hotelName)
        return "\(offer.country)|\(folded)"
    }

    private static func buildTopModules(
        filtered: [HolidayOffer],
        countryFacets: [HolidayCountryFacet],
        filter: HolidayFilterState,
        showsOriginTag: Bool,
        usedIDs: inout Set<String>
    ) -> [HolidayDiscoveryModule] {
        guard filter.sort == .recommended && !filter.isNarrowedBeyondTopBars else {
            return []
        }
        var modules: [HolidayDiscoveryModule] = []
        let recommended = selectDiverse(
            from: filtered,
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryRecommended,
            excluding: usedIDs
        )
        if recommended.count >= minimumShelfCards {
            usedIDs.formUnion(recommended.map(\.id))
            modules.append(.offerShelf(HolidayOfferShelf(
                id: "recommended",
                title: "Polecane",
                offers: recommended,
                showsOriginTag: showsOriginTag
            )))
        }

        let dropsCandidates = filtered
            .filter(\.hasVerifiedDiscount)
            .sorted { ($0.discountPercent ?? 0) > ($1.discountPercent ?? 0) }
        let drops = selectDiverse(
            from: dropsCandidates,
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
        if drops.count >= minimumDropsShelfCards {
            usedIDs.formUnion(drops.map(\.id))
            modules.append(.offerShelf(HolidayOfferShelf(
                id: "biggest-drops",
                title: "Największe obniżki",
                offers: drops,
                showsOriginTag: showsOriginTag
            )))
        }

        if countryFacets.count >= minimumShelfCards {
            modules.append(.countryTiles(
                id: "popular-countries",
                title: "Popularne kierunki",
                countries: Array(countryFacets.prefix(10))
            ))
        }
        return modules
    }

    private static func buildInlineModules(
        filtered: [HolidayOffer],
        filter: HolidayFilterState,
        showsOriginTag: Bool,
        todayIso: String,
        referenceYear: Int,
        usedIDs: inout Set<String>
    ) -> [HolidayDiscoveryModule] {
        guard filtered.count >= firstInlineModuleAfterRow + minimumTrailingRows else {
            return []
        }
        var modules: [HolidayDiscoveryModule] = []
        if let hero = makeHeroBanner(from: filtered, excluding: usedIDs, referenceYear: referenceYear) {
            usedIDs.insert(hero.offer.id)
            modules.append(.heroBanner(hero))
        }
        appendShelfModuleIfEligible(
            id: "departing-soon",
            title: "Wylot wkrótce",
            candidates: filtered.filter { HolidayFiltering.isUrgentLastMinute($0, todayIso: todayIso) },
            showsOriginTag: showsOriginTag,
            usedIDs: &usedIDs,
            into: &modules
        )
        if !filter.isExclusivelyAllInclusiveBoard {
            appendShelfModuleIfEligible(
                id: "all-inclusive-top",
                title: "All Inclusive 4–5★",
                candidates: filtered.filter { $0.boardGroup == .allInclusive && $0.stars >= 4 },
                showsOriginTag: showsOriginTag,
                usedIDs: &usedIDs,
                into: &modules
            )
        }
        if !filter.tripTypes.contains(.exotic) {
            appendShelfModuleIfEligible(
                id: "exotic-escape",
                title: "Egzotyka",
                candidates: filtered.filter {
                    $0.tagFlags.contains(.exotic) || HolidayCatalog.exoticCountries.contains($0.country)
                },
                showsOriginTag: showsOriginTag,
                usedIDs: &usedIDs,
                into: &modules
            )
        }
        return enforceNoAdjacentBanners(modules)
    }

    private static func appendShelfModuleIfEligible(
        id: String,
        title: String,
        candidates: [HolidayOffer],
        showsOriginTag: Bool,
        usedIDs: inout Set<String>,
        into modules: inout [HolidayDiscoveryModule]
    ) {
        let selected = selectDiverse(
            from: candidates,
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
        guard selected.count >= minimumShelfCards else { return }
        usedIDs.formUnion(selected.map(\.id))
        modules.append(.offerShelf(HolidayOfferShelf(
            id: id,
            title: title,
            offers: selected,
            showsOriginTag: showsOriginTag
        )))
    }

    private static func makeHeroBanner(
        from offers: [HolidayOffer],
        excluding usedIDs: Set<String>,
        referenceYear: Int
    ) -> HolidayHeroBanner? {
        let preferred = offers.first { !usedIDs.contains($0.id) && $0.stars >= 4 }
        guard let target = preferred ?? offers.first(where: { !usedIDs.contains($0.id) }) else {
            return nil
        }
        let dateText = HolidayFormatters.cardDepartureDate(target.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(target.nights)
        let subtitle = "\(target.country) · \(dateText) · \(nightsText)"
        let badge = target.hasVerifiedDiscount ? "Okazja dnia" : "Wyróżniona oferta"
        return HolidayHeroBanner(
            id: target.id,
            badgeText: badge,
            title: target.hotelName,
            subtitle: subtitle,
            offer: target,
            heroImageURL: HolidayURLValidator.heroBannerImageURL(from: target.imageURL)
        )
    }

    private static func enforceNoAdjacentBanners(_ modules: [HolidayDiscoveryModule]) -> [HolidayDiscoveryModule] {
        var result: [HolidayDiscoveryModule] = []
        for module in modules {
            appendUnlessAdjacentBanner(module, into: &result)
        }
        return result
    }

    private static func appendUnlessAdjacentBanner(
        _ module: HolidayDiscoveryModule,
        into result: inout [HolidayDiscoveryModule]
    ) {
        let previousIsBanner = result.last?.isHeroBanner == true
        guard !(module.isHeroBanner && previousIsBanner) else { return }
        result.append(module)
    }

    private static func pickHighlightedOfferID(
        from filtered: [HolidayOffer],
        excluding usedIDs: Set<String>
    ) -> String? {
        if let fresh = filtered.first(where: { !usedIDs.contains($0.id) }) {
            return fresh.id
        }
        return filtered.first?.id
    }

    private static func interleave(
        offers: [HolidayOffer],
        highlightedID: String?,
        inlineModules: [HolidayDiscoveryModule]
    ) -> [HolidayFeedEntry] {
        var entries: [HolidayFeedEntry] = []
        var moduleIndex = 0
        var nextInsertionRow = firstInlineModuleAfterRow
        for (index, offer) in offers.enumerated() {
            entries.append(.offer(offer, isHighlighted: offer.id == highlightedID))
            appendInlineModuleIfDue(
                rowsPlaced: index + 1,
                totalRows: offers.count,
                inlineModules: inlineModules,
                moduleIndex: &moduleIndex,
                nextInsertionRow: &nextInsertionRow,
                into: &entries
            )
        }
        return entries
    }

    private static func appendInlineModuleIfDue(
        rowsPlaced: Int,
        totalRows: Int,
        inlineModules: [HolidayDiscoveryModule],
        moduleIndex: inout Int,
        nextInsertionRow: inout Int,
        into entries: inout [HolidayFeedEntry]
    ) {
        let remainingRows = totalRows - rowsPlaced
        guard moduleIndex < inlineModules.count,
              rowsPlaced == nextInsertionRow,
              remainingRows >= minimumTrailingRows
        else {
            return
        }
        entries.append(.module(inlineModules[moduleIndex]))
        moduleIndex += 1
        nextInsertionRow += inlineModuleInterval
    }

    private static func buildEmptyFallbackShelves(
        originOffers: [HolidayOffer],
        allFallbackOffers: [HolidayOffer],
        originCode: String,
        originCityLabel: String,
        filter: HolidayFilterState,
        todayIso: String
    ) -> [HolidayOfferShelf] {
        var shelves: [HolidayOfferShelf] = []
        var usedIDs: Set<String> = []
        let showsOriginTag = originCode == HolidayCatalog.allOriginCode
        appendNearCriteriaShelf(
            originOffers: originOffers,
            filter: filter,
            showsOriginTag: showsOriginTag,
            todayIso: todayIso,
            usedIDs: &usedIDs,
            into: &shelves
        )
        appendOriginRecommendedShelf(
            originOffers: originOffers,
            originCode: originCode,
            originCityLabel: originCityLabel,
            showsOriginTag: showsOriginTag,
            usedIDs: &usedIDs,
            into: &shelves
        )
        appendNationwideFallbackShelf(
            allFallbackOffers: allFallbackOffers,
            usedIDs: &usedIDs,
            into: &shelves
        )
        return shelves
    }

    private static func appendNearCriteriaShelf(
        originOffers: [HolidayOffer],
        filter: HolidayFilterState,
        showsOriginTag: Bool,
        todayIso: String,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        guard let relaxed = relaxedCriteriaOffers(from: originOffers, filter: filter, todayIso: todayIso) else {
            return
        }
        let picked = selectDiverse(
            from: relaxed,
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
        guard picked.count >= minimumShelfCards else { return }
        usedIDs.formUnion(picked.map(\.id))
        shelves.append(HolidayOfferShelf(
            id: "fallback-near",
            title: "Blisko Twoich kryteriów",
            offers: picked,
            showsOriginTag: showsOriginTag
        ))
    }

    private static func appendOriginRecommendedShelf(
        originOffers: [HolidayOffer],
        originCode: String,
        originCityLabel: String,
        showsOriginTag: Bool,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        let topFromOrigin = selectDiverse(
            from: HolidayFiltering.sortOffers(originOffers, by: .recommended),
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryRecommended,
            excluding: usedIDs
        )
        guard topFromOrigin.count >= minimumShelfCards else { return }
        usedIDs.formUnion(topFromOrigin.map(\.id))
        let title = originCode == HolidayCatalog.allOriginCode
            ? "Polecane"
            : "Polecane z \(originCityLabel)"
        shelves.append(HolidayOfferShelf(
            id: "fallback-origin",
            title: title,
            offers: topFromOrigin,
            showsOriginTag: showsOriginTag
        ))
    }

    private static func appendNationwideFallbackShelf(
        allFallbackOffers: [HolidayOffer],
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        guard shelves.isEmpty, !allFallbackOffers.isEmpty else { return }
        let nationwide = selectDiverse(
            from: HolidayFiltering.sortOffers(allFallbackOffers, by: .recommended),
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryRecommended,
            excluding: usedIDs
        )
        guard nationwide.count >= minimumShelfCards else { return }
        shelves.append(HolidayOfferShelf(
            id: "fallback-poland",
            title: "Najlepsze okazje z Polski",
            offers: nationwide,
            showsOriginTag: true
        ))
    }

    private static func relaxedCriteriaOffers(
        from originOffers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String
    ) -> [HolidayOffer]? {
        let variants = relaxedFilterVariants(from: filter)
        return variants
            .lazy
            .map { HolidayFiltering.filterAndSort(originOffers, state: $0, todayIso: todayIso) }
            .first { $0.count >= minimumShelfCards }
    }

    private static func relaxedFilterVariants(from filter: HolidayFilterState) -> [HolidayFilterState] {
        var step1 = filter
        step1.searchQuery = ""
        step1.maxPricePLN = nil
        var step2 = step1
        step2.minStars = nil
        step2.minRating = nil
        var step3 = step2
        step3.boards = []
        var step4 = step3
        step4.nightsBuckets = []
        step4.dateWindow = nil
        step4.tripTypes = []
        return [step1, step2, step3, step4]
    }
}
