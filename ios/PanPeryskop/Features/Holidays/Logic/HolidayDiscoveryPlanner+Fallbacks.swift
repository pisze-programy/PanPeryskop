import Foundation

extension HolidayDiscoveryPlanner {
    static func mergedFallbackOriginOffers(
        primary: [HolidayOffer],
        secondary: [HolidayOffer]
    ) -> [HolidayOffer] {
        guard !secondary.isEmpty else { return primary }
        guard !primary.isEmpty else { return secondary }
        var seen = Set(primary.map(\.id))
        var merged = primary
        merged.reserveCapacity(primary.count + secondary.count)
        for offer in secondary where seen.insert(offer.id).inserted {
            merged.append(offer)
        }
        return merged
    }

    static func buildEmptyFallbackShelves(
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
