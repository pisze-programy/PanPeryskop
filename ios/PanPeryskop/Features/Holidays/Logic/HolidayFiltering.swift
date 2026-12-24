import Foundation

enum HolidayResolvedCornerBadge: Equatable, Hashable, Sendable {
    case drop(percent: Int)
    case top10
    case lastMinuteUrgent

    var accessibilityLabel: String {
        switch self {
        case .drop(let percent): return "Obniżka \(percent) procent"
        case .top10: return "Wyróżniona oferta"
        case .lastMinuteUrgent: return "Wylot wkrótce"
        }
    }
}

enum HolidayFiltering: Sendable {
    static let minimumDealsForChip = 3
    static let urgentDepartureDays = 14
    static let lastMinuteHorizonDays = 30
    private static let cancellationCheckStride = 256

    static func dealsCount(in offers: [HolidayOffer]) -> Int {
        offers.reduce(0) { count, offer in
            isDealOffer(offer) ? count + 1 : count
        }
    }

    private static func isDealOffer(_ offer: HolidayOffer) -> Bool {
        offer.hasVerifiedDiscount || (offer.browseCapabilities?.hasDealSignal ?? false)
    }

    static func showsDealsChip(in offers: [HolidayOffer]) -> Bool {
        dealsCount(in: offers) >= minimumDealsForChip
    }

    static func filterAndSort(
        _ offers: [HolidayOffer],
        state: HolidayFilterState,
        todayIso: String
    ) -> [HolidayOffer] {
        let queryTokens = normalizedQueryTokens(state.trimmedQuery)
        let filtered = offers.filter { offer in
            matchesOffer(offer, state: state, queryTokens: queryTokens, todayIso: todayIso)
        }
        return sortOffers(filtered, by: state.sort)
    }

    static func countMatching(
        _ offers: [HolidayOffer],
        state: HolidayFilterState,
        todayIso: String
    ) -> Int {
        let tokens = normalizedQueryTokens(state.trimmedQuery)
        return offers.reduce(0) { total, offer in
            matchesOffer(offer, state: state, queryTokens: tokens, todayIso: todayIso) ? total + 1 : total
        }
    }

    static func countMatchingCancellable(
        _ offers: [HolidayOffer],
        state: HolidayFilterState,
        todayIso: String
    ) -> Int? {
        let tokens = normalizedQueryTokens(state.trimmedQuery)
        var total = 0
        var index = 0
        while index < offers.count && !shouldAbortForCancellation(at: index) {
            total += matchesOffer(offers[index], state: state, queryTokens: tokens, todayIso: todayIso) ? 1 : 0
            index += 1
        }
        return Task.isCancelled ? nil : total
    }

    private static func shouldAbortForCancellation(at index: Int) -> Bool {
        index % cancellationCheckStride == 0 && Task.isCancelled
    }

    static func hasMatchingOffer(
        _ offers: [HolidayOffer],
        state: HolidayFilterState,
        todayIso: String
    ) -> Bool {
        let tokens = normalizedQueryTokens(state.trimmedQuery)
        return offers.contains { offer in
            matchesOffer(offer, state: state, queryTokens: tokens, todayIso: todayIso)
        }
    }

    static func matchesWithoutSearch(
        _ offer: HolidayOffer,
        state: HolidayFilterState,
        todayIso: String
    ) -> Bool {
        matchesOffer(offer, state: state, queryTokens: [], todayIso: todayIso)
    }

    static func isDepartingOnOrAfterToday(_ offer: HolidayOffer, todayIso: String) -> Bool {
        todayIso.isEmpty || offer.departureDate >= todayIso
    }

    static func activeOffers(_ offers: [HolidayOffer], todayIso: String) -> [HolidayOffer] {
        guard !todayIso.isEmpty else { return offers }
        return offers.filter { $0.departureDate >= todayIso }
    }

