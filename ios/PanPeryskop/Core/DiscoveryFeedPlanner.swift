import Foundation

enum DiscoveryFeedModule: Identifiable, Sendable, Equatable {
    case shelf(id: String, title: String, items: [LocalSearchItem])
    case banner(
        id: String,
        item: LocalSearchItem,
        badgeLabel: String,
        badgeSymbol: String,
        badgeKind: EventSignalBadge
    )

    var id: String {
        switch self {
        case .shelf(let id, _, _): return id
        case .banner(let id, _, _, _, _): return id
        }
    }

    var isBanner: Bool {
        if case .banner = self { return true }
        return false
    }

    var bannerItemID: String? {
        guard case .banner(_, let item, _, _, _) = self else { return nil }
        return item.id
    }
}

struct DiscoveryFeedInsertion: Sendable, Hashable {
    let sectionIndex: Int
    let afterRowIndex: Int?
}

struct DiscoveryFeedPlan: Sendable, Equatable {
    let modules: [DiscoveryFeedModule]
    let insertions: [DiscoveryFeedInsertion: [DiscoveryFeedModule]]

    static let empty = DiscoveryFeedPlan(modules: [], insertions: [:])

    var bannerIDs: [String] {
        modules.compactMap(\.bannerItemID)
    }

    func inlineModules(sectionIndex: Int, rowIndex: Int) -> [DiscoveryFeedModule] {
        insertions[DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: rowIndex)] ?? []
    }

    func trailingModules(afterSectionIndex sectionIndex: Int) -> [DiscoveryFeedModule] {
        insertions[DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: nil)] ?? []
    }
}

struct DiscoveryDedupeState: Sendable {
    var usedIDs: Set<String> = []
    var usedTitleStems: Set<String> = []

    func contains(_ item: LocalSearchItem) -> Bool {
        if usedIDs.contains(item.id) { return true }
        let stem = DiscoveryFeedPlanner.titleStem(for: item)
        return !stem.isEmpty && usedTitleStems.contains(stem)
    }

    mutating func insert(_ item: LocalSearchItem) {
        usedIDs.insert(item.id)
        let stem = DiscoveryFeedPlanner.titleStem(for: item)
        guard !stem.isEmpty else { return }
        usedTitleStems.insert(stem)
    }

    mutating func insertAll(_ items: [LocalSearchItem]) {
        for item in items {
            insert(item)
        }
    }
}

enum DiscoveryFeedPlanner: Sendable {
    static let minimumShelfCards = 3
    static let maximumShelfCards = 12
    static let firstModuleRow = 10
    static let recurringModuleStride = 12
    static let boundarySnapTolerance = 2
    static let minimumTrailingRows = 4
    static let cinemaTagId = "filmy"

    static let photoShelfCategories: [(id: String, label: String)] = [
        ("muzyka", "Muzyka"),
        ("komedia", "Komedia"),
        ("teatr", "Teatr"),
        ("inne", "Inne"),
        ("meetup", "Meetup"),
    ]

    private static let photoCategoryOrder: [String: Int] = Dictionary(
        uniqueKeysWithValues: photoShelfCategories.enumerated().map { ($0.element.id, $0.offset) }
    )
    private static let photoCategoryLabels: [String: String] = Dictionary(
        uniqueKeysWithValues: photoShelfCategories.map { ($0.id, $0.label) }
    )
    private static let nativeLandscapeSources: Set<String> = ["ticketmaster", "ebilet", "meetup"]
    private static let titleStemMaxLength = 32
    private static let maxPerTagWhenDiverse = 4
    private static let diverseCategoryThreshold = 3
    private static let maxUntaggedInMix = 1
    private static let strictVenueCap = 2
    private static let relaxedVenueCap = 4
    private static let bannerHorizonDays = 120
    private static let bannerNearBoost: Double = 8
    private static let bannerLandscapeBoost: Double = 6
    private static let bannerGoingBoost: Double = 3
    private static let bannerMaxPerVenue = 1
    private static let bannerMaxPerTag = 2
    private static let freshWindowSeconds: TimeInterval = 72 * 3_600
    private static let recentWindowSeconds: TimeInterval = 14 * 86_400
    private static let futureSkewSeconds: TimeInterval = 60
    private static let unknownSortTime = "99:99"
    private static let genericBannerPrefixes = [
        "nowy program",
        "w programie",
        "support:",
        "support ",
    ]
    private static let leadingQuoteCharacters: Set<Character> = ["\"", "„", "”", "«", "»"]

    private struct MixPickState {
        var selected: [LocalSearchItem] = []
        var tagCounts: [String: Int] = [:]
        var venueCounts: [String: Int] = [:]
        var untaggedCount = 0
        var dedupe: DiscoveryDedupeState
    }

    private struct BannerPickState {
        var selected: [LocalSearchItem] = []
        var venueCounts: [String: Int] = [:]
        var tagCounts: [String: Int] = [:]
        var dedupe: DiscoveryDedupeState
    }

    private struct BannerCandidate {
        let item: LocalSearchItem
        let score: Double
        let primaryTag: String?
        let venueKey: String
    }

    private struct PlacementCursor {
        var lastPlacedCumulative = 0
        var target = firstModuleRow
        var insertions: [DiscoveryFeedInsertion: [DiscoveryFeedModule]] = [:]
    }

