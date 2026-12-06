import Foundation

enum ResolvedDiscoveryModule: Identifiable, Sendable, Equatable {
    case shelf(id: String, title: String, posts: [Post])
    case banner(
        id: String,
        post: Post,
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
}

struct ResolvedDiscoveryShelf: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let posts: [Post]
}

struct ResolvedDiscoveryArtist: Identifiable, Sendable, Equatable {
    let artist: DiscoveryHubArtist
    let imageURL: URL?

    var id: String { artist.id }
}

struct ResolvedDiscoveryVenue: Identifiable, Sendable, Equatable {
    let venue: DiscoveryHubVenue
    let imageURL: URL?

    var id: String { venue.id }
}

struct ResolvedDiscoveryHub: Sendable, Equatable {
    let categories: [DiscoveryHubCategory]
    let mixShelf: ResolvedDiscoveryShelf?
    let artists: [ResolvedDiscoveryArtist]
    let venues: [ResolvedDiscoveryVenue]
    let newestShelf: ResolvedDiscoveryShelf?
    let categoryShelves: [ResolvedDiscoveryShelf]

    var isEmpty: Bool {
        categories.isEmpty
            && mixShelf == nil
            && artists.isEmpty
            && venues.isEmpty
            && newestShelf == nil
            && categoryShelves.isEmpty
    }
}

@MainActor
final class LocalDiscoveryStore {
    private(set) var feedModules: [ResolvedDiscoveryModule] = []
    private(set) var feedInsertionMap: [DiscoveryFeedInsertion: [ResolvedDiscoveryModule]] = [:]
    private(set) var discoveryHub: ResolvedDiscoveryHub?
    private(set) var highlightedIDs: Set<String> = []
    private(set) var isSearchPresented = false
    private(set) var searchQuery = ""
    private(set) var ignoreFiltersInSearch = false
    private(set) var searchResultPosts: [Post] = []
    private(set) var inFilterCount = 0
    private(set) var outsideFilterCount = 0
    private(set) var isLoadingSearchIndex = false
    private(set) var isSearchDebouncing = false
    private(set) var searchError: String?

    nonisolated static let minimumShelfCards = DiscoveryFeedPlanner.minimumShelfCards
    nonisolated static let maximumShelfCards = DiscoveryFeedPlanner.maximumShelfCards

    private static let searchDebounceMs = 60
    private static let searchErrorText = "Nie udało się załadować wyszukiwarki. Spróbuj ponownie."
    private static let fallbackBaseURL = URL(string: "https://api.panperyskop.app")!

    private struct SearchIndexEntry: Sendable {
        let etag: String?
        let items: [LocalSearchItem]
        let prepared: [PreparedSearchDocument]
    }

    private struct FilterWindow {
        let filterTagIds: Set<String>?
        let fromIso: String
        let toIso: String?
    }

    private enum FetchIndexOutcome: Sendable {
        case updated(SearchIndexEntry)
        case notModified(etag: String?)
        case failed
    }

    private struct HubFreshnessKey: Equatable {
        let isoDay: String
        let minuteBucket: Int
    }

    private let onWillChange: () -> Void
    private let baseURL: URL
    private var currentCityId: String?
    private var currentCityName = ""
    private var currentDayRange: DayRange = .defaultOpen
    private var currentFilterTagIds: Set<String>?
    private var currentVisibleTagIds: Set<String> = []
    private var sectionCounts: [Int] = []
    private var hasMorePages = false
    private var plannedModules: [DiscoveryFeedModule] = []
    private var plannedBannerIDs: Set<String> = []
    private var searchIndexCache: [String: SearchIndexEntry] = [:]
    private var resolvedPostsCache: [String: Post] = [:]
    private var inFlightBannerHydrationIDs: Set<String> = []
    private var hydratedBannerIDs: Set<String> = []
    private var discoveryHubFreshnessKey: HubFreshnessKey?
    private var searchIndexGeneration = 0
    private var bannerHydrationGeneration = 0
    private var searchIndexLoadingCityId: String?
    private var searchIndexTask: Task<Void, Never>?
    private var bannerHydrationTask: Task<Void, Never>?
    private var searchDebounceTask: Task<Void, Never>?

