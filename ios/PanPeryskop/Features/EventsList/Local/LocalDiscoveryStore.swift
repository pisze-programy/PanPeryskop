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
    private(set) var searchResultDateLabels: [String: String] = [:]
    private(set) var inFilterCount = 0
    private(set) var outsideFilterCount = 0
    private(set) var isLoadingSearchIndex = false
    private(set) var isSearchDebouncing = false
    private(set) var searchError: String?

    nonisolated static let minimumShelfCards = DiscoveryFeedPlanner.minimumShelfCards
    nonisolated static let maximumShelfCards = DiscoveryFeedPlanner.maximumShelfCards
    nonisolated static let maxDisplayedSearchResults = 200

    private static let searchDebounceMs = 60
    private static let analyticsSearchDebounceMs = 700
    nonisolated private static let hubFreshnessBucketSeconds: TimeInterval = 15 * 60
    private static let searchErrorText = "Nie udało się załadować wyszukiwarki. Spróbuj ponownie."
    private static let fallbackBaseURL = URL(string: "https://api.panperyskop.app")!

    private struct SearchIndexEntry: Sendable {
        let etag: String?
        let items: [LocalSearchItem]
        let prepared: [PreparedSearchDocument]
        let revision: Int
    }

    private struct FilterWindow: Sendable {
        let filterTagIds: Set<String>?
        let fromIso: String
        let toIso: String?
    }

    private enum FetchIndexOutcome: Sendable {
        case updated(etag: String?, items: [LocalSearchItem], prepared: [PreparedSearchDocument])
        case notModified(etag: String?)
        case failed
    }

    private struct HubFreshnessKey: Equatable, Sendable {
        let isoDay: String
        let bucket: Int
    }

    private struct FeedScopeKey: Equatable, Sendable {
        let cityId: String
        let cityName: String
        let dayRange: DayRange
        let activeTagIds: Set<String>?
        let visibleTagIds: Set<String>
        let isSearchPresented: Bool
        let todayIso: String
    }

    private struct FeedPlanKey: Equatable, Sendable {
        let cityId: String
        let dayRange: DayRange
        let activeTagIds: Set<String>?
        let visibleTagIds: Set<String>
        let todayIso: String
        let indexRevision: Int
    }

    private struct HubBuildKey: Equatable, Sendable {
        let cityId: String
        let cityName: String
        let indexRevision: Int
        let freshnessKey: HubFreshnessKey
    }

    private struct ComputedFeedPlan: Sendable {
        let modules: [DiscoveryFeedModule]
        let resolved: [ResolvedDiscoveryModule]
    }

    private struct SearchPartition: Sendable {
        var inFilterCount = 0
        var outsideCount = 0
        var displayed: [SearchMatch] = []
    }

    private struct SearchExecutionOutput: Sendable {
        let query: String
        let inFilterCount: Int
        let outsideFilterCount: Int
        let posts: [Post]
        let dateLabels: [String: String]
    }

    private let onWillChange: () -> Void
    private let onFeedLayoutChanged: () -> Void
    private let baseURL: URL
    private var currentCityId: String?
    private var currentCityName = ""
    private var currentDayRange: DayRange = .defaultOpen
    private var currentFilterTagIds: Set<String>?
    private var currentVisibleTagIds: Set<String> = []
    private var lastFeedScopeKey: FeedScopeKey?
    private var plannedFeedKey: FeedPlanKey?
    private var inFlightFeedPlanKey: FeedPlanKey?
    private var inFlightHubKey: HubBuildKey?
    private var sectionCounts: [Int] = []
    private var publishedPostIDs: Set<String> = []
    private var hasMorePages = false
    private var plannedModules: [DiscoveryFeedModule] = []
    private var cachedResolvedFeedModules: [ResolvedDiscoveryModule] = []
    private var plannedBannerIDs: Set<String> = []
    private var searchIndexCache: [String: SearchIndexEntry] = [:]
    private var resolvedPostsCache: [String: Post] = [:]
    private var inFlightBannerHydrationIDs: Set<String> = []
    private var hydratedBannerIDs: Set<String> = []
    private var discoveryHubFreshnessKey: HubFreshnessKey?
    private var nextIndexRevision = 0
    private var searchIndexGeneration = 0
    private var bannerHydrationGeneration = 0
    private var feedPlanGeneration = 0
    private var discoveryHubGeneration = 0
    private var searchExecutionGeneration = 0
    private var searchIndexLoadingCityId: String?
    private var searchIndexTask: Task<Void, Never>?
    private var bannerHydrationTask: Task<Void, Never>?
    private var feedPlanTask: Task<Void, Never>?
    private var discoveryHubTask: Task<Void, Never>?
    private var searchDebounceTask: Task<Void, Never>?
    private var searchExecutionTask: Task<Void, Never>?
    private var analyticsSearchTask: Task<Void, Never>?
    private var lastReportedSearchQuery: String?
    private var pendingImmediateAnalyticsReport = false

    init(
        baseURL: URL? = nil,
        onWillChange: @escaping () -> Void = {},
        onFeedLayoutChanged: @escaping () -> Void = {}
    ) {
        self.baseURL = baseURL ?? URL(string: APIClient.baseURL) ?? Self.fallbackBaseURL
        self.onWillChange = onWillChange
        self.onFeedLayoutChanged = onFeedLayoutChanged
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
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        let nextScopeKey = FeedScopeKey(
            cityId: cityId,
            cityName: cityName,
            dayRange: dayRange,
            activeTagIds: filterTagIds,
            visibleTagIds: visibleTagIds,
            isSearchPresented: isSearchPresented,
            todayIso: todayIso
        )
        if !forceRefresh, lastFeedScopeKey == nextScopeKey {
            prefetchSearchIndexIfNeeded(cityId: cityId, force: false)
            rebuildDiscoveryHubIfPresentedAndStale(now: now)
            return
        }
        let cityChanged = currentCityId != cityId
        let nameChanged = currentCityName != cityName
        currentCityId = cityId
        currentCityName = cityName
        currentDayRange = dayRange
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = visibleTagIds
        lastFeedScopeKey = nextScopeKey
        handleCityTransitionIfNeeded(cityChanged, cityId: cityId)
        if forceRefresh {
            hydratedBannerIDs.removeAll()
        }
        resetOverrideIfUnfiltered()
        syncDiscoveryHubAfterContextChange(cityChanged: cityChanged, nameChanged: nameChanged, now: now)
        rebuildFeedModules(now: now, todayIso: todayIso)
        prefetchSearchIndexIfNeeded(cityId: cityId, force: forceRefresh)
        refreshSearchAfterContextChange()
    }

    func syncTags(_ filterTagIds: Set<String>?, visibleTagIds: Set<String>? = nil) {
        let nextVisible = visibleTagIds ?? currentVisibleTagIds
        guard currentFilterTagIds != filterTagIds || currentVisibleTagIds != nextVisible else { return }
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = nextVisible
        updateLastFeedScopeKey(todayIso: todayIso)
        resetOverrideIfUnfiltered()
        rebuildFeedModules(now: now, todayIso: todayIso)
        recomputeSearchImmediatelyIfActive()
    }

    func updateSections(
        _ sections: [LocalDaySection],
        hasMorePages: Bool = false,
        appendedPosts: [Post]? = nil,
        isAppend: Bool = false
    ) {
        let pairs = sections.map { (day: $0.isoDay, posts: $0.posts) }
        sectionCounts = sections.map(\.posts.count)
        self.hasMorePages = hasMorePages
        let nextHighlighted = computeHighlightedIDs(for: pairs, isAppend: isAppend)
        recordPublishedPostIDs(sections: sections, appendedPosts: appendedPosts, isAppend: isAppend)
        setIfChanged(\.highlightedIDs, to: nextHighlighted)
        let upgradedIDs = cacheLoadedBannerPosts(sections: sections, appendedPosts: appendedPosts)
        if !upgradedIDs.isEmpty {
            patchCachedBannerModules(for: upgradedIDs, now: Date())
        }
        publishResolvedFeedLayout()
    }

    func updateHasMorePages(_ hasMorePages: Bool) {
        guard self.hasMorePages != hasMorePages else { return }
        self.hasMorePages = hasMorePages
        publishResolvedFeedLayout()
    }

    func openSearch() {
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        setIfChanged(\.isSearchPresented, to: true)
        updateLastFeedScopeKey(todayIso: todayIso)
        cancelFeedPlanTask()
        hidePublishedFeedModules()
        ensureSearchIndexLoadedIfUncached()
        rebuildDiscoveryHubIfStale(now: now)
        recomputeSearchImmediatelyIfActive()
    }

    func dismissSearch() {
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        cancelSearchDebounce()
        cancelSearchExecution()
        resetSearchAnalytics()
        setIfChanged(\.isSearchPresented, to: false)
        setIfChanged(\.searchQuery, to: "")
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        clearSearchMatches()
        updateLastFeedScopeKey(todayIso: todayIso)
        rebuildFeedModules(now: now, todayIso: todayIso)
    }

    func setSearchQuery(_ raw: String) {
        setIfChanged(\.searchQuery, to: raw)
        pendingImmediateAnalyticsReport = false
        cancelSearchAnalytics()
        cancelSearchDebounce()
        cancelSearchExecution()
        guard Self.collapsedQuery(raw).count >= PolishFuzzyMatcher.minimumQueryLength else {
            lastReportedSearchQuery = nil
            clearSearchMatches()
            return
        }
        ensureSearchIndexLoadedIfIdle()
        scheduleDebouncedSearch()
    }

    func selectHubQuery(_ raw: String) {
        setIfChanged(\.searchQuery, to: raw)
        pendingImmediateAnalyticsReport = true
        cancelSearchAnalytics()
        cancelSearchDebounce()
        cancelSearchExecution()
        guard Self.collapsedQuery(raw).count >= PolishFuzzyMatcher.minimumQueryLength else {
            pendingImmediateAnalyticsReport = false
            lastReportedSearchQuery = nil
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
        cancelFeedPlanTask()
        cancelDiscoveryHubTask()
        cancelSearchDebounce()
        cancelSearchExecution()
        resetSearchAnalytics()
        plannedFeedKey = nil
        plannedModules = []
        cachedResolvedFeedModules = []
        plannedBannerIDs = []
        publishedPostIDs.removeAll()
        inFlightBannerHydrationIDs.removeAll()
        hydratedBannerIDs.removeAll()
        discoveryHubFreshnessKey = nil
        hidePublishedFeedModules()
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        setIfChanged(\.searchError, to: nil)
        setIfChanged(\.isLoadingSearchIndex, to: false)
        setIfChanged(\.discoveryHub, to: nil)
        clearSearchMatchesIfUncached(cityId: cityId)
    }

    private func updateLastFeedScopeKey(todayIso: String) {
        guard let cityId = currentCityId else {
            lastFeedScopeKey = nil
            return
        }
        lastFeedScopeKey = FeedScopeKey(
            cityId: cityId,
            cityName: currentCityName,
            dayRange: currentDayRange,
            activeTagIds: currentFilterTagIds,
            visibleTagIds: currentVisibleTagIds,
            isSearchPresented: isSearchPresented,
            todayIso: todayIso
        )
    }

    private func currentFeedPlanKey(todayIso: String) -> FeedPlanKey? {
        guard let cityId = currentCityId, let entry = searchIndexCache[cityId] else { return nil }
        return FeedPlanKey(
            cityId: cityId,
            dayRange: currentDayRange,
            activeTagIds: currentFilterTagIds,
            visibleTagIds: currentVisibleTagIds,
            todayIso: todayIso,
            indexRevision: entry.revision
        )
    }

    private func computeHighlightedIDs(
        for pairs: [(day: String, posts: [Post])],
        isAppend: Bool
    ) -> Set<String> {
        if isAppend, !publishedPostIDs.isEmpty {
            return HighlightDistributor.highlightedIDs(
                for: pairs,
                preserving: highlightedIDs,
                frozenPostIDs: publishedPostIDs
            )
        }
        return HighlightDistributor.highlightedIDs(for: pairs)
    }

    private func recordPublishedPostIDs(
        sections: [LocalDaySection],
        appendedPosts: [Post]?,
        isAppend: Bool
    ) {
        if isAppend, let appendedPosts {
            insertSectionPostIDs(appendedPosts)
            return
        }
        publishedPostIDs.removeAll(keepingCapacity: !sections.isEmpty)
        for section in sections {
            insertSectionPostIDs(section.posts)
        }
    }

    private func insertSectionPostIDs(_ posts: [Post]) {
        for post in posts {
            publishedPostIDs.insert(post.id)
        }
    }

    private func syncDiscoveryHubAfterContextChange(cityChanged: Bool, nameChanged: Bool, now: Date) {
        if cityChanged || nameChanged {
            invalidateDiscoveryHub()
        }
        guard isSearchPresented else { return }
        if cityChanged || nameChanged || isDiscoveryHubStale(at: now) {
            rebuildDiscoveryHub(now: now)
        }
    }

    private func invalidateDiscoveryHub() {
        cancelDiscoveryHubTask()
        discoveryHubFreshnessKey = nil
    }

    private func cancelFeedPlanTask() {
        feedPlanGeneration += 1
        feedPlanTask?.cancel()
        feedPlanTask = nil
        inFlightFeedPlanKey = nil
    }

    private func cancelDiscoveryHubTask() {
        discoveryHubGeneration += 1
        discoveryHubTask?.cancel()
        discoveryHubTask = nil
        inFlightHubKey = nil
    }

    private func cancelSearchExecution() {
        searchExecutionGeneration += 1
        searchExecutionTask?.cancel()
        searchExecutionTask = nil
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
        case .updated(let etag, let items, let prepared):
            nextIndexRevision += 1
            let entry = SearchIndexEntry(etag: etag, items: items, prepared: prepared, revision: nextIndexRevision)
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
        let now = Date()
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        invalidateDiscoveryHub()
        if isSearchPresented {
            rebuildDiscoveryHub(now: now)
        }
        rebuildFeedModules(now: now, todayIso: todayIso)
        recomputeSearchImmediatelyIfActive()
    }

    private func applyNotModifiedSearchIndex(_ newEtag: String?, cityId: String) {
        refreshCachedEtag(newEtag, for: cityId)
        setIfChanged(\.searchError, to: nil)
        guard currentCityId == cityId else { return }
        let now = Date()
        rebuildDiscoveryHubIfPresentedAndStale(now: now)
        if plannedModules.isEmpty {
            let todayIso = AppConstants.isoDayFormatter.string(from: now)
            rebuildFeedModules(now: now, todayIso: todayIso)
        }
        recomputeSearchImmediatelyIfActive()
    }

    private func refreshCachedEtag(_ newEtag: String?, for cityId: String) {
        guard let newEtag, let existing = searchIndexCache[cityId] else { return }
        searchIndexCache[cityId] = SearchIndexEntry(
            etag: newEtag,
            items: existing.items,
            prepared: existing.prepared,
            revision: existing.revision
        )
    }

    private func handleSearchIndexFailure(cityId: String) {
        guard searchIndexCache[cityId] == nil else { return }
        setIfChanged(\.searchError, to: Self.searchErrorText)
    }

    private func rebuildFeedModules(now: Date = Date(), todayIso: String? = nil) {
        let resolvedToday = todayIso ?? AppConstants.isoDayFormatter.string(from: now)
        guard let cityId = currentCityId,
              let entry = searchIndexCache[cityId],
              let planKey = currentFeedPlanKey(todayIso: resolvedToday) else {
            clearFeedPlanState()
            return
        }
        guard shelvesAllowed else {
            handleDisallowedFeedModules(expectedPlanKey: planKey)
            return
        }
        if plannedFeedKey == planKey {
            publishResolvedFeedLayout()
            return
        }
        guard inFlightFeedPlanKey != planKey else { return }
        scheduleFeedPlanComputation(entry: entry, planKey: planKey, cityId: cityId, now: now, todayIso: resolvedToday)
    }

    private func handleDisallowedFeedModules(expectedPlanKey: FeedPlanKey) {
        cancelFeedPlanTask()
        // Keep the built plan while search is open so dismissing search restores without re-planning.
        if isSearchPresented, plannedFeedKey == expectedPlanKey {
            hidePublishedFeedModules()
            return
        }
        clearFeedPlanState()
    }

    private func clearFeedPlanState() {
        cancelFeedPlanTask()
        plannedFeedKey = nil
        plannedModules = []
        cachedResolvedFeedModules = []
        plannedBannerIDs = []
        hidePublishedFeedModules()
    }

    private func hidePublishedFeedModules() {
        setIfChanged(\.feedModules, to: [])
        updateFeedInsertionMap([:])
    }

    private func scheduleFeedPlanComputation(
        entry: SearchIndexEntry,
        planKey: FeedPlanKey,
        cityId: String,
        now: Date,
        todayIso: String
    ) {
        clearPublishedPlanIfStale(for: planKey)
        cancelFeedPlanTask()
        let token = feedPlanGeneration
        inFlightFeedPlanKey = planKey
        let items = entry.items
        let dayRange = currentDayRange
        let filterTagIds = currentFilterTagIds
        let visibleTagIds = currentVisibleTagIds
        let baseURL = self.baseURL
        feedPlanTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }
            let computed = Self.computeFeedPlan(
                items: items,
                dayRange: dayRange,
                filterTagIds: filterTagIds,
                visibleTagIds: visibleTagIds,
                baseURL: baseURL,
                todayIso: todayIso,
                now: now
            )
            guard !Task.isCancelled else { return }
            await self?.finishFeedPlanComputation(
                computed,
                planKey: planKey,
                cityId: cityId,
                token: token,
                now: now
            )
        }
    }

    private func clearPublishedPlanIfStale(for planKey: FeedPlanKey) {
        guard plannedFeedKey != planKey else { return }
        plannedFeedKey = nil
        plannedModules = []
        cachedResolvedFeedModules = []
        plannedBannerIDs = []
        hidePublishedFeedModules()
    }

    private func finishFeedPlanComputation(
        _ computed: ComputedFeedPlan,
        planKey: FeedPlanKey,
        cityId: String,
        token: Int,
        now: Date
    ) {
        guard !Task.isCancelled, token == feedPlanGeneration else { return }
        feedPlanTask = nil
        inFlightFeedPlanKey = nil
        let todayIso = planKey.todayIso
        guard shelvesAllowed, currentFeedPlanKey(todayIso: todayIso) == planKey else { return }
        plannedFeedKey = planKey
        plannedModules = computed.modules
        cachedResolvedFeedModules = computed.resolved
        plannedBannerIDs = Set(computed.modules.compactMap(\.bannerItemID))
        patchCachedBannerModules(for: nil, now: now)
        publishResolvedFeedLayout()
        hydrateBannersIfNeeded(for: computed.modules, cityId: cityId)
    }

    private func publishResolvedFeedLayout() {
        guard shelvesAllowed, !plannedModules.isEmpty else {
            hidePublishedFeedModules()
            return
        }
        setIfChanged(\.feedModules, to: cachedResolvedFeedModules)
        let byID = Dictionary(uniqueKeysWithValues: cachedResolvedFeedModules.map { ($0.id, $0) })
        let rawInsertions = DiscoveryFeedPlanner.placeModules(
            plannedModules,
            sectionCounts: sectionCounts,
            hasMorePages: hasMorePages
        )
        let mapped = rawInsertions.mapValues { list in
            list.compactMap { byID[$0.id] }
        }
        updateFeedInsertionMap(mapped)
    }

    private func updateFeedInsertionMap(_ mapped: [DiscoveryFeedInsertion: [ResolvedDiscoveryModule]]) {
        guard feedInsertionMap != mapped else { return }
        onWillChange()
        feedInsertionMap = mapped
        onFeedLayoutChanged()
    }

    private func patchCachedBannerModules(for updatedIDs: Set<String>?, now: Date) {
        guard !cachedResolvedFeedModules.isEmpty, !resolvedPostsCache.isEmpty else { return }
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        for index in cachedResolvedFeedModules.indices {
            patchCachedBannerModule(at: index, updatedIDs: updatedIDs, todayIso: todayIso, now: now)
        }
    }

    private func patchCachedBannerModule(
        at index: Int,
        updatedIDs: Set<String>?,
        todayIso: String,
        now: Date
    ) {
        let current = cachedResolvedFeedModules[index]
        let patched = patchBannerModule(current, updatedIDs: updatedIDs, todayIso: todayIso, now: now)
        guard patched != current else { return }
        cachedResolvedFeedModules[index] = patched
    }

    private func patchBannerModule(
        _ module: ResolvedDiscoveryModule,
        updatedIDs: Set<String>?,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryModule {
        guard case .banner(let id, let post, let label, let symbol, let kind) = module else {
            return module
        }
        if let updatedIDs, !updatedIDs.contains(post.id) {
            return module
        }
        guard let hydrated = resolvedPostsCache[post.id] else {
            return module
        }
        let trimmed = Self.trimmingExpiredShowtimes(hydrated, todayIso: todayIso, now: now)
        return .banner(id: id, post: trimmed, badgeLabel: label, badgeSymbol: symbol, badgeKind: kind)
    }

    nonisolated private static func computeFeedPlan(
        items: [LocalSearchItem],
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String>,
        baseURL: URL,
        todayIso: String,
        now: Date
    ) -> ComputedFeedPlan {
        let selected = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: dayRange,
            filterTagIds: filterTagIds,
            visibleTagIds: visibleTagIds,
            maxDayOffset: LocalEventsListViewModel.maxDayOffset,
            now: now
        )
        let resolved = selected.map { resolveModule($0, baseURL: baseURL, todayIso: todayIso, now: now) }
        return ComputedFeedPlan(modules: selected, resolved: resolved)
    }

    nonisolated private static func resolveModule(
        _ module: DiscoveryFeedModule,
        baseURL: URL,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryModule {
        switch module {
        case .shelf(let id, let title, let items):
            let posts = items.map { $0.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now) }
            return .shelf(id: id, title: title, posts: posts)
        case .banner(let id, let item, let label, let symbol, let kind):
            let post = item.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now)
            return .banner(id: id, post: post, badgeLabel: label, badgeSymbol: symbol, badgeKind: kind)
        }
    }

    private func cacheLoadedBannerPosts(
        sections: [LocalDaySection],
        appendedPosts: [Post]?
    ) -> Set<String> {
        guard !plannedBannerIDs.isEmpty else { return [] }
        if let appendedPosts {
            return cacheLoadedBannerPosts(from: appendedPosts)
        }
        var upgradedIDs: Set<String> = []
        for section in sections {
            cacheBannerMatches(in: section.posts, into: &upgradedIDs)
        }
        return upgradedIDs
    }

    private func cacheLoadedBannerPosts(from posts: [Post]) -> Set<String> {
        var upgradedIDs: Set<String> = []
        cacheBannerMatches(in: posts, into: &upgradedIDs)
        return upgradedIDs
    }

    private func cacheBannerMatches(in posts: [Post], into upgradedIDs: inout Set<String>) {
        for post in posts where plannedBannerIDs.contains(post.id) {
            recordBannerIfBetter(post, into: &upgradedIDs)
        }
    }

    private func recordBannerIfBetter(_ post: Post, into upgradedIDs: inout Set<String>) {
        guard storeBannerIfBetter(post) else { return }
        upgradedIDs.insert(post.id)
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
        var updatedIDs: Set<String> = []
        for story in stories {
            storeHydratedStory(story, into: &updatedIDs)
        }
        guard currentCityId == cityId, !updatedIDs.isEmpty else { return }
        patchCachedBannerModules(for: updatedIDs, now: Date())
        publishResolvedFeedLayout()
    }

    private func storeHydratedStory(_ story: Post, into updatedIDs: inout Set<String>) {
        guard resolvedPostsCache[story.id] != story else { return }
        resolvedPostsCache[story.id] = story
        updatedIDs.insert(story.id)
    }

    private func isDiscoveryHubStale(at now: Date = Date()) -> Bool {
        guard discoveryHub != nil, let builtKey = discoveryHubFreshnessKey else { return true }
        return builtKey != Self.hubFreshnessKey(for: now)
    }

    private func rebuildDiscoveryHubIfPresentedAndStale(now: Date = Date()) {
        guard isSearchPresented else { return }
        rebuildDiscoveryHubIfStale(now: now)
    }

    private func rebuildDiscoveryHubIfStale(now: Date = Date()) {
        guard isDiscoveryHubStale(at: now) else { return }
        rebuildDiscoveryHub(now: now)
    }

    private func rebuildDiscoveryHub(now: Date = Date()) {
        guard isSearchPresented else { return }
        guard let cityId = currentCityId, let entry = searchIndexCache[cityId] else {
            invalidateDiscoveryHub()
            setIfChanged(\.discoveryHub, to: nil)
            return
        }
        let freshnessKey = Self.hubFreshnessKey(for: now)
        let buildKey = HubBuildKey(
            cityId: cityId,
            cityName: currentCityName,
            indexRevision: entry.revision,
            freshnessKey: freshnessKey
        )
        guard inFlightHubKey != buildKey else { return }
        cancelDiscoveryHubTask()
        let token = discoveryHubGeneration
        inFlightHubKey = buildKey
        let items = entry.items
        let cityName = currentCityName
        let baseURL = self.baseURL
        discoveryHubTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }
            let resolved = Self.buildAndResolveHub(
                items: items,
                cityName: cityName,
                baseURL: baseURL,
                todayIso: freshnessKey.isoDay,
                now: now
            )
            guard !Task.isCancelled else { return }
            await self?.finishDiscoveryHubBuild(resolved, buildKey: buildKey, token: token)
        }
    }

    private func finishDiscoveryHubBuild(
        _ resolved: ResolvedDiscoveryHub,
        buildKey: HubBuildKey,
        token: Int
    ) {
        guard !Task.isCancelled, token == discoveryHubGeneration else { return }
        discoveryHubTask = nil
        inFlightHubKey = nil
        guard currentCityId == buildKey.cityId,
              currentCityName == buildKey.cityName,
              searchIndexCache[buildKey.cityId]?.revision == buildKey.indexRevision else { return }
        discoveryHubFreshnessKey = buildKey.freshnessKey
        setIfChanged(\.discoveryHub, to: resolved)
    }

    nonisolated private static func hubFreshnessKey(for now: Date) -> HubFreshnessKey {
        HubFreshnessKey(
            isoDay: AppConstants.isoDayFormatter.string(from: now),
            bucket: Int(floor(now.timeIntervalSince1970 / hubFreshnessBucketSeconds))
        )
    }

    nonisolated private static func buildAndResolveHub(
        items: [LocalSearchItem],
        cityName: String,
        baseURL: URL,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryHub {
        let data = DiscoveryHubBuilder.build(
            items: items,
            cityName: cityName,
            todayIso: todayIso,
            now: now
        )
        return resolveHub(data, baseURL: baseURL, todayIso: todayIso, now: now)
    }

    nonisolated private static func resolveHub(
        _ data: DiscoveryHubData,
        baseURL: URL,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryHub {
        ResolvedDiscoveryHub(
            categories: data.categories,
            mixShelf: data.mixShelf.map { resolveHubShelf($0, baseURL: baseURL, todayIso: todayIso, now: now) },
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
            newestShelf: data.newestShelf.map { resolveHubShelf($0, baseURL: baseURL, todayIso: todayIso, now: now) },
            categoryShelves: data.categoryShelves.map { resolveHubShelf($0, baseURL: baseURL, todayIso: todayIso, now: now) }
        )
    }

    nonisolated private static func resolveHubShelf(
        _ shelf: DiscoveryHubShelf,
        baseURL: URL,
        todayIso: String,
        now: Date
    ) -> ResolvedDiscoveryShelf {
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
        cancelSearchExecution()
        guard hasActiveSearchQuery else {
            clearSearchMatches()
            return
        }
        executeSearchNow()
    }

    private func executeSearchNow() {
        cancelSearchExecution()
        let query = collapsedSearchQuery
        guard query.count >= PolishFuzzyMatcher.minimumQueryLength else {
            clearSearchMatches()
            return
        }
        guard let cityId = currentCityId, let entry = searchIndexCache[cityId] else {
            clearSearchMatches()
            return
        }
        let token = searchExecutionGeneration
        let now = Date()
        let window = makeFilterWindow(from: now)
        let ignoreFilters = ignoreFiltersInSearch
        let prepared = entry.prepared
        let baseURL = self.baseURL
        // Keep debouncing true during off-main matching to avoid flashing an empty state.
        setIfChanged(\.isSearchDebouncing, to: true)
        searchExecutionTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }
            let output = Self.computeSearchResults(
                query: query,
                prepared: prepared,
                window: window,
                ignoreFilters: ignoreFilters,
                baseURL: baseURL,
                now: now
            )
            guard !Task.isCancelled else { return }
            await self?.finishSearchExecution(output, token: token)
        }
    }

    private func finishSearchExecution(_ output: SearchExecutionOutput, token: Int) {
        guard !Task.isCancelled, token == searchExecutionGeneration else { return }
        searchExecutionTask = nil
        setIfChanged(\.isSearchDebouncing, to: false)
        setIfChanged(\.inFilterCount, to: output.inFilterCount)
        setIfChanged(\.outsideFilterCount, to: output.outsideFilterCount)
        setIfChanged(\.searchResultDateLabels, to: output.dateLabels)
        setIfChanged(\.searchResultPosts, to: output.posts)
        let totalCount = ignoreFiltersInSearch
            ? (output.inFilterCount + output.outsideFilterCount)
            : output.inFilterCount
        scheduleSearchAnalytics(query: output.query, resultsCount: totalCount)
    }

    private func scheduleSearchAnalytics(query: String, resultsCount: Int) {
        cancelSearchAnalytics()
        if pendingImmediateAnalyticsReport {
            pendingImmediateAnalyticsReport = false
            reportSearchIfNeeded(query: query, resultsCount: resultsCount)
            return
        }
        analyticsSearchTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Self.analyticsSearchDebounceMs))
            guard !Task.isCancelled, let self else { return }
            self.analyticsSearchTask = nil
            self.reportSearchIfNeeded(query: query, resultsCount: resultsCount)
        }
    }

    private func reportSearchIfNeeded(query: String, resultsCount: Int) {
        guard isSearchPresented, collapsedSearchQuery == query, lastReportedSearchQuery != query else { return }
        lastReportedSearchQuery = query
        ProductAnalytics.search(
            surface: "events_list_local",
            queryLength: query.count,
            resultsCount: resultsCount
        )
    }

    private func cancelSearchAnalytics() {
        analyticsSearchTask?.cancel()
        analyticsSearchTask = nil
    }

    private func resetSearchAnalytics() {
        cancelSearchAnalytics()
        lastReportedSearchQuery = nil
        pendingImmediateAnalyticsReport = false
    }

    private func clearSearchMatches() {
        cancelSearchExecution()
        cancelSearchAnalytics()
        setIfChanged(\.isSearchDebouncing, to: false)
        setIfChanged(\.inFilterCount, to: 0)
        setIfChanged(\.outsideFilterCount, to: 0)
        setIfChanged(\.searchResultDateLabels, to: [:])
        setIfChanged(\.searchResultPosts, to: [])
    }

    nonisolated private static func computeSearchResults(
        query: String,
        prepared: [PreparedSearchDocument],
        window: FilterWindow,
        ignoreFilters: Bool,
        baseURL: URL,
        now: Date
    ) -> SearchExecutionOutput {
        let todayIso = AppConstants.isoDayFormatter.string(from: now)
        let liveDocs = prepared.filter { $0.item.isLive(todayIso: todayIso, now: now) }
        let allMatches = PolishFuzzyMatcher.search(query: query, in: liveDocs)
        let partitioned = partitionMatches(
            allMatches,
            window: window,
            ignoreFilters: ignoreFilters,
            limit: maxDisplayedSearchResults
        )
        let posts = partitioned.displayed.map { $0.item.toPreviewPost(baseURL: baseURL, todayIso: todayIso, now: now) }
        let datePairs = posts.map { ($0.id, DiscoveryDateLabel.format(post: $0, now: now)) }
        let dateLabels = Dictionary(datePairs, uniquingKeysWith: { first, _ in first })
        return SearchExecutionOutput(
            query: query,
            inFilterCount: partitioned.inFilterCount,
            outsideFilterCount: partitioned.outsideCount,
            posts: posts,
            dateLabels: dateLabels
        )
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
        return .updated(etag: etag, items: response.items, prepared: prepared)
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
        window: FilterWindow,
        ignoreFilters: Bool,
        limit: Int
    ) -> SearchPartition {
        var result = SearchPartition()
        result.displayed.reserveCapacity(min(matches.count, limit))
        for match in matches {
            recordPartition(match, window: window, ignoreFilters: ignoreFilters, limit: limit, into: &result)
        }
        return result
    }

    nonisolated private static func recordPartition(
        _ match: SearchMatch,
        window: FilterWindow,
        ignoreFilters: Bool,
        limit: Int,
        into result: inout SearchPartition
    ) {
        let inWindow = itemMatchesWindow(match.item, window: window)
        if inWindow {
            result.inFilterCount += 1
        } else {
            result.outsideCount += 1
        }
        guard (ignoreFilters || inWindow), result.displayed.count < limit else { return }
        result.displayed.append(match)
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