    static func plan(
        items: [LocalSearchItem],
        sectionCounts: [Int],
        isSearchPresented: Bool,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = [],
        maxDayOffset: Int = AppConstants.localEventsHorizonDays - 1,
        hasMorePages: Bool = false,
        now: Date = Date()
    ) -> DiscoveryFeedPlan {
        guard shouldShowModules(
            isSearchPresented: isSearchPresented,
            dayRange: dayRange,
            filterTagIds: filterTagIds,
            visibleTagIds: visibleTagIds
        ) else {
            return .empty
        }
        let modules = selectModules(
            items: items,
            dayRange: dayRange,
            filterTagIds: filterTagIds,
            visibleTagIds: visibleTagIds,
            maxDayOffset: maxDayOffset,
            now: now
        )
        let insertions = placeModules(modules, sectionCounts: sectionCounts, hasMorePages: hasMorePages)
        return DiscoveryFeedPlan(modules: modules, insertions: insertions)
    }

    static func shouldShowModules(
        isSearchPresented: Bool,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        guard !isSearchPresented else { return false }
        guard !isNarrowDayRange(dayRange) else { return false }
        return !isCinemaOnlyFilter(filterTagIds, visibleTagIds: visibleTagIds)
    }

    static func isNarrowDayRange(_ range: DayRange) -> Bool {
        guard let endOffset = range.endOffset else { return false }
        let inclusiveSpan = max(0, endOffset - range.startOffset) + 1
        return inclusiveSpan <= 2
    }

    static func isCinemaOnlyFilter(
        _ filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        if let filterTagIds {
            return filterTagIds == [cinemaTagId]
        }
        return visibleTagIds == [cinemaTagId]
    }

    static func selectModules(
        items: [LocalSearchItem],
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = [],
        maxDayOffset: Int = AppConstants.localEventsHorizonDays - 1,
        now: Date = Date()
    ) -> [DiscoveryFeedModule] {
        let window = dayRangeWindow(dayRange, maxDayOffset: maxDayOffset, now: now)
        return selectModules(
            items: items,
            fromIso: window.fromIso,
            toIso: window.toIso,
            todayIso: window.todayIso,
            filterTagIds: filterTagIds,
            visibleTagIds: visibleTagIds,
            now: now
        )
    }

