import Foundation

struct HolidayShelfItem: Identifiable, Equatable, Sendable {
    let offer: HolidayOffer
    let presentation: HolidayShelfCardPresentation

    var id: String { offer.id }
}

struct HolidayOfferShelf: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let items: [HolidayShelfItem]
    let showsOriginTag: Bool

    var offers: [HolidayOffer] {
        items.map(\.offer)
    }
}

struct HolidayCountryFacet: Identifiable, Equatable, Hashable, Sendable {
    let country: String
    let offerCount: Int
    let minPricePLN: Int
    let coverImageURL: URL
    let coverCandidates: [URL]
    let group: HolidayDestinationGroup

    var id: String { country }
}

struct HolidayHeroBanner: Identifiable, Equatable, Sendable {
    let id: String
    let badgeText: String
    let title: String
    let subtitle: String
    let priceText: String
    let offer: HolidayOffer
    let heroImageURL: URL
    let fallbackImageURL: URL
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
    case offer(HolidayOffer, presentation: HolidayRowPresentation, isHighlighted: Bool)
    case module(HolidayDiscoveryModule)

    var id: String {
        switch self {
        case .offer(let offer, _, _): return "offer:\(offer.id)"
        case .module(let module): return "module:\(module.id)"
        }
    }
}

struct HolidayFeedPresentationContext: Equatable, Sendable {
    let showsOriginTag: Bool
    let originCityByCode: [String: String]
    let todayIso: String
    let referenceYear: Int
    let region: Region

    static let empty = HolidayFeedPresentationContext(
        showsOriginTag: false,
        originCityByCode: [:],
        todayIso: "",
        referenceYear: 2026,
        region: .fallback
    )
}

struct HolidayMaterializedPage: Sendable {
    let entries: [HolidayFeedEntry]
    let placedModuleCount: Int
    let nextModuleInsertionRow: Int
}

struct HolidayFeedPlan: Equatable, Sendable {
    let filteredOffers: [HolidayOffer]
    let groupedHotels: [HolidayHotelGroup]
    let verticalEntries: [HolidayFeedEntry]
    let emptyFallbackShelves: [HolidayOfferShelf]
    let countryFacets: [HolidayCountryFacet]
    let dealsOfferCount: Int
    let totalMatchingCount: Int
    let highlightedOfferIDs: Set<String>
    let inlineModules: [HolidayDiscoveryModule]
    let presentationContext: HolidayFeedPresentationContext
    let materializedRowCount: Int
    let placedModuleCount: Int
    let nextModuleInsertionRow: Int

    static let empty = HolidayFeedPlan(
        filteredOffers: [],
        groupedHotels: [],
        verticalEntries: [],
        emptyFallbackShelves: [],
        countryFacets: [],
        dealsOfferCount: 0,
        totalMatchingCount: 0,
        highlightedOfferIDs: [],
        inlineModules: [],
        presentationContext: .empty,
        materializedRowCount: 0,
        placedModuleCount: 0,
        nextModuleInsertionRow: HolidayDiscoveryPlanner.firstInlineModuleAfterRow
    )

    func expandingVisibleRows(to targetRowCount: Int) -> HolidayFeedPlan {
        let clampedTarget = min(max(0, targetRowCount), groupedHotels.count)
        guard clampedTarget > materializedRowCount else { return self }
        var entries = verticalEntries
        var moduleIndex = placedModuleCount
        var nextInsertionRow = nextModuleInsertionRow
        HolidayDiscoveryPlanner.appendMaterializedRows(
            groups: groupedHotels,
            range: materializedRowCount..<clampedTarget,
            highlightedIDs: highlightedOfferIDs,
            inlineModules: inlineModules,
            context: presentationContext,
            moduleIndex: &moduleIndex,
            nextInsertionRow: &nextInsertionRow,
            into: &entries
        )
        return HolidayFeedPlan(
            filteredOffers: filteredOffers,
            groupedHotels: groupedHotels,
            verticalEntries: entries,
            emptyFallbackShelves: emptyFallbackShelves,
            countryFacets: countryFacets,
            dealsOfferCount: dealsOfferCount,
            totalMatchingCount: totalMatchingCount,
            highlightedOfferIDs: highlightedOfferIDs,
            inlineModules: inlineModules,
            presentationContext: presentationContext,
            materializedRowCount: clampedTarget,
            placedModuleCount: moduleIndex,
            nextModuleInsertionRow: nextInsertionRow
        )
    }
}