    static func matchesOffer(
        _ offer: HolidayOffer,
        state: HolidayFilterState,
        queryTokens: [String],
        todayIso: String
    ) -> Bool {
        guard isDepartingOnOrAfterToday(offer, todayIso: todayIso) else {
            return false
        }
        if let window = state.dateWindow, !window.matches(departureIso: offer.departureDate, nights: offer.nights) {
            return false
        }
        if !state.countries.isEmpty && !state.countries.contains(offer.country) {
            return false
        }
        if !matchesTripTypes(offer, tripTypes: state.tripTypes, todayIso: todayIso) {
            return false
        }
        if !matchesBoards(offer, boards: state.boards) {
            return false
        }
        if let minStars = state.minStars, !minStars.matches(offer.stars) {
            return false
        }
        if let minRating = state.minRating, !minRating.matches(offer) {
            return false
        }
        if !matchesNights(offer, buckets: state.nightsBuckets) {
            return false
        }
        if let maxPrice = state.maxPricePLN, offer.pricePerPerson > maxPrice {
            return false
        }
        if !queryTokens.isEmpty && !matchesSearch(offer, queryTokens: queryTokens) {
            return false
        }
        return true
    }

    static func matchesSearch(_ offer: HolidayOffer, query: String) -> Bool {
        let tokens = normalizedQueryTokens(query)
        guard !tokens.isEmpty else { return true }
        return matchesSearch(offer, queryTokens: tokens)
    }

    static func resolveCornerBadge(
        for offer: HolidayOffer,
        todayIso: String
    ) -> HolidayResolvedCornerBadge? {
        if offer.hasVerifiedDiscount, let percent = offer.discountPercent {
            return .drop(percent: percent)
        }
        if offer.tagFlags.contains(.top10) {
            return .top10
        }
        if isUrgentLastMinute(offer, todayIso: todayIso) {
            return .lastMinuteUrgent
        }
        return nil
    }

    static func isUrgentLastMinute(_ offer: HolidayOffer, todayIso: String) -> Bool {
        guard offer.tagFlags.contains(.lastMinute) || offer.signalFlags.contains(.lastMinute) else {
            return false
        }
        guard let days = HolidayFormatters.daysBetween(fromIso: todayIso, toIso: offer.departureDate) else {
            return false
        }
        return (0...urgentDepartureDays).contains(days)
    }

    static func countMatching(
        _ offers: [HolidayOffer],
        applying mutate: (inout HolidayFilterState) -> Void,
        from base: HolidayFilterState,
        todayIso: String
    ) -> Int {
        var next = base
        mutate(&next)
        return countMatching(offers, state: next, todayIso: todayIso)
    }

    static func sortOffers(_ offers: [HolidayOffer], by option: HolidaySortOption) -> [HolidayOffer] {
        offers.sorted { lhs, rhs in
            compareOffers(lhs, rhs, by: option)
        }
    }

    static func deduplicateMultiOriginOffers(_ offers: [HolidayOffer]) -> [HolidayOffer] {
        var bestByKey: [String: HolidayOffer] = [:]
        bestByKey.reserveCapacity(offers.count)
        for offer in offers {
            let key = multiOriginDedupKey(for: offer)
            bestByKey[key] = preferredDuplicate(existing: bestByKey[key], candidate: offer)
        }
        return Array(bestByKey.values)
    }

    private static func multiOriginDedupKey(for offer: HolidayOffer) -> String {
        let foldedHotel = PolishFuzzyMatcher.normalize(offer.hotelName)
        let boardKey = offer.isAllInclusive24h ? "all_inclusive_24h" : offer.boardGroup.rawValue
        return "\(offer.country)|\(foldedHotel)|\(offer.departureDate)|\(offer.nights)|\(boardKey)"
    }

    private static func preferredDuplicate(existing: HolidayOffer?, candidate: HolidayOffer) -> HolidayOffer {
        guard let existing else { return candidate }
        let winner = selectCheaperDuplicate(existing: existing, candidate: candidate)
        let loser = winner.id == existing.id ? candidate : existing
        return winner.withMergedBrowseCapabilities(loser.browseCapabilities)
    }

    private static func selectCheaperDuplicate(existing: HolidayOffer, candidate: HolidayOffer) -> HolidayOffer {
        if candidate.pricePerPerson != existing.pricePerPerson {
            return candidate.pricePerPerson < existing.pricePerPerson ? candidate : existing
        }
        if candidate.score != existing.score {
            return candidate.score > existing.score ? candidate : existing
        }
        return candidate.id < existing.id ? candidate : existing
    }

    private static func matchesTripTypes(
        _ offer: HolidayOffer,
        tripTypes: Set<HolidayTripTypeFilter>,
        todayIso: String
    ) -> Bool {
        guard !tripTypes.isEmpty else { return true }
        return tripTypes.contains { matchesTripType(offer, type: $0, todayIso: todayIso) }
    }

