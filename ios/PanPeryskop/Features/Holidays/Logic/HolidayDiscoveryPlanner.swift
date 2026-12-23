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

struct HolidayFeedPlan: Equatable, Sendable {
    let filteredOffers: [HolidayOffer]
    let groupedHotels: [HolidayHotelGroup]
    let verticalEntries: [HolidayFeedEntry]
    let emptyFallbackShelves: [HolidayOfferShelf]
    let countryFacets: [HolidayCountryFacet]
    let availableQuickChips: [HolidayQuickChip]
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
        availableQuickChips: [],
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
            availableQuickChips: availableQuickChips,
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

    private static let highlightBucketSize = 12
    private static let highlightLargeBucketThreshold = 10
    private static let highlightSmallBucketCap = 1
    private static let highlightLargeBucketCap = 2
    private static let highlightViewportRows = 4
    private static let highlightViewportCap = 1
    private static let highlightMinimumIndexDistance = 4
    private static let highlightMinimumRows = 3
    private static let highlightShareDivisor = 5
    private static let minimumOperatorSavingsPLN = 100

    private struct HighlightCandidate {
        let id: String
        let index: Int
        let bucketIndex: Int
        let tier: Int
        let score: Double
    }

    private struct HighlightSelection {
        var selectedIDs: Set<String> = []
        var selectedIndices: [Int] = []
        var bucketCounts: [Int: Int] = [:]
        var viewportCount = 0
    }

    private typealias BuildContext = HolidayFeedPresentationContext