enum HolidayDiscoveryPlanner: Sendable {
    static let defaultVisibleRowLimit = 25
    static let minimumShelfCards = 3
    static let maximumShelfCards = 10
    static let maxPerCountryRecommended = 2
    static let maxPerCountryOther = 3
    static let maxLastMinuteInRecommended = 3
    static let firstInlineModuleAfterRow = 8
    static let inlineModuleInterval = 12
    static let minimumTrailingRows = 4
    static let maximumDynamicCountryShelves = 3
    static let minimumOperatorSavingsPLN = 100

    typealias BuildContext = HolidayFeedPresentationContext

    static func buildPlan(
        originOffers: [HolidayOffer],
        allCountryFallbackOffers: [HolidayOffer],
        originFallbackOffers: [HolidayOffer] = [],
        showsOriginTag: Bool,
        originCityLabel: String,
        originCityByCode: [String: String] = [:],
        filter: HolidayFilterState,
        todayIso: String,
        region: Region = .fallback,
        visibleRowLimit: Int = HolidayDiscoveryPlanner.defaultVisibleRowLimit
    ) -> HolidayFeedPlan {
        let activeOriginOffers = HolidayFiltering.activeOffers(originOffers, todayIso: todayIso)
        let filtered = HolidayFiltering.filterAndSort(activeOriginOffers, state: filter, todayIso: todayIso)
        let groupedHotels = HolidayHotelGroup.group(filtered)
        let dealsCount = HolidayFiltering.dealsCount(in: activeOriginOffers)
        let countryScopeOffers = offersForCountryFacets(
            originOffers: activeOriginOffers,
            filter: filter,
            todayIso: todayIso
        )
        let countryFacets = buildCountryFacets(from: countryScopeOffers)
        let referenceYear = HolidayFormatters.referenceYear(from: todayIso)
        let context = BuildContext(
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region
        )

        guard !filtered.isEmpty else {
            let activeOriginFallbackOffers = HolidayFiltering.activeOffers(originFallbackOffers, todayIso: todayIso)
            let activeAllFallbackOffers = HolidayFiltering.activeOffers(allCountryFallbackOffers, todayIso: todayIso)
            let fallbackOriginPool = mergedFallbackOriginOffers(
                primary: activeOriginOffers,
                secondary: activeOriginFallbackOffers
            )
            let fallbacks = buildEmptyFallbackShelves(
                originOffers: fallbackOriginPool,
                allFallbackOffers: activeAllFallbackOffers,
                originCityLabel: originCityLabel,
                filter: filter,
                context: context
            )
            return HolidayFeedPlan(
                filteredOffers: [],
                groupedHotels: [],
                verticalEntries: [],
                emptyFallbackShelves: fallbacks,
                countryFacets: countryFacets,
                dealsOfferCount: dealsCount,
                totalMatchingCount: 0,
                highlightedOfferIDs: [],
                inlineModules: [],
                presentationContext: context,
                materializedRowCount: 0,
                placedModuleCount: 0,
                nextModuleInsertionRow: firstInlineModuleAfterRow
            )
        }

        let inlineModules = buildInterleavedModules(
            filtered: filtered,
            groupedCount: groupedHotels.count,
            countryFacets: countryFacets,
            filter: filter,
            context: context
        )
        let bannerOfferIDs = Set(inlineModules.compactMap(bannerOfferID))
        let highlightedIDs = pickHighlightedOfferIDs(
            from: groupedHotels.map(\.primaryOffer),
            excluding: bannerOfferIDs
        )
        let initialRowLimit = min(max(0, visibleRowLimit), groupedHotels.count)
        var verticalEntries: [HolidayFeedEntry] = []
        verticalEntries.reserveCapacity(initialRowLimit + min(inlineModules.count, 4))
        var moduleIndex = 0
        var nextInsertionRow = firstInlineModuleAfterRow
        appendMaterializedRows(
            groups: groupedHotels,
            range: 0..<initialRowLimit,
            highlightedIDs: highlightedIDs,
            inlineModules: inlineModules,
            context: context,
            moduleIndex: &moduleIndex,
            nextInsertionRow: &nextInsertionRow,
            into: &verticalEntries
        )

        return HolidayFeedPlan(
            filteredOffers: filtered,
            groupedHotels: groupedHotels,
            verticalEntries: verticalEntries,
            emptyFallbackShelves: [],
            countryFacets: countryFacets,
            dealsOfferCount: dealsCount,
            totalMatchingCount: filtered.count,
            highlightedOfferIDs: highlightedIDs,
            inlineModules: inlineModules,
            presentationContext: context,
            materializedRowCount: initialRowLimit,
            placedModuleCount: moduleIndex,
            nextModuleInsertionRow: nextInsertionRow
        )
    }