    init(
        baseURL: URL? = nil,
        onWillChange: @escaping () -> Void = {}
    ) {
        self.baseURL = baseURL ?? URL(string: APIClient.baseURL) ?? Self.fallbackBaseURL
        self.onWillChange = onWillChange
    }

    var collapsedSearchQuery: String {
        Self.collapsedQuery(searchQuery)
    }

    var hasActiveSearchQuery: Bool {
        collapsedSearchQuery.count >= PolishFuzzyMatcher.minimumQueryLength
    }

    func inlineModules(sectionIndex: Int, rowIndex: Int) -> [ResolvedDiscoveryModule] {
        feedInsertionMap[DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: rowIndex)] ?? []
    }

    func trailingModules(afterSectionIndex sectionIndex: Int) -> [ResolvedDiscoveryModule] {
        feedInsertionMap[DiscoveryFeedInsertion(sectionIndex: sectionIndex, afterRowIndex: nil)] ?? []
    }

    func syncContext(
        cityId: String,
        cityName: String = "",
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String>,
        forceRefresh: Bool = false
    ) {
        let cityChanged = currentCityId != cityId
        let nameChanged = currentCityName != cityName
        currentCityId = cityId
        currentCityName = cityName
        currentDayRange = dayRange
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = visibleTagIds
        handleCityTransitionIfNeeded(cityChanged, cityId: cityId)
        if forceRefresh {
            hydratedBannerIDs.removeAll()
        }
        resetOverrideIfUnfiltered()
        if cityChanged || nameChanged || isDiscoveryHubStale() {
            rebuildDiscoveryHub()
        }
        rebuildFeedModules()
        prefetchSearchIndexIfNeeded(cityId: cityId, force: forceRefresh)
        refreshSearchAfterContextChange()
    }

    func syncTags(_ filterTagIds: Set<String>?, visibleTagIds: Set<String>? = nil) {
        let nextVisible = visibleTagIds ?? currentVisibleTagIds
        guard currentFilterTagIds != filterTagIds || currentVisibleTagIds != nextVisible else { return }
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = nextVisible
        resetOverrideIfUnfiltered()
        rebuildFeedModules()
        recomputeSearchImmediatelyIfActive()
    }

    func updateSections(_ sections: [LocalDaySection], hasMorePages: Bool = false) {
        let pairs = sections.map { (day: $0.isoDay, posts: $0.posts) }
        sectionCounts = sections.map(\.posts.count)
        self.hasMorePages = hasMorePages
        let nextHighlighted = HighlightDistributor.highlightedIDs(for: pairs)
        setIfChanged(\.highlightedIDs, to: nextHighlighted)
        let upgradedBanner = cacheLoadedBannerPosts(from: sections)
        publishResolvedFeedLayout(refreshBannerResolution: upgradedBanner)
    }

    func updateHasMorePages(_ hasMorePages: Bool) {
        guard self.hasMorePages != hasMorePages else { return }
        self.hasMorePages = hasMorePages
        publishResolvedFeedLayout(refreshBannerResolution: false)
    }

    func openSearch() {
        setIfChanged(\.isSearchPresented, to: true)
        rebuildFeedModules()
        ensureSearchIndexLoadedIfUncached()
        rebuildDiscoveryHubIfStale()
        recomputeSearchImmediatelyIfActive()
    }

    func dismissSearch() {
        cancelSearchDebounce()
        setIfChanged(\.isSearchPresented, to: false)
        setIfChanged(\.searchQuery, to: "")
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        clearSearchMatches()
        rebuildFeedModules()
    }

    func setSearchQuery(_ raw: String) {
        setIfChanged(\.searchQuery, to: raw)
        cancelSearchDebounce()
        guard Self.collapsedQuery(raw).count >= PolishFuzzyMatcher.minimumQueryLength else {
            clearSearchMatches()
            return
        }
        ensureSearchIndexLoadedIfIdle()
        scheduleDebouncedSearch()
    }

    func selectHubQuery(_ raw: String) {
        setIfChanged(\.searchQuery, to: raw)
        cancelSearchDebounce()
        guard Self.collapsedQuery(raw).count >= PolishFuzzyMatcher.minimumQueryLength else {
            clearSearchMatches()
            return
        }
        ensureSearchIndexLoadedIfIdle()
        executeSearchNow()
    }

    func setIgnoreFiltersInSearch(_ ignore: Bool) {
        setIfChanged(\.ignoreFiltersInSearch, to: ignore)
        recomputeSearchImmediatelyIfActive()
    }

    func retrySearchIndex() {
        guard let cityId = currentCityId else { return }
        setIfChanged(\.searchError, to: nil)
        ensureSearchIndexLoaded(cityId: cityId)
    }

    func resolveFullPost(for post: Post, loadedLookup: (String) -> Post?) async -> Post? {
        if let cached = cachedHydratedPost(id: post.id, loadedLookup: loadedLookup) {
            return Self.trimmingExpiredShowtimes(cached)
        }
        guard let fetched = await Self.fetchHydratedPost(id: post.id) else {
            return nil
        }
        let trimmed = Self.trimmingExpiredShowtimes(fetched)
        resolvedPostsCache[post.id] = trimmed
        return trimmed
    }

    nonisolated static func trimmingExpiredShowtimes(
        _ post: Post,
        todayIso: String? = nil,
        now: Date = Date()
    ) -> Post {
        guard post.isLocalListEvent, let showtimes = post.showtimes, !showtimes.isEmpty else {
            return post
        }
        let targetTodayIso = todayIso ?? AppConstants.isoDayFormatter.string(from: now)
        let eventDate = Date(timeIntervalSince1970: TimeInterval(post.created_at) / 1000)
        let eventDayIso = AppConstants.isoDayFormatter.string(from: eventDate)
        let live = LocalSearchItem.liveShowtimes(showtimes, on: eventDayIso, todayIso: targetTodayIso, now: now)
        guard live != showtimes else { return post }
        let keptShowtimes = live.isEmpty ? nil : live
        let keptBooking = filterBookings(post.showtime_booking, keeping: live)
        return rebuildPost(post, showtimes: keptShowtimes, booking: keptBooking)
    }

    nonisolated static func collapsedQuery(_ raw: String) -> String {
        raw.split(whereSeparator: \.isWhitespace).map(String.init).joined(separator: " ")
    }

    nonisolated static func isNarrowDayRange(_ range: DayRange) -> Bool {
        DiscoveryFeedPlanner.isNarrowDayRange(range)
    }

    nonisolated static func isCinemaOnlyFilter(
        _ filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        DiscoveryFeedPlanner.isCinemaOnlyFilter(filterTagIds, visibleTagIds: visibleTagIds)
    }

    nonisolated static func shouldShowShelves(
        isSearchPresented: Bool,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        DiscoveryFeedPlanner.shouldShowModules(
            isSearchPresented: isSearchPresented,
            dayRange: dayRange,
            filterTagIds: filterTagIds,
            visibleTagIds: visibleTagIds
        )
    }

    private var shelvesAllowed: Bool {
        Self.shouldShowShelves(
            isSearchPresented: isSearchPresented,
            dayRange: currentDayRange,
            filterTagIds: currentFilterTagIds,
            visibleTagIds: currentVisibleTagIds
        )
    }

    private var isFilterNarrowed: Bool {
        isTagFilterNarrowed || !currentDayRange.isDefaultOpen
    }

    private var isTagFilterNarrowed: Bool {
        guard let filter = currentFilterTagIds, !filter.isEmpty else { return false }
        return currentVisibleTagIds.isEmpty || filter != currentVisibleTagIds
    }

    private func handleCityTransitionIfNeeded(_ cityChanged: Bool, cityId: String) {
        guard cityChanged else { return }
        searchIndexGeneration += 1
        searchIndexTask?.cancel()
        searchIndexTask = nil
        searchIndexLoadingCityId = nil
        bannerHydrationGeneration += 1
        bannerHydrationTask?.cancel()
        bannerHydrationTask = nil
        cancelSearchDebounce()
        plannedModules = []
        plannedBannerIDs = []
        inFlightBannerHydrationIDs.removeAll()
        hydratedBannerIDs.removeAll()
        discoveryHubFreshnessKey = nil
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        setIfChanged(\.searchError, to: nil)
        setIfChanged(\.isLoadingSearchIndex, to: false)
        setIfChanged(\.discoveryHub, to: nil)
        clearSearchMatchesIfUncached(cityId: cityId)
    }

    private func clearSearchMatchesIfUncached(cityId: String) {
        guard searchIndexCache[cityId] == nil else { return }
        clearSearchMatches()
    }

    private func resetOverrideIfUnfiltered() {
        guard !isFilterNarrowed else { return }
        setIfChanged(\.ignoreFiltersInSearch, to: false)
    }

    private func prefetchSearchIndexIfNeeded(cityId: String, force: Bool) {
        guard force || searchIndexCache[cityId] == nil else { return }
        ensureSearchIndexLoaded(cityId: cityId)
    }

    private func ensureSearchIndexLoadedIfUncached() {
        guard let cityId = currentCityId, searchIndexCache[cityId] == nil else { return }
        ensureSearchIndexLoaded(cityId: cityId)
    }

    private func ensureSearchIndexLoadedIfIdle() {
        guard let cityId = currentCityId else { return }
        guard searchIndexCache[cityId] == nil, searchIndexTask == nil, searchError == nil else { return }
        ensureSearchIndexLoaded(cityId: cityId)
    }

    private func ensureSearchIndexLoaded(cityId: String) {
        if searchIndexTask != nil, searchIndexLoadingCityId == cityId {
            return
        }
        let cached = searchIndexCache[cityId]
        searchIndexGeneration += 1
        let token = searchIndexGeneration
        searchIndexLoadingCityId = cityId
        searchIndexTask?.cancel()
        setIfChanged(\.isLoadingSearchIndex, to: cached == nil)
        setIfChanged(\.searchError, to: nil)
        let ifNoneMatch = cached?.etag
        searchIndexTask = Task { [weak self] in
            let outcome = await Self.fetchAndPrepareSearchIndex(cityId: cityId, ifNoneMatch: ifNoneMatch)
            guard !Task.isCancelled, let self, token == self.searchIndexGeneration else { return }
            self.searchIndexTask = nil
            self.searchIndexLoadingCityId = nil
            self.applySearchIndexOutcome(outcome, cityId: cityId)
        }
    }

    private func applySearchIndexOutcome(_ outcome: FetchIndexOutcome, cityId: String) {
        setIfChanged(\.isLoadingSearchIndex, to: false)
        switch outcome {
        case .updated(let entry):
            applyUpdatedSearchIndex(entry, cityId: cityId)
        case .notModified(let newEtag):
            applyNotModifiedSearchIndex(newEtag, cityId: cityId)
        case .failed:
            handleSearchIndexFailure(cityId: cityId)
        }
    }

    private func applyUpdatedSearchIndex(_ entry: SearchIndexEntry, cityId: String) {
        searchIndexCache[cityId] = entry
        setIfChanged(\.searchError, to: nil)
        guard currentCityId == cityId else { return }
        rebuildDiscoveryHub()
        rebuildFeedModules()
        recomputeSearchImmediatelyIfActive()
    }

    private func applyNotModifiedSearchIndex(_ newEtag: String?, cityId: String) {
        refreshCachedEtag(newEtag, for: cityId)
        setIfChanged(\.searchError, to: nil)
        guard currentCityId == cityId else { return }
        rebuildDiscoveryHubIfStale()
        if plannedModules.isEmpty {
            rebuildFeedModules()
        }
        recomputeSearchImmediatelyIfActive()
    }

    private func refreshCachedEtag(_ newEtag: String?, for cityId: String) {
        guard let newEtag, let existing = searchIndexCache[cityId] else { return }
        searchIndexCache[cityId] = SearchIndexEntry(
            etag: newEtag,
            items: existing.items,
            prepared: existing.prepared
        )
    }

    private func handleSearchIndexFailure(cityId: String) {
        guard searchIndexCache[cityId] == nil else { return }
        setIfChanged(\.searchError, to: Self.searchErrorText)
    }

    private func rebuildFeedModules() {
        guard shelvesAllowed, let cityId = currentCityId, let entry = searchIndexCache[cityId] else {
            plannedModules = []
            plannedBannerIDs = []
            setIfChanged(\.feedModules, to: [])
            setIfChanged(\.feedInsertionMap, to: [:])
            return
        }
        let now = Date()
        let selected = DiscoveryFeedPlanner.selectModules(
            items: entry.items,
            dayRange: currentDayRange,
            filterTagIds: currentFilterTagIds,
            visibleTagIds: currentVisibleTagIds,
            maxDayOffset: LocalEventsListViewModel.maxDayOffset,
            now: now
        )
        plannedModules = selected
        plannedBannerIDs = Set(selected.compactMap(\.bannerItemID))
        publishResolvedFeedLayout(refreshBannerResolution: true, now: now)
        hydrateBannersIfNeeded(for: selected, cityId: cityId)
    }

    private func publishResolvedFeedLayout(refreshBannerResolution: Bool, now: Date = Date()) {
        guard shelvesAllowed, !plannedModules.isEmpty else {
            setIfChanged(\.feedModules, to: [])
            setIfChanged(\.feedInsertionMap, to: [:])
            return
        }
        let resolved: [ResolvedDiscoveryModule]
        if refreshBannerResolution || feedModules.count != plannedModules.count {
            let todayIso = AppConstants.isoDayFormatter.string(from: now)
            resolved = plannedModules.map { resolveModule($0, todayIso: todayIso, now: now) }
            setIfChanged(\.feedModules, to: resolved)
        } else {
            resolved = feedModules
        }
        let byID = Dictionary(uniqueKeysWithValues: resolved.map { ($0.id, $0) })
        let rawInsertions = DiscoveryFeedPlanner.placeModules(
            plannedModules,
            sectionCounts: sectionCounts,
            hasMorePages: hasMorePages
        )
        let mapped = rawInsertions.mapValues { list in
            list.compactMap { byID[$0.id] }
        }
        setIfChanged(\.feedInsertionMap, to: mapped)
    }

    private func resolveModule(
        _ module: DiscoveryFeedModule,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryModule {
        switch module {
        case .shelf(let id, let title, let items):
            let posts = items.map { $0.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now) }
            return .shelf(id: id, title: title, posts: posts)
        case .banner(let id, let item, let label, let symbol, let kind):
            let post = resolvedBannerPost(for: item, todayIso: todayIso, now: now)
            return .banner(id: id, post: post, badgeLabel: label, badgeSymbol: symbol, badgeKind: kind)
        }
    }

    private func resolvedBannerPost(for item: LocalSearchItem, todayIso: String, now: Date) -> Post {
        if let hydrated = resolvedPostsCache[item.id] {
            return Self.trimmingExpiredShowtimes(hydrated, todayIso: todayIso, now: now)
        }
        return item.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now)
    }

    private func cacheLoadedBannerPosts(from sections: [LocalDaySection]) -> Bool {
        guard !plannedBannerIDs.isEmpty else { return false }
        var upgraded = false
        for section in sections {
            upgraded = cacheBannerMatches(in: section.posts) || upgraded
        }
        return upgraded
    }

    private func cacheBannerMatches(in posts: [Post]) -> Bool {
        var upgraded = false
        for post in posts where plannedBannerIDs.contains(post.id) {
            upgraded = storeBannerIfBetter(post) || upgraded
        }
        return upgraded
    }

    private func storeBannerIfBetter(_ post: Post) -> Bool {
        guard resolvedPostsCache[post.id] == nil else { return false }
        guard post.media_url != nil || hasLinkData(post) else { return false }
        resolvedPostsCache[post.id] = post
        return true
    }

    private func hydrateBannersIfNeeded(for modules: [DiscoveryFeedModule], cityId: String) {
        let needed = unhydratedBannerIDs(from: modules)
        guard !needed.isEmpty else { return }
        let neededSet = Set(needed)
        guard !neededSet.isSubset(of: inFlightBannerHydrationIDs) else { return }
        bannerHydrationGeneration += 1
        let token = bannerHydrationGeneration
        bannerHydrationTask?.cancel()
        inFlightBannerHydrationIDs = neededSet
        bannerHydrationTask = Task { [weak self] in
            let stories = await Self.fetchBannerStories(ids: needed)
            guard let self, token == self.bannerHydrationGeneration else { return }
            self.finishBannerHydration(
                stories: stories,
                requestedIDs: neededSet,
                cityId: cityId,
                wasCancelled: Task.isCancelled
            )
        }
    }

    private func unhydratedBannerIDs(from modules: [DiscoveryFeedModule]) -> [String] {
        var seen: Set<String> = []
        return modules.compactMap(\.bannerItemID).filter { id in
            guard resolvedPostsCache[id] == nil, !hydratedBannerIDs.contains(id) else { return false }
            return seen.insert(id).inserted
        }
    }

    private func finishBannerHydration(
        stories: [Post]?,
        requestedIDs: Set<String>,
        cityId: String,
        wasCancelled: Bool
    ) {
        inFlightBannerHydrationIDs.subtract(requestedIDs)
        bannerHydrationTask = nil
        guard !wasCancelled, let stories else { return }
        hydratedBannerIDs.formUnion(requestedIDs)
        applyHydratedBanners(stories, cityId: cityId)
    }

    nonisolated private static func fetchBannerStories(ids: [String]) async -> [Post]? {
        try? await APIClient.fetchStoriesByIDs(ids)
    }

    private func applyHydratedBanners(_ stories: [Post], cityId: String) {
        guard !stories.isEmpty else { return }
        for story in stories {
            resolvedPostsCache[story.id] = story
        }
        guard currentCityId == cityId else { return }
        publishResolvedFeedLayout(refreshBannerResolution: true)
    }

    private func isDiscoveryHubStale(at now: Date = Date()) -> Bool {
        guard discoveryHub != nil, let builtKey = discoveryHubFreshnessKey else { return true }
        return builtKey != Self.hubFreshnessKey(for: now)
    }

    private func rebuildDiscoveryHubIfStale(now: Date = Date()) {
        guard isDiscoveryHubStale(at: now) else { return }
        rebuildDiscoveryHub(now: now)
    }

    private func rebuildDiscoveryHub(now: Date = Date()) {
        guard let cityId = currentCityId, let entry = searchIndexCache[cityId] else {
            discoveryHubFreshnessKey = nil
            setIfChanged(\.discoveryHub, to: nil)
            return
        }
        let freshnessKey = Self.hubFreshnessKey(for: now)
        let todayIso = freshnessKey.isoDay
        let data = DiscoveryHubBuilder.build(
            items: entry.items,
            cityName: currentCityName,
            todayIso: todayIso,
            now: now
        )
        let resolved = resolveHub(data, todayIso: todayIso, now: now)
        discoveryHubFreshnessKey = freshnessKey
        setIfChanged(\.discoveryHub, to: resolved)
    }

    nonisolated private static func hubFreshnessKey(for now: Date) -> HubFreshnessKey {
        HubFreshnessKey(
            isoDay: AppConstants.isoDayFormatter.string(from: now),
            minuteBucket: Int(floor(now.timeIntervalSince1970 / 60))
        )
    }

    private func resolveHub(_ data: DiscoveryHubData, todayIso: String, now: Date) -> ResolvedDiscoveryHub {
        ResolvedDiscoveryHub(
            categories: data.categories,
            mixShelf: data.mixShelf.map { resolveHubShelf($0, todayIso: todayIso, now: now) },
            artists: data.artists.map {
                ResolvedDiscoveryArtist(
                    artist: $0,
                    imageURL: LocalSearchItem.resolvedThumbnailURL($0.imageURL, baseURL: baseURL)
                )
            },
            venues: data.venues.map {
                ResolvedDiscoveryVenue(
                    venue: $0,
                    imageURL: LocalSearchItem.resolvedThumbnailURL($0.imageURL, baseURL: baseURL)
                )
            },
            newestShelf: data.newestShelf.map { resolveHubShelf($0, todayIso: todayIso, now: now) },
            categoryShelves: data.categoryShelves.map { resolveHubShelf($0, todayIso: todayIso, now: now) }
        )
    }

    private func resolveHubShelf(_ shelf: DiscoveryHubShelf, todayIso: String, now: Date) -> ResolvedDiscoveryShelf {
        let posts = shelf.items.map { $0.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now) }
        return ResolvedDiscoveryShelf(id: shelf.id, title: shelf.title, posts: posts)
    }

    private func refreshSearchAfterContextChange() {
        guard isSearchPresented else { return }
        recomputeSearchImmediatelyIfActive()
    }

    private func scheduleDebouncedSearch() {
        setIfChanged(\.isSearchDebouncing, to: true)
        searchDebounceTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Self.searchDebounceMs))
            guard !Task.isCancelled, let self else { return }
            self.searchDebounceTask = nil
            self.executeSearchNow()
        }
    }

    private func cancelSearchDebounce() {
        searchDebounceTask?.cancel()
        searchDebounceTask = nil
        setIfChanged(\.isSearchDebouncing, to: false)
    }

    private func recomputeSearchImmediatelyIfActive() {
        cancelSearchDebounce()
        guard hasActiveSearchQuery else {
            clearSearchMatches()
            return
        }
        executeSearchNow()
    }

    private func executeSearchNow() {
        setIfChanged(\.isSearchDebouncing, to: false)
        let query = collapsedSearchQuery
        guard query.count >= PolishFuzzyMatcher.minimumQueryLength else {
            clearSearchMatches()
            return
        }
        guard let cityId = currentCityId, let entry = searchIndexCache[cityId] else {
            clearSearchMatches()
            return
        }
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        let liveDocs = entry.prepared.filter { $0.item.isLive(todayIso: todayIso, now: now) }
        let allMatches = PolishFuzzyMatcher.search(query: query, in: liveDocs)
        let window = makeFilterWindow(from: now)
        let partitioned = Self.partitionMatches(allMatches, window: window)
        let displayed = ignoreFiltersInSearch ? allMatches : partitioned.inFilter
        let posts = displayed.map { $0.item.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now) }
        setIfChanged(\.inFilterCount, to: partitioned.inFilter.count)
        setIfChanged(\.outsideFilterCount, to: partitioned.outsideCount)
        setIfChanged(\.searchResultPosts, to: posts)
    }

    private func clearSearchMatches() {
        setIfChanged(\.inFilterCount, to: 0)
        setIfChanged(\.outsideFilterCount, to: 0)
        setIfChanged(\.searchResultPosts, to: [])
    }

    private func makeFilterWindow(from now: Date) -> FilterWindow {
        let clamped = currentDayRange.clamped(maxOffset: LocalEventsListViewModel.maxDayOffset)
        let fromIso = AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: clamped.startOffset, now: now))
        let toIso = clamped.endOffset.map {
            AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: $0, now: now))
        }
        return FilterWindow(
            filterTagIds: isTagFilterNarrowed ? currentFilterTagIds : nil,
            fromIso: fromIso,
            toIso: toIso
        )
    }

    private func cachedHydratedPost(id: String, loadedLookup: (String) -> Post?) -> Post? {
        if let loaded = loadedLookup(id), hasLinkData(loaded) {
            return loaded
        }
        if let cached = resolvedPostsCache[id], hasLinkData(cached) {
            return cached
        }
        return nil
    }

    private func hasLinkData(_ post: Post) -> Bool {
        post.link_url != nil || post.showtime_booking != nil
    }

    private func setIfChanged<Value: Equatable>(
        _ keyPath: ReferenceWritableKeyPath<LocalDiscoveryStore, Value>,
        to value: Value
    ) {
        guard self[keyPath: keyPath] != value else { return }
        onWillChange()
        self[keyPath: keyPath] = value
    }

    nonisolated private static func fetchAndPrepareSearchIndex(
        cityId: String,
        ifNoneMatch: String?
    ) async -> FetchIndexOutcome {
        do {
            let result = try await APIClient.fetchSearchIndex(cityId: cityId, ifNoneMatch: ifNoneMatch)
            return buildSearchIndexOutcome(response: result.response, etag: result.etag)
        } catch {
            return .failed
        }
    }

    nonisolated private static func buildSearchIndexOutcome(
        response: LocalSearchIndexResponse?,
        etag: String?
    ) -> FetchIndexOutcome {
        guard let response else { return .notModified(etag: etag) }
        let prepared = PolishFuzzyMatcher.prepare(response.items)
        return .updated(SearchIndexEntry(etag: etag, items: response.items, prepared: prepared))
    }

    nonisolated private static func fetchHydratedPost(id: String) async -> Post? {
        if let story = try? await APIClient.fetchStoriesByIDs([id]).first {
            return story
        }
        return try? await APIClient.getPost(id: id)
    }

    nonisolated private static func filterBookings(
        _ bookings: [ShowtimeBooking]?,
        keeping liveTimes: [String]
    ) -> [ShowtimeBooking]? {
        guard let bookings else { return nil }
        let keptSet = Set(liveTimes)
        let filtered = bookings.filter { keptSet.contains($0.time) }
        return filtered.isEmpty ? nil : filtered
    }

    nonisolated private static func rebuildPost(
        _ post: Post,
        showtimes: [String]?,
        booking: [ShowtimeBooking]?
    ) -> Post {
        Post(
            id: post.id,
            user_id: post.user_id,
            type: post.type,
            lat: post.lat,
            lng: post.lng,
            description: post.description,
            media_key: post.media_key,
            thumb_key: post.thumb_key,
            created_at: post.created_at,
            likes_count: post.likes_count,
            views_count: post.views_count,
            shares_count: post.shares_count,
            dislikes_count: post.dislikes_count,
            grid_cell_id: post.grid_cell_id,
            liked: post.liked,
            disliked: post.disliked,
            watched: post.watched,
            author_name: post.author_name,
            media_url: post.media_url,
            thumb_url: post.thumb_url,
            author_avatar_url: post.author_avatar_url,
            is_sponsored: post.is_sponsored,
            category: post.category,
            link_url: post.link_url,
            is_sold_out: post.is_sold_out,
            showtimes: showtimes,
            showtime_booking: booking,
            travelPin: post.travelPin,
            tags: post.tags,
            distinction: post.distinction,
            source: post.source,
            meta: post.meta,
            rankScore: post.rankScore,
            signalFlags: post.signalFlags,
            badges: post.badges,
            sourcesCount: post.sourcesCount,
            firstSeenAt: post.firstSeenAt
        )
    }

    nonisolated private static func partitionMatches(
        _ matches: [SearchMatch],
        window: FilterWindow
    ) -> (inFilter: [SearchMatch], outsideCount: Int) {
        var inFilter: [SearchMatch] = []
        var outsideCount = 0
        for match in matches {
            recordPartition(match, window: window, inFilter: &inFilter, outsideCount: &outsideCount)
        }
        return (inFilter, outsideCount)
    }

    nonisolated private static func recordPartition(
        _ match: SearchMatch,
        window: FilterWindow,
        inFilter: inout [SearchMatch],
        outsideCount: inout Int
    ) {
        if itemMatchesWindow(match.item, window: window) {
            inFilter.append(match)
            return
        }
        outsideCount += 1
    }

    nonisolated private static func itemMatchesWindow(_ item: LocalSearchItem, window: FilterWindow) -> Bool {
        guard item.d >= window.fromIso else { return false }
        guard matchesUpperBound(item.d, toIso: window.toIso) else { return false }
        return tagsMatchFilter(item.tg, filterTagIds: window.filterTagIds)
    }

    nonisolated private static func matchesUpperBound(_ isoDay: String, toIso: String?) -> Bool {
        guard let toIso else { return true }
        return isoDay <= toIso
    }

    nonisolated private static func tagsMatchFilter(_ tags: [String], filterTagIds: Set<String>?) -> Bool {
        guard let filterTagIds, !filterTagIds.isEmpty else { return true }
        return tags.contains { filterTagIds.contains($0) }
    }
}