    static func matchesTripType(
        _ offer: HolidayOffer,
        type: HolidayTripTypeFilter,
        todayIso: String? = nil
    ) -> Bool {
        switch type {
        case .deals:
            return isDealOffer(offer)
        case .lastMinute:
            return matchesLastMinute(offer, todayIso: todayIso)
        case .firstMinute:
            return offer.tagFlags.contains(.firstMinute)
                || offer.signalFlags.contains(.firstMinute)
                || (offer.browseCapabilities?.hasFirstMinute ?? false)
        case .cityBreak:
            return offer.tagFlags.contains(.cityBreak)
        case .exotic:
            return offer.tagFlags.contains(.exotic) || HolidayCatalog.isExoticCountry(offer.country)
        case .roundTrip:
            return offer.isRoundTrip
        }
    }

    private static func matchesLastMinute(_ offer: HolidayOffer, todayIso: String?) -> Bool {
        if offer.tagFlags.contains(.lastMinute) || offer.signalFlags.contains(.lastMinute) {
            return true
        }
        if offer.browseCapabilities?.hasLastMinute == true {
            return true
        }
        guard let todayIso,
              let days = HolidayFormatters.daysBetween(fromIso: todayIso, toIso: offer.departureDate)
        else {
            return false
        }
        return (0...lastMinuteHorizonDays).contains(days)
    }

    private static func matchesBoards(_ offer: HolidayOffer, boards: Set<HolidayBoardFilter>) -> Bool {
        guard !boards.isEmpty else { return true }
        return boards.contains { $0.matches(offer) }
    }

    private static func matchesNights(_ offer: HolidayOffer, buckets: Set<HolidayNightsBucket>) -> Bool {
        guard !buckets.isEmpty else { return true }
        return buckets.contains { $0.matches(offer) }
    }

    private static func normalizedQueryTokens(_ query: String) -> [String] {
        PolishFuzzyMatcher.tokenize(query)
    }

    private static func matchesSearch(_ offer: HolidayOffer, queryTokens: [String]) -> Bool {
        let haystack = searchableText(for: offer)
        let haystackTokens = PolishFuzzyMatcher.tokenize(haystack)
        return queryTokens.allSatisfy { token in
            matchesToken(token, haystack: haystack, haystackTokens: haystackTokens)
        }
    }

    private static func searchableText(for offer: HolidayOffer) -> String {
        let raw = "\(offer.hotelName) \(offer.country) \(offer.region) \(offer.operatorName)"
        return PolishFuzzyMatcher.normalize(raw)
    }

    private static func matchesToken(
        _ token: String,
        haystack: String,
        haystackTokens: [String]
    ) -> Bool {
        if haystack.contains(token) { return true }
        guard token.count >= 4 else { return false }
        let maxDist = token.count >= 6 ? 2 : 1
        return haystackTokens.contains { candidate in
            PolishFuzzyMatcher.optimalStringAlignmentDistance(token, candidate, maxDistance: maxDist) <= maxDist
        }
    }

    private static func compareOffers(
        _ lhs: HolidayOffer,
        _ rhs: HolidayOffer,
        by option: HolidaySortOption
    ) -> Bool {
        switch option {
        case .recommended:
            return HolidayScoring.compareRecommended(lhs, rhs)
        case .cheapest:
            return compareCheapest(lhs, rhs)
        case .highestRated:
            return HolidayScoring.compareHighestRated(lhs, rhs)
        case .earliestDeparture:
            return compareEarliestDeparture(lhs, rhs)
        case .biggestDiscount:
            return compareBiggestDiscount(lhs, rhs)
        }
    }

    private static func compareCheapest(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        return lhs.id < rhs.id
    }

    private static func compareEarliestDeparture(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        if lhs.departureDate != rhs.departureDate { return lhs.departureDate < rhs.departureDate }
        return compareCheapest(lhs, rhs)
    }

    private static func compareBiggestDiscount(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        let leftDiscount = lhs.hasVerifiedDiscount ? (lhs.discountPercent ?? 0) : 0
        let rightDiscount = rhs.hasVerifiedDiscount ? (rhs.discountPercent ?? 0) : 0
        if leftDiscount != rightDiscount { return leftDiscount > rightDiscount }
        return HolidayScoring.compareRecommended(lhs, rhs)
    }
}
