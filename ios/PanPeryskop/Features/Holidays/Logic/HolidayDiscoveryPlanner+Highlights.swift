import Foundation

extension HolidayDiscoveryPlanner {
    private static let highlightBucketSize = 12
    private static let highlightLargeBucketThreshold = 10
    private static let highlightSmallBucketCap = 1
    private static let highlightLargeBucketCap = 2
    private static let highlightViewportRows = 4
    private static let highlightViewportCap = 1
    private static let highlightMinimumIndexDistance = 4
    private static let highlightMinimumRows = 3
    private static let highlightShareDivisor = 5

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

    static func maxBanners(for totalRows: Int) -> Int {
        if totalRows < 24 { return 0 }
        if totalRows < 60 { return 1 }
        if totalRows < 180 { return 2 }
        if totalRows < 800 { return 3 }
        return 4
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

    static func buildInterleavedModules(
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

    static func isHighQualityStandard(_ offer: HolidayOffer) -> Bool {
        guard offer.stars >= 4, let bayesian = HolidayScoring.bayesianRating(for: offer) else {
            return false
        }
        return bayesian >= HolidayScoring.minimumHighQualityBayesianRating
    }

    static func normalizedHotelKey(_ offer: HolidayOffer) -> String {
        let folded = PolishFuzzyMatcher.normalize(offer.hotelName)
        return "\(offer.country)|\(folded)"
    }

    static func bannerOfferID(_ module: HolidayDiscoveryModule) -> String? {
        guard case .heroBanner(let banner) = module else { return nil }
        return banner.offer.id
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
        let cap = bucketCap(for: end - start)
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
}
