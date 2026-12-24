import Foundation

extension HolidayDiscoveryPlanner {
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

    static func buildDiscoveryShelves(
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

    static func interleaveShelvesAndBanners(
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
            filtered.filter { $0.tagFlags.contains(.exotic) || HolidayCatalog.isExoticCountry($0.country) },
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
}