    static func selectModules(
        items: [LocalSearchItem],
        fromIso: String,
        toIso: String?,
        todayIso: String,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = [],
        now: Date = Date()
    ) -> [DiscoveryFeedModule] {
        let nonCinemaFilter = activeNonCinemaFilter(filterTagIds)
        if filterTagIds != nil, nonCinemaFilter?.isEmpty == true {
            return []
        }
        let eligibleAll = items.filter {
            isEligibleBase($0, fromIso: fromIso, toIso: toIso, todayIso: todayIso, tagFilter: nonCinemaFilter, now: now)
        }
        let photoEligible = eligibleAll.filter { hasRealImage($0.th) }
        guard !photoEligible.isEmpty else { return [] }

        let activePhotoTags = resolvedActivePhotoTags(filterTagIds: nonCinemaFilter, visibleTagIds: visibleTagIds)
        let allowUntagged = nonCinemaFilter == nil
        var dedupe = DiscoveryDedupeState()

        let mix = buildMixModule(
            from: photoEligible,
            allowedTags: activePhotoTags,
            allowUntagged: allowUntagged,
            id: "shelf-mix",
            title: "Polecane",
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        let bannerLimit = maxBanners(for: eligibleAll.count)
        let banners = buildBannerModules(
            from: photoEligible,
            limit: bannerLimit,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        let newest = buildNewestModule(
            from: photoEligible,
            id: "shelf-newest",
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        let categoryModules = buildCategoryOrTourModules(
            from: photoEligible,
            nonCinemaFilter: nonCinemaFilter,
            visibleTagIds: visibleTagIds,
            activePhotoTags: activePhotoTags,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        return interleaveModules(mix: mix, newest: newest, categories: categoryModules, banners: banners)
    }

    static func placeModules(
        _ modules: [DiscoveryFeedModule],
        sectionCounts: [Int],
        hasMorePages: Bool = false
    ) -> [DiscoveryFeedInsertion: [DiscoveryFeedModule]] {
        guard !modules.isEmpty, !sectionCounts.isEmpty else { return [:] }
        let normalizedCounts = sectionCounts.map { max(0, $0) }
        let sectionEnds = cumulativeEnds(for: normalizedCounts)
        let totalRows = sectionEnds.last ?? 0
        guard totalRows >= firstModuleRow + minimumTrailingRows - boundarySnapTolerance else { return [:] }

        var cursor = PlacementCursor()
        var index = 0
        while index < modules.count && placeSingleModule(
            modules[index],
            sectionCounts: normalizedCounts,
            sectionEnds: sectionEnds,
            totalRows: totalRows,
            hasMorePages: hasMorePages,
            cursor: &cursor
        ) {
            index += 1
        }
        return cursor.insertions
    }

    static func maxBanners(for eligibleNonCinemaCount: Int) -> Int {
        if eligibleNonCinemaCount < 24 { return 0 }
        if eligibleNonCinemaCount < 60 { return 1 }
        if eligibleNonCinemaCount < 180 { return 2 }
        if eligibleNonCinemaCount < 800 { return 3 }
        return 4
    }

    static func resolveBannerBadge(
        for item: LocalSearchItem
    ) -> (label: String, symbol: String, kind: EventSignalBadge) {
        if item.sc >= 2 || (item.fl & EventSignalBadge.popularFlag) != 0 {
            return ("Popularne", "flame.fill", .popular)
        }
        if (item.fl & EventSignalBadge.festivalFlag) != 0 {
            return ("Festiwal", "sparkles", .featured)
        }
        if (item.fl & EventSignalBadge.promotedFlag) != 0 || item.rk >= EventSignalBadge.featuredRankThreshold {
            return ("Polecane", "sparkles", .featured)
        }
        if (item.fl & EventSignalBadge.tourFlag) != 0 {
            return ("W trasie", "ticket.fill", .featured)
        }
        return ("Nowe", "sparkle", .new)
    }

    static func hasRealImage(_ rawThumb: String?) -> Bool {
        guard let trimmed = rawThumb?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return false
        }
        let lower = trimmed.lowercased()
        if lower.contains("/media/posts/defaults/") { return false }
        if lower.contains("/defaults/") || lower.hasPrefix("defaults/") { return false }
        return lower.hasPrefix("http://") || lower.hasPrefix("https://") || lower.hasPrefix("/")
    }

    static func isEventimImage(_ item: LocalSearchItem) -> Bool {
        let source = item.s?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        if source == "eventim" { return true }
        let thumb = item.th?.lowercased() ?? ""
        return thumb.contains("productserve.com")
    }

    static func isBaseArtistImage(_ rawThumb: String?) -> Bool {
        guard let rawThumb else { return false }
        return rawThumb.lowercased().contains("/img/baza/")
    }

    static func isCinema(_ item: LocalSearchItem) -> Bool {
        if EventSignalBadge.isCinemaSource(item.s) { return true }
        guard !item.tg.isEmpty else { return false }
        return item.tg.allSatisfy { $0 == cinemaTagId }
    }

    static func hasGenericBannerPrefix(_ title: String) -> Bool {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = trimmed.first else { return true }
        if leadingQuoteCharacters.contains(first) { return true }
        let normalized = PolishFuzzyMatcher.normalize(trimmed)
        return genericBannerPrefixes.contains { normalized.hasPrefix($0) }
    }

    static func titleStem(for item: LocalSearchItem) -> String {
        let title = PolishFuzzyMatcher.splitEventDescription(item.ds).title
        let joined = PolishFuzzyMatcher.tokenize(title).joined(separator: " ")
        return String(joined.prefix(titleStemMaxLength)).trimmingCharacters(in: .whitespaces)
    }

    static func normalizedVenueKey(for item: LocalSearchItem) -> String {
        let raw = rawVenueSegment(for: item)
        guard !raw.isEmpty else { return "" }
        return PolishFuzzyMatcher.tokenize(raw).joined(separator: " ")
    }

    static func rawVenueSegment(for item: LocalSearchItem) -> String {
        if let extra = item.lu?.trimmingCharacters(in: .whitespacesAndNewlines), !extra.isEmpty {
            return primaryCommaSegment(extra)
        }
        guard let parsed = PolishFuzzyMatcher.splitEventDescription(item.ds).venue else { return "" }
        return primaryCommaSegment(parsed)
    }

    static func earliestLiveShowtimeOrSentinel(
        for item: LocalSearchItem,
        todayIso: String,
        now: Date
    ) -> String {
        let times = item.liveShowtimes(todayIso: todayIso, now: now)
        let valid = times.compactMap(paddedKnownShowtime)
        return valid.min() ?? unknownSortTime
    }

    static func sortChronologically(
        _ items: [LocalSearchItem],
        todayIso: String,
        now: Date
    ) -> [LocalSearchItem] {
        items
            .map { (item: $0, time: earliestLiveShowtimeOrSentinel(for: $0, todayIso: todayIso, now: now)) }
            .sorted { lhs, rhs in
                if lhs.item.d != rhs.item.d { return lhs.item.d < rhs.item.d }
                if lhs.time != rhs.time { return lhs.time < rhs.time }
                return lhs.item.id < rhs.item.id
            }
            .map(\.item)
    }

    static func selectMixItems(
        from candidates: [LocalSearchItem],
        allowedTags: [String],
        allowUntagged: Bool,
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [LocalSearchItem] {
        let unused = candidates.filter { !dedupe.contains($0) }
        guard unused.count >= minimumShelfCards else { return [] }

        let allBuckets = buildCategoryBuckets(from: unused, allowedTags: allowedTags)
        let signaledBuckets = buildCategoryBuckets(from: unused.filter(hasAnySignal), allowedTags: allowedTags)
        let orderedAllTags = orderBucketTags(allBuckets, allowedTags: allowedTags)
        let orderedSignaledTags = orderBucketTags(signaledBuckets, allowedTags: allowedTags)
        let tagCap = orderedAllTags.count >= diverseCategoryThreshold ? maxPerTagWhenDiverse : maximumShelfCards
        let untaggedSignaled = allowUntagged ? sortedUntagged(from: unused.filter(hasAnySignal)) : []
        let untaggedAll = allowUntagged ? sortedUntagged(from: unused) : []

        var state = MixPickState(dedupe: dedupe)
        runMixRoundRobin(buckets: signaledBuckets, orderedTags: orderedSignaledTags, tagCap: tagCap, venueCap: strictVenueCap, state: &state)
        runMixRoundRobin(buckets: signaledBuckets, orderedTags: orderedSignaledTags, tagCap: tagCap, venueCap: relaxedVenueCap, state: &state)
        runMixRoundRobin(buckets: allBuckets, orderedTags: orderedAllTags, tagCap: tagCap, venueCap: strictVenueCap, state: &state)
        runMixRoundRobin(buckets: allBuckets, orderedTags: orderedAllTags, tagCap: tagCap, venueCap: relaxedVenueCap, state: &state)
        appendUntaggedIfNeeded(untaggedSignaled, venueCap: strictVenueCap, state: &state)
        appendUntaggedIfNeeded(untaggedAll, venueCap: relaxedVenueCap, state: &state)

        guard state.selected.count >= minimumShelfCards else { return [] }
        dedupe = state.dedupe
        return sortChronologically(state.selected, todayIso: todayIso, now: now)
    }

    static func selectNewestShelf(
        from candidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> (title: String, items: [LocalSearchItem])? {
        let nowSec = now.timeIntervalSince1970
        let unused = candidates.filter { !dedupe.contains($0) }
        let fresh = unused
            .filter { isFresh($0.fs, nowSec: nowSec) }
            .sorted(by: compareByRecency)
        let recent = unused
            .filter { isRecentTopUp($0.fs, nowSec: nowSec) }
            .sorted(by: compareByRecency)
        guard fresh.count + recent.count >= minimumShelfCards else { return nil }

        var localDedupe = dedupe
        var venueCounts: [String: Int] = [:]
        var selected: [LocalSearchItem] = []
        var freshCount = 0

        appendDiverseItems(fresh, venueCap: strictVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &freshCount)
        appendDiverseItems(fresh, venueCap: relaxedVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &freshCount)
        var recentCount = 0
        appendDiverseItems(recent, venueCap: strictVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &recentCount)
        appendDiverseItems(recent, venueCap: relaxedVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &recentCount)

        guard selected.count >= minimumShelfCards else { return nil }
        dedupe = localDedupe
        let title = freshCount * 2 >= selected.count ? "Nowe" : "Ostatnio dodane"
        return (title, sortChronologically(selected, todayIso: todayIso, now: now))
    }

    static func selectRankedShelfItems(
        from candidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [LocalSearchItem] {
        let sorted = candidates
            .filter { !dedupe.contains($0) }
            .sorted(by: compareByRankThenSoonest)
        guard sorted.count >= minimumShelfCards else { return [] }

        var localDedupe = dedupe
        var venueCounts: [String: Int] = [:]
        var selected: [LocalSearchItem] = []
        var ignoredCount = 0
        appendDiverseItems(sorted, venueCap: strictVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &ignoredCount)
        appendDiverseItems(sorted, venueCap: relaxedVenueCap, dedupe: &localDedupe, venueCounts: &venueCounts, selected: &selected, counter: &ignoredCount)

        guard selected.count >= minimumShelfCards else { return [] }
        dedupe = localDedupe
        return sortChronologically(selected, todayIso: todayIso, now: now)
    }

    static func categoryLabel(for tagId: String) -> String {
        photoCategoryLabels[tagId] ?? tagId.capitalized
    }

    static func orderedCategoryTagsByCount(
        _ tags: [String],
        in candidates: [LocalSearchItem]
    ) -> [String] {
        let counts = Dictionary(uniqueKeysWithValues: tags.map { tag in
            (tag, candidates.reduce(0) { $0 + ($1.tg.contains(tag) ? 1 : 0) })
        })
        return tags.sorted { lhs, rhs in
            let leftCount = counts[lhs, default: 0]
            let rightCount = counts[rhs, default: 0]
            if leftCount != rightCount { return leftCount > rightCount }
            return (photoCategoryOrder[lhs] ?? 99) < (photoCategoryOrder[rhs] ?? 99)
        }
    }

    private static func buildMixModule(
        from candidates: [LocalSearchItem],
        allowedTags: [String],
        allowUntagged: Bool,
        id: String,
        title: String,
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryFeedModule? {
        let items = selectMixItems(
            from: candidates,
            allowedTags: allowedTags,
            allowUntagged: allowUntagged,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        guard items.count >= minimumShelfCards else { return nil }
        return .shelf(id: id, title: title, items: items)
    }

    private static func buildNewestModule(
        from candidates: [LocalSearchItem],
        id: String,
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryFeedModule? {
        guard let result = selectNewestShelf(from: candidates, dedupe: &dedupe, todayIso: todayIso, now: now) else {
            return nil
        }
        return .shelf(id: id, title: result.title, items: result.items)
    }

    private static func buildBannerModules(
        from candidates: [LocalSearchItem],
        limit: Int,
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [DiscoveryFeedModule] {
        guard limit > 0 else { return [] }
        let horizon120Iso = isoDay(offset: bannerHorizonDays, from: now)
        let scored = candidates
            .compactMap { makeBannerCandidate($0, horizon120Iso: horizon120Iso, dedupe: dedupe) }
            .sorted(by: compareBannerCandidates)

        var state = BannerPickState(dedupe: dedupe)
        for candidate in scored {
            tryAcceptBanner(candidate, limit: limit, state: &state)
        }
        guard !state.selected.isEmpty else { return [] }
        dedupe = state.dedupe
        let chronological = sortChronologically(state.selected, todayIso: todayIso, now: now)
        return chronological.map(makeBannerModule)
    }

    private static func makeBannerCandidate(
        _ item: LocalSearchItem,
        horizon120Iso: String,
        dedupe: DiscoveryDedupeState
    ) -> BannerCandidate? {
        guard !dedupe.contains(item) else { return nil }
        guard !isEventimImage(item), hasRealImage(item.th) else { return nil }
        guard hasBannerSignal(item) else { return nil }
        let title = PolishFuzzyMatcher.splitEventDescription(item.ds).title
        guard !hasGenericBannerPrefix(title) else { return nil }
        let score = bannerScore(for: item, horizon120Iso: horizon120Iso)
        return BannerCandidate(
            item: item,
            score: score,
            primaryTag: primaryPhotoTag(for: item),
            venueKey: normalizedVenueKey(for: item)
        )
    }

    private static func hasBannerSignal(_ item: LocalSearchItem) -> Bool {
        item.rk >= EventSignalBadge.featuredRankThreshold
            || item.sc >= 2
            || (item.fl & EventSignalBadge.promotedFlag) != 0
    }

    private static func bannerScore(for item: LocalSearchItem, horizon120Iso: String) -> Double {
        let nearBoost = item.d <= horizon120Iso ? bannerNearBoost : 0
        return finiteRank(item.rk) + nearBoost + sourceAspectBoost(for: item.s)
    }

    private static func sourceAspectBoost(for rawSource: String?) -> Double {
        let source = rawSource?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        if nativeLandscapeSources.contains(source) { return bannerLandscapeBoost }
        if source == "going" { return bannerGoingBoost }
        return 0
    }

    private static func compareBannerCandidates(_ lhs: BannerCandidate, _ rhs: BannerCandidate) -> Bool {
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        if lhs.item.sc != rhs.item.sc { return lhs.item.sc > rhs.item.sc }
        if lhs.item.d != rhs.item.d { return lhs.item.d < rhs.item.d }
        return lhs.item.id < rhs.item.id
    }

    private static func tryAcceptBanner(
        _ candidate: BannerCandidate,
        limit: Int,
        state: inout BannerPickState
    ) {
        guard state.selected.count < limit else { return }
        guard !state.dedupe.contains(candidate.item) else { return }
        guard respectsCap(candidate.venueKey, in: state.venueCounts, cap: bannerMaxPerVenue) else { return }
        guard respectsCap(candidate.primaryTag ?? "", in: state.tagCounts, cap: bannerMaxPerTag) else { return }
        state.dedupe.insert(candidate.item)
        incrementIfNonEmpty(candidate.venueKey, in: &state.venueCounts)
        incrementIfNonEmpty(candidate.primaryTag ?? "", in: &state.tagCounts)
        state.selected.append(candidate.item)
    }

    private static func makeBannerModule(_ item: LocalSearchItem) -> DiscoveryFeedModule {
        let badge = resolveBannerBadge(for: item)
        return .banner(
            id: "banner-\(item.id)",
            item: item,
            badgeLabel: badge.label,
            badgeSymbol: badge.symbol,
            badgeKind: badge.kind
        )
    }

    private static func buildCategoryOrTourModules(
        from candidates: [LocalSearchItem],
        nonCinemaFilter: Set<String>?,
        visibleTagIds: Set<String>,
        activePhotoTags: [String],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [DiscoveryFeedModule] {
        if isSingleNonCinemaCategory(nonCinemaFilter: nonCinemaFilter, visibleTagIds: visibleTagIds) {
            return buildTourModule(from: candidates, dedupe: &dedupe, todayIso: todayIso, now: now).map { [$0] } ?? []
        }
        let ordered = orderedCategoryTagsByCount(activePhotoTags, in: candidates)
        return ordered.compactMap { tag in
            let tagCandidates = candidates.filter { $0.tg.contains(tag) }
            let picked = selectRankedShelfItems(from: tagCandidates, dedupe: &dedupe, todayIso: todayIso, now: now)
            guard picked.count >= minimumShelfCards else { return nil }
            return .shelf(id: "shelf-cat-\(tag)", title: categoryLabel(for: tag), items: picked)
        }
    }

    private static func buildTourModule(
        from candidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryFeedModule? {
        let tourCandidates = candidates.filter { ($0.fl & EventSignalBadge.tourFlag) != 0 }
        let picked = selectRankedShelfItems(from: tourCandidates, dedupe: &dedupe, todayIso: todayIso, now: now)
        guard picked.count >= minimumShelfCards else { return nil }
        return .shelf(id: "shelf-tour", title: "W trasie", items: picked)
    }

    private static func isSingleNonCinemaCategory(
        nonCinemaFilter: Set<String>?,
        visibleTagIds: Set<String>
    ) -> Bool {
        if let nonCinemaFilter {
            return nonCinemaFilter.count == 1
        }
        let visibleNonCinema = visibleTagIds.subtracting([cinemaTagId])
        return visibleNonCinema.count == 1
    }

    private static func interleaveModules(
        mix: DiscoveryFeedModule?,
        newest: DiscoveryFeedModule?,
        categories: [DiscoveryFeedModule],
        banners: [DiscoveryFeedModule]
    ) -> [DiscoveryFeedModule] {
        let desired: [DiscoveryFeedModule?] = [
            mix,
            moduleAt(banners, index: 0),
            newest,
            moduleAt(categories, index: 0),
            moduleAt(banners, index: 1),
            moduleAt(categories, index: 1),
            moduleAt(categories, index: 2),
            moduleAt(banners, index: 2),
            moduleAt(categories, index: 3),
            moduleAt(banners, index: 3),
            moduleAt(categories, index: 4),
        ]
        var output: [DiscoveryFeedModule] = []
        var deferredBanners: [DiscoveryFeedModule] = []
        for entry in desired.compactMap({ $0 }) {
            appendInterleaved(entry, into: &output, deferredBanners: &deferredBanners)
        }
        if output.isEmpty, let firstBanner = deferredBanners.first {
            return [firstBanner]
        }
        return output
    }

    private static func appendInterleaved(
        _ module: DiscoveryFeedModule,
        into output: inout [DiscoveryFeedModule],
        deferredBanners: inout [DiscoveryFeedModule]
    ) {
        if module.isBanner {
            appendBannerInterleaved(module, into: &output, deferredBanners: &deferredBanners)
            return
        }
        output.append(module)
        guard !deferredBanners.isEmpty else { return }
        output.append(deferredBanners.removeFirst())
    }

    private static func appendBannerInterleaved(
        _ banner: DiscoveryFeedModule,
        into output: inout [DiscoveryFeedModule],
        deferredBanners: inout [DiscoveryFeedModule]
    ) {
        guard let last = output.last, !last.isBanner else {
            deferredBanners.append(banner)
            return
        }
        output.append(banner)
    }

    private static func moduleAt(_ list: [DiscoveryFeedModule], index: Int) -> DiscoveryFeedModule? {
        guard list.indices.contains(index) else { return nil }
        return list[index]
    }

    private static func placeSingleModule(
        _ module: DiscoveryFeedModule,
        sectionCounts: [Int],
        sectionEnds: [Int],
        totalRows: Int,
        hasMorePages: Bool,
        cursor: inout PlacementCursor
    ) -> Bool {
        let maxSafeCumulative = totalRows - minimumTrailingRows
        if hasMorePages && cursor.target + boundarySnapTolerance > maxSafeCumulative {
            return false
        }
        if let snap = nearestBoundarySnap(
            target: cursor.target,
            afterCumulative: cursor.lastPlacedCumulative,
            sectionEnds: sectionEnds
        ) {
            return commitBoundarySnap(snap, module: module, maxSafeCumulative: maxSafeCumulative, cursor: &cursor)
        }
        return commitInlineSlot(
            module: module,
            sectionCounts: sectionCounts,
            sectionEnds: sectionEnds,
            totalRows: totalRows,
            cursor: &cursor
        )
    }

    private static func commitBoundarySnap(
        _ snap: (sectionIndex: Int, cumulative: Int),
        module: DiscoveryFeedModule,
        maxSafeCumulative: Int,
        cursor: inout PlacementCursor
    ) -> Bool {
        guard snap.cumulative <= maxSafeCumulative else { return false }
        let slot = DiscoveryFeedInsertion(sectionIndex: snap.sectionIndex, afterRowIndex: nil)
        cursor.insertions[slot, default: []].append(module)
        cursor.lastPlacedCumulative = snap.cumulative
        cursor.target = snap.cumulative + recurringModuleStride
        return true
    }

    private static func commitInlineSlot(
        module: DiscoveryFeedModule,
        sectionCounts: [Int],
        sectionEnds: [Int],
        totalRows: Int,
        cursor: inout PlacementCursor
    ) -> Bool {
        guard let inline = inlineSlot(
            target: cursor.target,
            sectionCounts: sectionCounts,
            sectionEnds: sectionEnds,
            totalRows: totalRows
        ) else {
            return false
        }
        cursor.insertions[inline.slot, default: []].append(module)
        cursor.lastPlacedCumulative = inline.cumulative
        cursor.target = inline.cumulative + recurringModuleStride
        return true
    }

    private static func nearestBoundarySnap(
        target: Int,
        afterCumulative: Int,
        sectionEnds: [Int]
    ) -> (sectionIndex: Int, cumulative: Int)? {
        let lower = max(afterCumulative + 1, target - boundarySnapTolerance)
        let upper = target + boundarySnapTolerance
        guard lower <= upper else { return nil }
        var best: (sectionIndex: Int, cumulative: Int, distance: Int)?
        for (index, end) in sectionEnds.enumerated() {
            best = pickCloserSnap(index: index, end: end, range: lower...upper, target: target, current: best)
        }
        return best.map { ($0.sectionIndex, $0.cumulative) }
    }

    private static func pickCloserSnap(
        index: Int,
        end: Int,
        range: ClosedRange<Int>,
        target: Int,
        current: (sectionIndex: Int, cumulative: Int, distance: Int)?
    ) -> (sectionIndex: Int, cumulative: Int, distance: Int)? {
        guard range.contains(end) else { return current }
        let distance = abs(end - target)
        guard let current else { return (index, end, distance) }
        if distance < current.distance { return (index, end, distance) }
        return current
    }

    private static func inlineSlot(
        target: Int,
        sectionCounts: [Int],
        sectionEnds: [Int],
        totalRows: Int
    ) -> (slot: DiscoveryFeedInsertion, cumulative: Int)? {
        guard totalRows - target >= minimumTrailingRows else { return nil }
        guard let sectionIndex = sectionEnds.firstIndex(where: { $0 >= target }) else { return nil }
        let sectionEnd = sectionEnds[sectionIndex]
        let sectionStart = sectionEnd - sectionCounts[sectionIndex]
        let remainingInDay = sectionEnd - target
        if remainingInDay >= minimumTrailingRows {
            let localRowIndex = target - sectionStart - 1
            guard localRowIndex >= 0 else { return nil }
            return (DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: localRowIndex), target)
        }
        guard totalRows - sectionEnd >= minimumTrailingRows else { return nil }
        return (DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: nil), sectionEnd)
    }

    private static func cumulativeEnds(for counts: [Int]) -> [Int] {
        var total = 0
        return counts.map { count in
            total += count
            return total
        }
    }

    private static func buildCategoryBuckets(
        from items: [LocalSearchItem],
        allowedTags: [String]
    ) -> [String: [LocalSearchItem]] {
        let pairs: [(String, [LocalSearchItem])] = allowedTags.compactMap { tag in
            let matched = items
                .filter { $0.tg.contains(tag) }
                .sorted(by: compareByRankThenSoonest)
            return matched.isEmpty ? nil : (tag, matched)
        }
        return Dictionary(uniqueKeysWithValues: pairs)
    }

    private static func orderBucketTags(
        _ buckets: [String: [LocalSearchItem]],
        allowedTags: [String]
    ) -> [String] {
        allowedTags
            .filter { !(buckets[$0]?.isEmpty ?? true) }
            .sorted { lhs, rhs in
                let leftCount = buckets[lhs]?.count ?? 0
                let rightCount = buckets[rhs]?.count ?? 0
                if leftCount != rightCount { return leftCount > rightCount }
                return (photoCategoryOrder[lhs] ?? 99) < (photoCategoryOrder[rhs] ?? 99)
            }
    }

    private static func runMixRoundRobin(
        buckets: [String: [LocalSearchItem]],
        orderedTags: [String],
        tagCap: Int,
        venueCap: Int,
        state: inout MixPickState
    ) {
        guard !orderedTags.isEmpty, state.selected.count < maximumShelfCards else { return }
        var indices = Dictionary(uniqueKeysWithValues: orderedTags.map { ($0, 0) })
        var progressed = true
        while progressed && state.selected.count < maximumShelfCards {
            progressed = runSingleMixRound(
                buckets: buckets,
                orderedTags: orderedTags,
                tagCap: tagCap,
                venueCap: venueCap,
                indices: &indices,
                state: &state
            )
        }
    }

    private static func runSingleMixRound(
        buckets: [String: [LocalSearchItem]],
        orderedTags: [String],
        tagCap: Int,
        venueCap: Int,
        indices: inout [String: Int],
        state: inout MixPickState
    ) -> Bool {
        var pickedAny = false
        for tag in orderedTags {
            let picked = pickNextFromBucket(
                tag: tag,
                bucket: buckets[tag] ?? [],
                tagCap: tagCap,
                venueCap: venueCap,
                indices: &indices,
                state: &state
            )
            pickedAny = pickedAny || picked
        }
        return pickedAny
    }

    private static func pickNextFromBucket(
        tag: String,
        bucket: [LocalSearchItem],
        tagCap: Int,
        venueCap: Int,
        indices: inout [String: Int],
        state: inout MixPickState
    ) -> Bool {
        guard state.selected.count < maximumShelfCards else { return false }
        guard state.tagCounts[tag, default: 0] < tagCap else { return false }
        var cursor = indices[tag, default: 0]
        var accepted = false
        while cursor < bucket.count && !accepted {
            accepted = acceptMixCandidate(bucket[cursor], tag: tag, venueCap: venueCap, state: &state)
            cursor += 1
        }
        indices[tag] = cursor
        return accepted
    }

    private static func acceptMixCandidate(
        _ item: LocalSearchItem,
        tag: String,
        venueCap: Int,
        state: inout MixPickState
    ) -> Bool {
        guard !state.dedupe.contains(item) else { return false }
        let venueKey = normalizedVenueKey(for: item)
        guard respectsCap(venueKey, in: state.venueCounts, cap: venueCap) else { return false }
        state.dedupe.insert(item)
        state.tagCounts[tag, default: 0] += 1
        incrementIfNonEmpty(venueKey, in: &state.venueCounts)
        state.selected.append(item)
        return true
    }

    private static func sortedUntagged(from items: [LocalSearchItem]) -> [LocalSearchItem] {
        items
            .filter(\.tg.isEmpty)
            .sorted(by: compareByRankThenSoonest)
    }

    private static func appendUntaggedIfNeeded(
        _ candidates: [LocalSearchItem],
        venueCap: Int,
        state: inout MixPickState
    ) {
        var index = 0
        while index < candidates.count && state.selected.count < maximumShelfCards && state.untaggedCount < maxUntaggedInMix {
            tryAcceptUntagged(candidates[index], venueCap: venueCap, state: &state)
            index += 1
        }
    }

    private static func tryAcceptUntagged(
        _ item: LocalSearchItem,
        venueCap: Int,
        state: inout MixPickState
    ) {
        guard !state.dedupe.contains(item) else { return }
        let venueKey = normalizedVenueKey(for: item)
        guard respectsCap(venueKey, in: state.venueCounts, cap: venueCap) else { return }
        state.dedupe.insert(item)
        state.untaggedCount += 1
        incrementIfNonEmpty(venueKey, in: &state.venueCounts)
        state.selected.append(item)
    }

    private static func appendDiverseItems(
        _ candidates: [LocalSearchItem],
        venueCap: Int,
        dedupe: inout DiscoveryDedupeState,
        venueCounts: inout [String: Int],
        selected: inout [LocalSearchItem],
        counter: inout Int
    ) {
        var index = 0
        while index < candidates.count && selected.count < maximumShelfCards {
            tryAcceptDiverse(candidates[index], venueCap: venueCap, dedupe: &dedupe, venueCounts: &venueCounts, selected: &selected, counter: &counter)
            index += 1
        }
    }

    private static func tryAcceptDiverse(
        _ item: LocalSearchItem,
        venueCap: Int,
        dedupe: inout DiscoveryDedupeState,
        venueCounts: inout [String: Int],
        selected: inout [LocalSearchItem],
        counter: inout Int
    ) {
        guard !dedupe.contains(item) else { return }
        let venueKey = normalizedVenueKey(for: item)
        guard respectsCap(venueKey, in: venueCounts, cap: venueCap) else { return }
        dedupe.insert(item)
        incrementIfNonEmpty(venueKey, in: &venueCounts)
        selected.append(item)
        counter += 1
    }

    private static func isEligibleBase(
        _ item: LocalSearchItem,
        fromIso: String,
        toIso: String?,
        todayIso: String,
        tagFilter: Set<String>?,
        now: Date
    ) -> Bool {
        guard !item.isSoldOut, !isCinema(item) else { return false }
        guard item.isLive(todayIso: todayIso, now: now) else { return false }
        guard item.d >= fromIso else { return false }
        if let toIso, item.d > toIso { return false }
        guard let tagFilter else { return true }
        return item.tg.contains { tagFilter.contains($0) }
    }

    private static func activeNonCinemaFilter(_ filterTagIds: Set<String>?) -> Set<String>? {
        guard let filterTagIds, !filterTagIds.isEmpty else { return nil }
        return filterTagIds.subtracting([cinemaTagId])
    }

    private static func resolvedActivePhotoTags(
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String>
    ) -> [String] {
        let allIds = photoShelfCategories.map(\.id)
        if let filterTagIds {
            return allIds.filter { filterTagIds.contains($0) }
        }
        guard !visibleTagIds.isEmpty else { return allIds }
        let filtered = allIds.filter { visibleTagIds.contains($0) }
        return filtered.isEmpty ? allIds : filtered
    }

    private static func primaryPhotoTag(for item: LocalSearchItem) -> String? {
        photoShelfCategories.first { item.tg.contains($0.id) }?.id
    }

    private static func hasAnySignal(_ item: LocalSearchItem) -> Bool {
        finiteRank(item.rk) > 0 || item.sc >= 2 || item.fl > 0
    }

    private static func isFresh(_ firstSeenSec: Double?, nowSec: TimeInterval) -> Bool {
        guard let age = validAgeSeconds(firstSeenSec, nowSec: nowSec) else { return false }
        return age <= freshWindowSeconds
    }

    private static func isRecentTopUp(_ firstSeenSec: Double?, nowSec: TimeInterval) -> Bool {
        guard let age = validAgeSeconds(firstSeenSec, nowSec: nowSec) else { return false }
        return age > freshWindowSeconds && age <= recentWindowSeconds
    }

    private static func validAgeSeconds(_ firstSeenSec: Double?, nowSec: TimeInterval) -> TimeInterval? {
        guard let firstSeenSec, firstSeenSec.isFinite, firstSeenSec > 0 else { return nil }
        guard firstSeenSec <= nowSec + futureSkewSeconds else { return nil }
        return max(0, nowSec - firstSeenSec)
    }

    private static func compareByRankThenSoonest(_ lhs: LocalSearchItem, _ rhs: LocalSearchItem) -> Bool {
        let leftRank = finiteRank(lhs.rk)
        let rightRank = finiteRank(rhs.rk)
        if leftRank != rightRank { return leftRank > rightRank }
        if lhs.sc != rhs.sc { return lhs.sc > rhs.sc }
        if lhs.fl != rhs.fl { return lhs.fl > rhs.fl }
        if lhs.d != rhs.d { return lhs.d < rhs.d }
        let leftTime = PolishFuzzyMatcher.earliestKnownShowtime(lhs.tm)
        let rightTime = PolishFuzzyMatcher.earliestKnownShowtime(rhs.tm)
        if leftTime != rightTime { return leftTime < rightTime }
        return lhs.id < rhs.id
    }

    private static func compareByRecency(_ lhs: LocalSearchItem, _ rhs: LocalSearchItem) -> Bool {
        let leftSeen = lhs.fs ?? 0
        let rightSeen = rhs.fs ?? 0
        if leftSeen != rightSeen { return leftSeen > rightSeen }
        return compareByRankThenSoonest(lhs, rhs)
    }

    private static func finiteRank(_ value: Double) -> Double {
        value.isFinite ? value : 0
    }

    private static func respectsCap(_ key: String, in counts: [String: Int], cap: Int) -> Bool {
        guard !key.isEmpty else { return true }
        return counts[key, default: 0] < cap
    }

    private static func incrementIfNonEmpty(_ key: String, in counts: inout [String: Int]) {
        guard !key.isEmpty else { return }
        counts[key, default: 0] += 1
    }

    private static func primaryCommaSegment(_ raw: String) -> String {
        let first = raw.split(separator: ",", maxSplits: 1).first.map(String.init) ?? raw
        return first.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func paddedKnownShowtime(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != AppConstants.unknownTime else { return nil }
        let parts = trimmed.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, let hour = Int(parts[0]), let minute = Int(parts[1]) else { return nil }
        guard (0...23).contains(hour), (0...59).contains(minute) else { return nil }
        return String(format: "%02d:%02d", hour, minute)
    }

    private static func dayRangeWindow(
        _ range: DayRange,
        maxDayOffset: Int,
        now: Date
    ) -> (todayIso: String, fromIso: String, toIso: String?) {
        let clamped = range.clamped(maxOffset: maxDayOffset)
        let todayIso = isoDay(offset: 0, from: now)
        let fromIso = isoDay(offset: clamped.startOffset, from: now)
        let toIso = clamped.endOffset.map { isoDay(offset: $0, from: now) }
        return (todayIso, fromIso, toIso)
    }

    private static func isoDay(offset: Int, from now: Date) -> String {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: now)
        let target = calendar.date(byAdding: .day, value: offset, to: today) ?? now
        return AppConstants.isoDayFormatter.string(from: target)
    }
}