    static func buildPlan(
        originOffers: [HolidayOffer],
        allCountryFallbackOffers: [HolidayOffer],
        showsOriginTag: Bool,
        originCityLabel: String,
        originCityByCode: [String: String] = [:],
        filter: HolidayFilterState,
        todayIso: String,
        region: Region = .fallback,
        visibleRowLimit: Int = HolidayDiscoveryPlanner.defaultVisibleRowLimit
    ) -> HolidayFeedPlan {
        let filtered = HolidayFiltering.filterAndSort(originOffers, state: filter, todayIso: todayIso)
        let groupedHotels = HolidayHotelGroup.group(filtered)
        let dealsCount = HolidayFiltering.dealsCount(in: originOffers)
        let availableQuickChips = HolidayQuickChip.visibleInactiveChips(
            candidates: HolidayQuickChip.mainFeedOrder,
            offers: originOffers,
            filter: filter,
            todayIso: todayIso,
            showsDealsChip: dealsCount >= HolidayFiltering.minimumDealsForChip
        )
        let countryScopeOffers = offersForCountryFacets(
            originOffers: originOffers,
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
            let fallbacks = buildEmptyFallbackShelves(
                originOffers: originOffers,
                allFallbackOffers: allCountryFallbackOffers,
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
                availableQuickChips: availableQuickChips,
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
            availableQuickChips: availableQuickChips,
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

    static func maxBanners(for totalRows: Int) -> Int {
        if totalRows < 24 { return 0 }
        if totalRows < 60 { return 1 }
        if totalRows < 180 { return 2 }
        if totalRows < 800 { return 3 }
        return 4
    }

    static func pricePerNight(for offer: HolidayOffer) -> Double {
        Double(offer.pricePerPerson) / Double(max(1, offer.nights))
    }

    static func selectBalancedRecommended(
        from offers: [HolidayOffer],
        todayIso: String,
        limit: Int,
        excluding usedIDs: Set<String>
    ) -> [HolidayOffer] {
        let ranked = HolidayFiltering.sortOffers(offers, by: .recommended)
        var result: [HolidayOffer] = []
        var seenHotels: Set<String> = []
        var countryCounts: [String: Int] = [:]
        var lastMinuteCount = 0
        for offer in ranked where result.count < limit {
            appendBalancedRecommended(
                offer,
                todayIso: todayIso,
                excluding: usedIDs,
                seenHotels: &seenHotels,
                countryCounts: &countryCounts,
                lastMinuteCount: &lastMinuteCount,
                into: &result
            )
        }
        return result
    }

    static func selectValueForMoney(
        from offers: [HolidayOffer],
        limit: Int,
        excluding usedIDs: Set<String>
    ) -> [HolidayOffer] {
        let candidates = offers
            .filter { isHighQualityStandard($0) }
            .sorted(by: compareValueForMoney)
        return selectDiverse(
            from: candidates,
            limit: limit,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
    }

    static func selectDealsAndPromos(
        from offers: [HolidayOffer],
        limit: Int,
        excluding usedIDs: Set<String>
    ) -> [HolidayOffer] {
        let drops = offers
            .filter(\.hasVerifiedDiscount)
            .sorted { ($0.discountPercent ?? 0) > ($1.discountPercent ?? 0) }
        let spread = offers
            .filter { !$0.hasVerifiedDiscount && ($0.operatorSpreadSavingsPLN ?? 0) >= minimumOperatorSavingsPLN }
            .sorted { ($0.operatorSpreadSavingsPLN ?? 0) > ($1.operatorSpreadSavingsPLN ?? 0) }
        let top10 = HolidayFiltering.sortOffers(
            offers.filter { !$0.hasVerifiedDiscount && $0.tagFlags.contains(.top10) },
            by: .recommended
        )
        return selectDiverse(
            from: drops + spread + top10,
            limit: limit,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
    }

    static func buildDynamicCountryShelves(
        from offers: [HolidayOffer],
        limit: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String] = [:],
        todayIso: String,
        referenceYear: Int,
        region: Region,
        usedIDs: inout Set<String>
    ) -> [HolidayOfferShelf] {
        let ratedHigh = offers.filter { $0.stars >= 4 && HolidayScoring.bayesianRating(for: $0) != nil }
        let grouped = Dictionary(grouping: ratedHigh, by: \.country)
        let rankedCountries = grouped
            .filter { $0.value.count >= minimumShelfCards }
            .sorted { lhs, rhs in
                if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
                return lhs.key < rhs.key
            }

        var shelves: [HolidayOfferShelf] = []
        for entry in rankedCountries where shelves.count < limit {
            appendCountryTopShelf(
                country: entry.key,
                candidates: entry.value,
                showsOriginTag: showsOriginTag,
                originCityByCode: originCityByCode,
                todayIso: todayIso,
                referenceYear: referenceYear,
                region: region,
                usedIDs: &usedIDs,
                into: &shelves
            )
        }
        return shelves
    }

    static func makeShelf(
        id: String,
        title: String,
        offers: [HolidayOffer],
        showsOriginTag: Bool,
        originCityByCode: [String: String] = [:],
        todayIso: String,
        referenceYear: Int,
        region: Region
    ) -> HolidayOfferShelf {
        let items = offers.map { offer in
            HolidayShelfItem(
                offer: offer,
                presentation: HolidayShelfCardPresentation.make(
                    for: offer,
                    todayIso: todayIso,
                    referenceYear: referenceYear,
                    showsOriginTag: showsOriginTag,
                    originCityByCode: originCityByCode,
                    region: region
                )
            )
        }
        return HolidayOfferShelf(
            id: id,
            title: title,
            items: items,
            showsOriginTag: showsOriginTag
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
        let sortedEntries = grouped.sorted { lhs, rhs in
            if lhs.value.count != rhs.value.count { return lhs.value.count > rhs.value.count }
            return lhs.key < rhs.key
        }
        var popularAssigned = 0
        return sortedEntries.compactMap { country, items in
            buildCountryFacetEntry(country: country, items: items, popularAssigned: &popularAssigned)
        }
    }

    private static func buildCountryFacetEntry(
        country: String,
        items: [HolidayOffer],
        popularAssigned: inout Int
    ) -> HolidayCountryFacet? {
        let isExotic = HolidayCatalog.exoticCountries.contains(country)
        let isTopPopular = !isExotic && popularAssigned < HolidayCatalog.popularCountryLimit
        if isTopPopular {
            popularAssigned += 1
        }
        return makeCountryFacet(country: country, offers: items, isTopPopular: isTopPopular)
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

    static func pickHighlightedOfferIDs(
        from filtered: [HolidayOffer],
        excluding excludedIDs: Set<String>
    ) -> Set<String> {
        let maxTotal = totalHighlightCap(for: filtered.count)
        guard maxTotal > 0 else { return [] }
        let bucketCount = (filtered.count + highlightBucketSize - 1) / highlightBucketSize
        var selection = HighlightSelection()
        for bucketIndex in 0..<bucketCount {
            selectBucketHighlights(
                bucketIndex: bucketIndex,
                in: filtered,
                excluding: excludedIDs,
                maxTotal: maxTotal,
                into: &selection
            )
        }
        return selection.selectedIDs
    }

    private static func totalHighlightCap(for totalRows: Int) -> Int {
        guard totalRows >= highlightMinimumRows else { return 0 }
        return max(1, totalRows / highlightShareDivisor)
    }

    private static func bucketCap(for size: Int) -> Int {
        size >= highlightLargeBucketThreshold ? highlightLargeBucketCap : highlightSmallBucketCap
    }

    private static func selectBucketHighlights(
        bucketIndex: Int,
        in filtered: [HolidayOffer],
        excluding excludedIDs: Set<String>,
        maxTotal: Int,
        into selection: inout HighlightSelection
    ) {
        let start = bucketIndex * highlightBucketSize
        let end = min(start + highlightBucketSize, filtered.count)
        let bucketSize = end - start
        let cap = bucketCap(for: bucketSize)
        let candidates = buildBucketHighlightCandidates(
            in: filtered,
            range: start..<end,
            bucketIndex: bucketIndex,
            excluding: excludedIDs
        )
        for candidate in candidates {
            tryAcceptHighlight(candidate, bucketCap: cap, maxTotal: maxTotal, into: &selection)
        }
    }

    private static func buildBucketHighlightCandidates(
        in filtered: [HolidayOffer],
        range: Range<Int>,
        bucketIndex: Int,
        excluding excludedIDs: Set<String>
    ) -> [HighlightCandidate] {
        let primary = range.compactMap { index -> HighlightCandidate? in
            let offer = filtered[index]
            guard !excludedIDs.contains(offer.id) else { return nil }
            return makeHighlightCandidate(offer, index: index, bucketIndex: bucketIndex)
        }
        if !primary.isEmpty {
            return primary.sorted(by: compareHighlightCandidates)
        }
        return range
            .compactMap { makeHighlightCandidate(filtered[$0], index: $0, bucketIndex: bucketIndex) }
            .sorted(by: compareHighlightCandidates)
    }

    private static func makeHighlightCandidate(
        _ offer: HolidayOffer,
        index: Int,
        bucketIndex: Int
    ) -> HighlightCandidate? {
        let tier = highlightTier(for: offer)
        guard tier >= 0 else { return nil }
        return HighlightCandidate(
            id: offer.id,
            index: index,
            bucketIndex: bucketIndex,
            tier: tier,
            score: offer.score
        )
    }

    private static func highlightTier(for offer: HolidayOffer) -> Int {
        if offer.hasVerifiedDiscount { return 3 }
        if offer.tagFlags.contains(.top10) { return 2 }
        if isHighQualityStandard(offer) { return 1 }
        if offer.score > 0 { return 0 }
        return -1
    }

    private static func compareHighlightCandidates(_ lhs: HighlightCandidate, _ rhs: HighlightCandidate) -> Bool {
        if lhs.tier != rhs.tier { return lhs.tier > rhs.tier }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        return lhs.index < rhs.index
    }

    private static func tryAcceptHighlight(
        _ candidate: HighlightCandidate,
        bucketCap: Int,
        maxTotal: Int,
        into selection: inout HighlightSelection
    ) {
        guard selection.selectedIDs.count < maxTotal else { return }
        guard !selection.selectedIDs.contains(candidate.id) else { return }
        let usedInBucket = selection.bucketCounts[candidate.bucketIndex, default: 0]
        guard usedInBucket < bucketCap else { return }
        guard candidate.index >= highlightViewportRows || selection.viewportCount < highlightViewportCap else { return }
        guard selection.selectedIndices.allSatisfy({ abs($0 - candidate.index) >= highlightMinimumIndexDistance }) else {
            return
        }
        selection.selectedIDs.insert(candidate.id)
        selection.selectedIndices.append(candidate.index)
        selection.bucketCounts[candidate.bucketIndex] = usedInBucket + 1
        if candidate.index < highlightViewportRows {
            selection.viewportCount += 1
        }
    }

    private static func buildInterleavedModules(
        filtered: [HolidayOffer],
        groupedCount: Int,
        countryFacets: [HolidayCountryFacet],
        filter: HolidayFilterState,
        context: BuildContext
    ) -> [HolidayDiscoveryModule] {
        guard groupedCount >= firstInlineModuleAfterRow + minimumTrailingRows else {
            return []
        }
        let allowsRichCatalog = !filter.isNarrowedBeyondTopBars
            && (filter.sort == .cheapest || filter.sort == .recommended)
        var usedIDs: Set<String> = []
        let banners = buildHeroBanners(
            from: filtered,
            count: maxBanners(for: groupedCount),
            context: context,
            usedIDs: &usedIDs
        )
        let shelves = buildDiscoveryShelves(
            filtered: filtered,
            countryFacets: countryFacets,
            filter: filter,
            allowsRichCatalog: allowsRichCatalog,
            context: context,
            usedIDs: &usedIDs
        )
        return interleaveShelvesAndBanners(shelves: shelves, banners: banners)
    }

    private static func buildHeroBanners(
        from offers: [HolidayOffer],
        count: Int,
        context: BuildContext,
        usedIDs: inout Set<String>
    ) -> [HolidayDiscoveryModule] {
        guard count > 0 else { return [] }
        let ranked = offers
            .filter { bannerQualityTier(for: $0) >= 1 }
            .sorted(by: compareBannerCandidates)
        var banners: [HolidayDiscoveryModule] = []
        var seenHotels: Set<String> = []
        var seenCountries: Set<String> = []

        for offer in ranked where banners.count < count {
            appendBannerIfEligible(
                offer,
                requireUniqueCountry: true,
                context: context,
                usedIDs: &usedIDs,
                seenHotels: &seenHotels,
                seenCountries: &seenCountries,
                into: &banners
            )
        }
        for offer in ranked where banners.count < count {
            appendBannerIfEligible(
                offer,
                requireUniqueCountry: false,
                context: context,
                usedIDs: &usedIDs,
                seenHotels: &seenHotels,
                seenCountries: &seenCountries,
                into: &banners
            )
        }
        return banners
    }

    private static func appendBannerIfEligible(
        _ offer: HolidayOffer,
        requireUniqueCountry: Bool,
        context: BuildContext,
        usedIDs: inout Set<String>,
        seenHotels: inout Set<String>,
        seenCountries: inout Set<String>,
        into banners: inout [HolidayDiscoveryModule]
    ) {
        guard !usedIDs.contains(offer.id) else { return }
        let hotelKey = normalizedHotelKey(offer)
        guard !seenHotels.contains(hotelKey) else { return }
        if requireUniqueCountry && seenCountries.contains(offer.country) { return }
        usedIDs.insert(offer.id)
        seenHotels.insert(hotelKey)
        seenCountries.insert(offer.country)
        banners.append(.heroBanner(makeHeroBanner(for: offer, context: context)))
    }

    private static func compareBannerCandidates(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        let leftTier = bannerQualityTier(for: lhs)
        let rightTier = bannerQualityTier(for: rhs)
        if leftTier != rightTier { return leftTier > rightTier }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        return lhs.id < rhs.id
    }

    private static func bannerQualityTier(for offer: HolidayOffer) -> Int {
        let highStandard = isHighQualityStandard(offer)
        if highStandard && offer.hasVerifiedDiscount { return 4 }
        if highStandard && offer.tagFlags.contains(.top10) { return 3 }
        if highStandard { return 2 }
        if offer.stars >= 4 { return 1 }
        return 0
    }

    private static func isHighQualityStandard(_ offer: HolidayOffer) -> Bool {
        guard offer.stars >= 4, let bayesian = HolidayScoring.bayesianRating(for: offer) else {
            return false
        }
        return bayesian >= HolidayScoring.minimumHighQualityBayesianRating
    }

    private static func makeHeroBanner(for target: HolidayOffer, context: BuildContext) -> HolidayHeroBanner {
        let dateText = HolidayFormatters.cardDepartureDate(target.departureDate, referenceYear: context.referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(target.nights)
        let subtitle = "\(target.country) · \(dateText) · \(nightsText)"
        let priceText = context.region.localPrice(target.pricePerPerson)
        let badge = heroBadgeText(for: target)
        return HolidayHeroBanner(
            id: target.id,
            badgeText: badge,
            title: target.hotelName,
            subtitle: subtitle,
            priceText: priceText,
            offer: target,
            heroImageURL: HolidayURLValidator.heroBannerImageURL(from: target.imageURL),
            fallbackImageURL: target.imageURL
        )
    }

    private static func heroBadgeText(for offer: HolidayOffer) -> String {
        if offer.hasVerifiedDiscount { return "Okazja dnia" }
        if offer.tagFlags.contains(.top10) { return "Hit sezonu" }
        return "Wyróżniona oferta"
    }

    private static func buildDiscoveryShelves(
        filtered: [HolidayOffer],
        countryFacets: [HolidayCountryFacet],
        filter: HolidayFilterState,
        allowsRichCatalog: Bool,
        context: BuildContext,
        usedIDs: inout Set<String>
    ) -> [HolidayDiscoveryModule] {
        var shelves: [HolidayDiscoveryModule] = []
        if allowsRichCatalog && filter.sort != .recommended {
            appendBalancedRecommendedShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
        appendValueShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        if !filter.tripTypes.contains(.deals) {
            appendDealsShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
        if allowsRichCatalog && !filter.hasActiveCountryFilter && countryFacets.count >= minimumShelfCards {
            shelves.append(.countryTiles(
                id: "popular-countries",
                title: "Popularne kierunki",
                countries: Array(countryFacets.prefix(10))
            ))
        }
        if allowsRichCatalog && !filter.hasActiveCountryFilter {
            appendDynamicCountryShelves(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
        appendThemeShelves(filtered: filtered, filter: filter, context: context, usedIDs: &usedIDs, into: &shelves)
        return shelves
    }

    private static func appendBalancedRecommendedShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let picked = selectBalancedRecommended(
            from: filtered,
            todayIso: context.todayIso,
            limit: maximumShelfCards,
            excluding: usedIDs
        )
        appendShelfModule(id: "recommended", title: "Polecane", offers: picked, context: context, usedIDs: &usedIDs, into: &shelves)
    }

    private static func appendValueShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let picked = selectValueForMoney(from: filtered, limit: maximumShelfCards, excluding: usedIDs)
        appendShelfModule(
            id: "value-for-money",
            title: "Świetna cena do jakości",
            offers: picked,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
    }

    private static func appendDealsShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let picked = selectDealsAndPromos(from: filtered, limit: maximumShelfCards, excluding: usedIDs)
        appendShelfModule(
            id: "promos-and-deals",
            title: "Promocje i okazje",
            offers: picked,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
    }

    private static func appendDynamicCountryShelves(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let built = buildDynamicCountryShelves(
            from: filtered,
            limit: maximumDynamicCountryShelves,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region,
            usedIDs: &usedIDs
        )
        for shelf in built {
            shelves.append(.offerShelf(shelf))
        }
    }

    private static func appendThemeShelves(
        filtered: [HolidayOffer],
        filter: HolidayFilterState,
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        if !filter.tripTypes.contains(.lastMinute) {
            appendUrgentShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
        if !filter.tripTypes.contains(.exotic) {
            appendExoticShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
        if !filter.tripTypes.contains(.cityBreak) {
            appendCityBreakShelf(filtered: filtered, context: context, usedIDs: &usedIDs, into: &shelves)
        }
    }

    private static func appendUrgentShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let candidates = HolidayFiltering.sortOffers(
            filtered.filter { HolidayFiltering.isUrgentLastMinute($0, todayIso: context.todayIso) },
            by: .recommended
        )
        appendDiverseShelf(
            id: "departing-soon",
            title: "Wylot wkrótce",
            candidates: candidates,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
    }

    private static func appendExoticShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let candidates = HolidayFiltering.sortOffers(
            filtered.filter { $0.tagFlags.contains(.exotic) || HolidayCatalog.exoticCountries.contains($0.country) },
            by: .recommended
        )
        appendDiverseShelf(
            id: "exotic-escape",
            title: "Egzotyka",
            candidates: candidates,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
    }

    private static func appendCityBreakShelf(
        filtered: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let candidates = HolidayFiltering.sortOffers(
            filtered.filter { $0.tagFlags.contains(.cityBreak) },
            by: .recommended
        )
        appendDiverseShelf(
            id: "city-break",
            title: "City Break",
            candidates: candidates,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
    }

    private static func appendDiverseShelf(
        id: String,
        title: String,
        candidates: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        let selected = selectDiverse(
            from: candidates,
            limit: maximumShelfCards,
            maxPerCountry: maxPerCountryOther,
            excluding: usedIDs
        )
        appendShelfModule(id: id, title: title, offers: selected, context: context, usedIDs: &usedIDs, into: &shelves)
    }

    private static func appendShelfModule(
        id: String,
        title: String,
        offers: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayDiscoveryModule]
    ) {
        guard offers.count >= minimumShelfCards else { return }
        usedIDs.formUnion(offers.map(\.id))
        let shelf = makeShelf(
            id: id,
            title: title,
            offers: offers,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region
        )
        shelves.append(.offerShelf(shelf))
    }

    private static func appendCountryTopShelf(
        country: String,
        candidates: [HolidayOffer],
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        todayIso: String,
        referenceYear: Int,
        region: Region,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        let sorted = candidates.sorted(by: HolidayScoring.compareHighestRated)
        let selected = selectDiverse(
            from: sorted,
            limit: maximumShelfCards,
            maxPerCountry: maximumShelfCards,
            excluding: usedIDs
        )
        guard selected.count >= minimumShelfCards else { return }
        usedIDs.formUnion(selected.map(\.id))
        let slug = PolishFuzzyMatcher.normalize(country).replacingOccurrences(of: " ", with: "-")
        shelves.append(makeShelf(
            id: "top-country-\(slug)",
            title: "Top hotele: \(country)",
            offers: selected,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            referenceYear: referenceYear,
            region: region
        ))
    }

    private static func interleaveShelvesAndBanners(
        shelves: [HolidayDiscoveryModule],
        banners: [HolidayDiscoveryModule]
    ) -> [HolidayDiscoveryModule] {
        var result: [HolidayDiscoveryModule] = []
        var shelfIndex = 0
        var bannerIndex = 0
        appendShelfSlice(from: shelves, count: 1, index: &shelfIndex, into: &result)
        while canAppendInterleavedStep(
            shelfIndex: shelfIndex,
            shelfCount: shelves.count,
            bannerIndex: bannerIndex,
            bannerCount: banners.count,
            result: result
        ) {
            appendNextBanner(from: banners, index: &bannerIndex, into: &result)
            appendShelfSlice(from: shelves, count: 2, index: &shelfIndex, into: &result)
        }
        return result
    }

    private static func canAppendInterleavedStep(
        shelfIndex: Int,
        shelfCount: Int,
        bannerIndex: Int,
        bannerCount: Int,
        result: [HolidayDiscoveryModule]
    ) -> Bool {
        if shelfIndex < shelfCount { return true }
        return bannerIndex < bannerCount && result.last?.isHeroBanner != true
    }

    private static func appendNextBanner(
        from banners: [HolidayDiscoveryModule],
        index: inout Int,
        into result: inout [HolidayDiscoveryModule]
    ) {
        guard index < banners.count else { return }
        appendUnlessAdjacentBanner(banners[index], into: &result)
        index += 1
    }

    private static func appendShelfSlice(
        from shelves: [HolidayDiscoveryModule],
        count: Int,
        index: inout Int,
        into result: inout [HolidayDiscoveryModule]
    ) {
        let end = min(index + count, shelves.count)
        guard index < end else { return }
        result.append(contentsOf: shelves[index..<end])
        index = end
    }

    private static func appendUnlessAdjacentBanner(
        _ module: HolidayDiscoveryModule,
        into result: inout [HolidayDiscoveryModule]
    ) {
        let previousIsBanner = result.last?.isHeroBanner == true
        guard !(module.isHeroBanner && previousIsBanner) else { return }
        result.append(module)
    }

    private static func bannerOfferID(_ module: HolidayDiscoveryModule) -> String? {
        guard case .heroBanner(let banner) = module else { return nil }
        return banner.offer.id
    }

    private static func appendBalancedRecommended(
        _ offer: HolidayOffer,
        todayIso: String,
        excluding usedIDs: Set<String>,
        seenHotels: inout Set<String>,
        countryCounts: inout [String: Int],
        lastMinuteCount: inout Int,
        into result: inout [HolidayOffer]
    ) {
        guard !usedIDs.contains(offer.id) else { return }
        let isUrgent = HolidayFiltering.isUrgentLastMinute(offer, todayIso: todayIso)
        if isUrgent && lastMinuteCount >= maxLastMinuteInRecommended { return }
        let hotelKey = normalizedHotelKey(offer)
        guard !seenHotels.contains(hotelKey) else { return }
        let currentCountryCount = countryCounts[offer.country, default: 0]
        guard currentCountryCount < maxPerCountryRecommended else { return }
        seenHotels.insert(hotelKey)
        countryCounts[offer.country] = currentCountryCount + 1
        if isUrgent { lastMinuteCount += 1 }
        result.append(offer)
    }

    private static func compareValueForMoney(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        let leftPpn = pricePerNight(for: lhs)
        let rightPpn = pricePerNight(for: rhs)
        if leftPpn != rightPpn { return leftPpn < rightPpn }
        return HolidayScoring.compareHighestRated(lhs, rhs)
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
        originCityLabel: String,
        filter: HolidayFilterState,
        context: BuildContext
    ) -> [HolidayOfferShelf] {
        var shelves: [HolidayOfferShelf] = []
        var usedIDs: Set<String> = []
        appendNearCriteriaShelf(
            originOffers: originOffers,
            filter: filter,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
        appendOriginRecommendedShelf(
            originOffers: originOffers,
            originCityLabel: originCityLabel,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
        appendNationwideFallbackShelf(
            allFallbackOffers: allFallbackOffers,
            context: context,
            usedIDs: &usedIDs,
            into: &shelves
        )
        return shelves
    }

    private static func appendNearCriteriaShelf(
        originOffers: [HolidayOffer],
        filter: HolidayFilterState,
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        guard let relaxed = relaxedCriteriaOffers(from: originOffers, filter: filter, todayIso: context.todayIso) else {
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
        shelves.append(makeShelf(
            id: "fallback-near",
            title: "Blisko Twoich kryteriów",
            offers: picked,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region
        ))
    }

    private static func appendOriginRecommendedShelf(
        originOffers: [HolidayOffer],
        originCityLabel: String,
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        let topFromOrigin = selectBalancedRecommended(
            from: originOffers,
            todayIso: context.todayIso,
            limit: maximumShelfCards,
            excluding: usedIDs
        )
        guard topFromOrigin.count >= minimumShelfCards else { return }
        usedIDs.formUnion(topFromOrigin.map(\.id))
        let title = originCityLabel == "Wszystkie" ? "Polecane" : "Polecane z \(originCityLabel)"
        shelves.append(makeShelf(
            id: "fallback-origin",
            title: title,
            offers: topFromOrigin,
            showsOriginTag: context.showsOriginTag,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region
        ))
    }

    private static func appendNationwideFallbackShelf(
        allFallbackOffers: [HolidayOffer],
        context: BuildContext,
        usedIDs: inout Set<String>,
        into shelves: inout [HolidayOfferShelf]
    ) {
        guard shelves.isEmpty, !allFallbackOffers.isEmpty else { return }
        let nationwide = selectBalancedRecommended(
            from: allFallbackOffers,
            todayIso: context.todayIso,
            limit: maximumShelfCards,
            excluding: usedIDs
        )
        guard nationwide.count >= minimumShelfCards else { return }
        shelves.append(makeShelf(
            id: "fallback-poland",
            title: "Najlepsze okazje (PL, Berlin, Praga)",
            offers: nationwide,
            showsOriginTag: true,
            originCityByCode: context.originCityByCode,
            todayIso: context.todayIso,
            referenceYear: context.referenceYear,
            region: context.region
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