    static func pricePerNight(for offer: HolidayOffer) -> Double {
        Double(offer.pricePerPerson) / Double(max(1, offer.nights))
    }

    static func buildCountryFacets(
        from offers: [HolidayOffer],
        limit: Int? = nil
    ) -> [HolidayCountryFacet] {
        var grouped: [String: [HolidayOffer]] = [:]
        for offer in offers {
            grouped[offer.country, default: []].append(offer)
        }
        let sortedEntries = grouped.sorted(by: compareCountryBuckets)
        let maxFacets = max(0, limit ?? sortedEntries.count)
        var facets: [HolidayCountryFacet] = []
        facets.reserveCapacity(min(maxFacets, sortedEntries.count))
        var popularAssigned = 0
        var index = 0
        while index < sortedEntries.count && facets.count < maxFacets {
            let entry = sortedEntries[index]
            appendCountryFacetEntry(
                country: entry.key,
                items: entry.value,
                popularAssigned: &popularAssigned,
                into: &facets
            )
            index += 1
        }
        return facets
    }

    static func materializePage(
        groups: [HolidayHotelGroup],
        range: Range<Int>,
        highlightedIDs: Set<String>,
        inlineModules: [HolidayDiscoveryModule],
        context: HolidayFeedPresentationContext,
        placedModuleCount: Int,
        nextModuleInsertionRow: Int
    ) -> HolidayMaterializedPage {
        var entries: [HolidayFeedEntry] = []
        entries.reserveCapacity(range.count + 2)
        var moduleIndex = placedModuleCount
        var nextInsertionRow = nextModuleInsertionRow
        appendMaterializedRows(
            groups: groups,
            range: range,
            highlightedIDs: highlightedIDs,
            inlineModules: inlineModules,
            context: context,
            moduleIndex: &moduleIndex,
            nextInsertionRow: &nextInsertionRow,
            into: &entries
        )
        return HolidayMaterializedPage(
            entries: entries,
            placedModuleCount: moduleIndex,
            nextModuleInsertionRow: nextInsertionRow
        )
    }

    static func appendMaterializedRows(
        groups: [HolidayHotelGroup],
        range: Range<Int>,
        highlightedIDs: Set<String>,
        inlineModules: [HolidayDiscoveryModule],
        context: HolidayFeedPresentationContext,
        moduleIndex: inout Int,
        nextInsertionRow: inout Int,
        into entries: inout [HolidayFeedEntry]
    ) {
        for index in range {
            let group = groups[index]
            let presentation = HolidayRowPresentation.make(
                for: group,
                todayIso: context.todayIso,
                referenceYear: context.referenceYear,
                showsOriginTag: context.showsOriginTag,
                originCityByCode: context.originCityByCode,
                region: context.region
            )
            let primary = group.primaryOffer
            entries.append(.offer(primary, presentation: presentation, isHighlighted: highlightedIDs.contains(primary.id)))
            appendInlineModuleIfDue(
                rowsPlaced: index + 1,
                totalRows: groups.count,
                inlineModules: inlineModules,
                moduleIndex: &moduleIndex,
                nextInsertionRow: &nextInsertionRow,
                into: &entries
            )
        }
    }

    private static func compareCountryBuckets(
        _ lhs: (key: String, value: [HolidayOffer]),
        _ rhs: (key: String, value: [HolidayOffer])
    ) -> Bool {
        if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
        return lhs.key < rhs.key
    }

    private static func appendCountryFacetEntry(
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

    private static func offersForCountryFacets(
        originOffers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String
    ) -> [HolidayOffer] {
        var scopeFilter = filter
        scopeFilter.countries = []
        scopeFilter.searchQuery = ""
        return originOffers.filter { offer in
            HolidayFiltering.matchesWithoutSearch(offer, state: scopeFilter, todayIso: todayIso)
        }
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
}
