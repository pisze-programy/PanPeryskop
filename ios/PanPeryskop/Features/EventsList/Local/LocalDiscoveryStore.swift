import Foundation

@MainActor
final class LocalDiscoveryStore {
    private(set) var featuredShelfPosts: [Post] = []
    private(set) var newestShelfPosts: [Post] = []
    private(set) var highlightedIDs: Set<String> = []
    private(set) var midFeedShelfDayIndex: Int?
    private(set) var isSearchPresented = false
    private(set) var searchQuery = ""
    private(set) var ignoreFiltersInSearch = false
    private(set) var searchResultPosts: [Post] = []
    private(set) var inFilterCount = 0
    private(set) var outsideFilterCount = 0
    private(set) var isLoadingSearchIndex = false
    private(set) var isSearchDebouncing = false
    private(set) var searchError: String?

    nonisolated static let minimumShelfCards = 3
    nonisolated static let maximumShelfCards = 8

    nonisolated private static let cinemaTagId = "filmy"
    nonisolated private static let maxNarrowDaySpan = 2
    nonisolated private static let maxPerTitle = 1
    nonisolated private static let maxPerVenue = 2
    nonisolated private static let titleStemMaxLength = 32
    private static let searchDebounceMs = 60
    private static let searchErrorText = "Nie udało się załadować wyszukiwarki. Spróbuj ponownie."
    private static let fallbackBaseURL = URL(string: "https://api.panperyskop.app")!

    private struct SearchIndexEntry: Sendable {
        let etag: String?
        let items: [LocalSearchItem]
        let prepared: [PreparedSearchDocument]
    }

    private struct DiversityState {
        var seenIDs: Set<String> = []
        var titleCounts: [String: Int] = [:]
        var venueCounts: [String: Int] = [:]
        var selected: [Post] = []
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

    private let onWillChange: () -> Void
    private let baseURL: URL
    private var currentCityId: String?
    private var currentDayRange: DayRange = .defaultOpen
    private var currentFilterTagIds: Set<String>?
    private var currentVisibleTagIds: Set<String> = []
    private var sectionCounts: [(day: String, count: Int)] = []
    private var hasScrolledPastTop = false
    private var pendingFeaturedShelfPosts: [Post]?
    private var highlightsCache: [String: LocalHighlightsResponse] = [:]
    private var searchIndexCache: [String: SearchIndexEntry] = [:]
    private var resolvedPostsCache: [String: Post] = [:]
    private var highlightsGeneration = 0
    private var searchIndexGeneration = 0
    private var highlightsLoadingCityId: String?
    private var searchIndexLoadingCityId: String?
    private var highlightsTask: Task<Void, Never>?
    private var searchIndexTask: Task<Void, Never>?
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

    func syncContext(
        cityId: String,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String>,
        forceRefreshHighlights: Bool = false
    ) {
        let cityChanged = currentCityId != cityId
        currentCityId = cityId
        currentDayRange = dayRange
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = visibleTagIds
        handleCityTransitionIfNeeded(cityChanged, cityId: cityId)
        resetOverrideIfUnfiltered()
        recomputeShelves(allowDeferral: false)
        loadHighlightsIfNeeded(cityId: cityId, force: forceRefreshHighlights)
        refreshSearchAfterContextChange(cityChanged: cityChanged, cityId: cityId)
    }

    func syncTags(_ filterTagIds: Set<String>?, visibleTagIds: Set<String>? = nil) {
        let nextVisible = visibleTagIds ?? currentVisibleTagIds
        guard currentFilterTagIds != filterTagIds || currentVisibleTagIds != nextVisible else { return }
        currentFilterTagIds = filterTagIds
        currentVisibleTagIds = nextVisible
        resetOverrideIfUnfiltered()
        recomputeShelves(allowDeferral: false)
        recomputeSearchImmediatelyIfActive()
    }

    func updateSections(_ sections: [LocalDaySection]) {
        let pairs = sections.map { (day: $0.isoDay, posts: $0.posts) }
        sectionCounts = sections.map { (day: $0.isoDay, count: $0.posts.count) }
        let nextHighlighted = HighlightDistributor.highlightedIDs(for: pairs)
        setIfChanged(\.highlightedIDs, to: nextHighlighted)
        updateMidFeedShelfIndex()
    }

    func updateScrolledPastTop(_ scrolledPastTop: Bool) {
        guard hasScrolledPastTop != scrolledPastTop else { return }
        hasScrolledPastTop = scrolledPastTop
        guard !scrolledPastTop else { return }
        commitPendingFeaturedShelf()
    }

    func openSearch() {
        setIfChanged(\.isSearchPresented, to: true)
        recomputeShelves(allowDeferral: false)
        if let cityId = currentCityId {
            ensureSearchIndexLoaded(cityId: cityId)
        }
        recomputeSearchImmediatelyIfActive()
    }

    func dismissSearch() {
        cancelSearchDebounce()
        setIfChanged(\.isSearchPresented, to: false)
        setIfChanged(\.searchQuery, to: "")
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        setIfChanged(\.searchError, to: nil)
        clearSearchMatches()
        hasScrolledPastTop = false
        recomputeShelves(allowDeferral: false)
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
        guard let endOffset = range.endOffset else { return false }
        let inclusiveSpan = max(0, endOffset - range.startOffset) + 1
        return inclusiveSpan <= maxNarrowDaySpan
    }

    nonisolated static func isCinemaOnlyFilter(
        _ filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        if let filterTagIds {
            return filterTagIds == [cinemaTagId]
        }
        return visibleTagIds == [cinemaTagId]
    }

    nonisolated static func shouldShowShelves(
        isSearchPresented: Bool,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTagIds: Set<String> = []
    ) -> Bool {
        guard !isSearchPresented else { return false }
        guard !isNarrowDayRange(dayRange) else { return false }
        return !isCinemaOnlyFilter(filterTagIds, visibleTagIds: visibleTagIds)
    }

    nonisolated static func selectShelfPosts(
        from candidates: [Post],
        filterTagIds: Set<String>?,
        excluding excludedIDs: Set<String> = []
    ) -> [Post] {
        var state = DiversityState()
        for post in candidates {
            appendShelfCandidate(post, filterTagIds: filterTagIds, excludedIDs: excludedIDs, state: &state)
        }
        return state.selected.count >= minimumShelfCards ? state.selected : []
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
        highlightsGeneration += 1
        highlightsTask?.cancel()
        highlightsTask = nil
        highlightsLoadingCityId = nil
        searchIndexGeneration += 1
        searchIndexTask?.cancel()
        searchIndexTask = nil
        searchIndexLoadingCityId = nil
        cancelSearchDebounce()
        hasScrolledPastTop = false
        pendingFeaturedShelfPosts = nil
        setIfChanged(\.ignoreFiltersInSearch, to: false)
        setIfChanged(\.searchError, to: nil)
        setIfChanged(\.isLoadingSearchIndex, to: false)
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

    private func loadHighlightsIfNeeded(cityId: String, force: Bool) {
        if !force, highlightsCache[cityId] != nil {
            return
        }
        if !force, highlightsTask != nil, highlightsLoadingCityId == cityId {
            return
        }
        highlightsGeneration += 1
        let token = highlightsGeneration
        highlightsLoadingCityId = cityId
        highlightsTask?.cancel()
        highlightsTask = Task { [weak self] in
            let response = try? await APIClient.fetchHighlights(cityId: cityId)
            guard !Task.isCancelled, let self, token == self.highlightsGeneration else { return }
            self.highlightsTask = nil
            self.highlightsLoadingCityId = nil
            guard let response else { return }
            self.storeHighlights(response, for: cityId)
        }
    }

    private func storeHighlights(_ response: LocalHighlightsResponse, for cityId: String) {
        highlightsCache[cityId] = response
        cacheHydratedPosts(response.featured)
        cacheHydratedPosts(response.newest)
        guard currentCityId == cityId else { return }
        recomputeShelves(allowDeferral: true)
    }

    private func cacheHydratedPosts(_ posts: [Post]) {
        for post in posts where post.link_url != nil || post.showtime_booking != nil {
            resolvedPostsCache[post.id] = post
        }
    }

    private func recomputeShelves(allowDeferral: Bool) {
        guard shelvesAllowed, let cityId = currentCityId, let response = highlightsCache[cityId] else {
            pendingFeaturedShelfPosts = nil
            setIfChanged(\.featuredShelfPosts, to: [])
            setIfChanged(\.newestShelfPosts, to: [])
            updateMidFeedShelfIndex()
            return
        }
        let nextFeatured = Self.selectShelfPosts(
            from: response.featured,
            filterTagIds: currentFilterTagIds
        )
        let nextNewest = Self.selectShelfPosts(
            from: response.newest,
            filterTagIds: currentFilterTagIds,
            excluding: Set(nextFeatured.map(\.id))
        )
        applyFeaturedShelf(nextFeatured, allowDeferral: allowDeferral)
        setIfChanged(\.newestShelfPosts, to: nextNewest)
        updateMidFeedShelfIndex()
    }

    private func applyFeaturedShelf(_ nextFeatured: [Post], allowDeferral: Bool) {
        if allowDeferral, hasScrolledPastTop, featuredShelfPosts.isEmpty, !nextFeatured.isEmpty {
            pendingFeaturedShelfPosts = nextFeatured
            return
        }
        pendingFeaturedShelfPosts = nil
        setIfChanged(\.featuredShelfPosts, to: nextFeatured)
    }

    private func commitPendingFeaturedShelf() {
        guard let pending = pendingFeaturedShelfPosts else { return }
        pendingFeaturedShelfPosts = nil
        guard shelvesAllowed else { return }
        setIfChanged(\.featuredShelfPosts, to: pending)
    }

    private func updateMidFeedShelfIndex() {
        let nextIndex = computeMidFeedShelfIndex()
        setIfChanged(\.midFeedShelfDayIndex, to: nextIndex)
    }

    private func computeMidFeedShelfIndex() -> Int? {
        guard shelvesAllowed, newestShelfPosts.count >= Self.minimumShelfCards else {
            return nil
        }
        return HighlightDistributor.midFeedShelfInsertionDayIndex(for: sectionCounts)
    }

    private func refreshSearchAfterContextChange(cityChanged: Bool, cityId: String) {
        guard isSearchPresented else { return }
        if cityChanged {
            ensureSearchIndexLoaded(cityId: cityId)
        }
        recomputeSearchImmediatelyIfActive()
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
            searchIndexCache[cityId] = entry
            setIfChanged(\.searchError, to: nil)
            recomputeSearchImmediatelyIfActive()
        case .notModified(let newEtag):
            refreshCachedEtag(newEtag, for: cityId)
            setIfChanged(\.searchError, to: nil)
            recomputeSearchImmediatelyIfActive()
        case .failed:
            handleSearchIndexFailure(cityId: cityId)
        }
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

    nonisolated private static func appendShelfCandidate(
        _ post: Post,
        filterTagIds: Set<String>?,
        excludedIDs: Set<String>,
        state: inout DiversityState
    ) {
        guard state.selected.count < maximumShelfCards else { return }
        guard isEligibleShelfPost(post, filterTagIds: filterTagIds, excludedIDs: excludedIDs) else { return }
        guard !state.seenIDs.contains(post.id) else { return }
        let titleKey = normalizedTitleStem(for: post)
        let venueKey = normalizedVenueKey(for: post)
        guard respectsDiversityCap(titleKey: titleKey, venueKey: venueKey, state: state) else { return }
        state.seenIDs.insert(post.id)
        incrementCount(titleKey, in: &state.titleCounts)
        incrementCount(venueKey, in: &state.venueCounts)
        state.selected.append(post)
    }

    nonisolated private static func isEligibleShelfPost(
        _ post: Post,
        filterTagIds: Set<String>?,
        excludedIDs: Set<String>
    ) -> Bool {
        guard !excludedIDs.contains(post.id) else { return false }
        guard post.isLocalListEvent else { return false }
        guard post.is_sold_out != true else { return false }
        guard !EventSignalBadge.isCinemaSource(post.source) else { return false }
        return tagsMatchFilter(post.tags ?? [], filterTagIds: filterTagIds)
    }

    nonisolated private static func tagsMatchFilter(_ tags: [String], filterTagIds: Set<String>?) -> Bool {
        guard let filterTagIds, !filterTagIds.isEmpty else { return true }
        return tags.contains { filterTagIds.contains($0) }
    }

    nonisolated private static func respectsDiversityCap(
        titleKey: String,
        venueKey: String,
        state: DiversityState
    ) -> Bool {
        if !titleKey.isEmpty, state.titleCounts[titleKey, default: 0] >= maxPerTitle {
            return false
        }
        if !venueKey.isEmpty, state.venueCounts[venueKey, default: 0] >= maxPerVenue {
            return false
        }
        return true
    }

    nonisolated private static func incrementCount(_ key: String, in counts: inout [String: Int]) {
        guard !key.isEmpty else { return }
        counts[key, default: 0] += 1
    }

    nonisolated private static func normalizedTitleStem(for post: Post) -> String {
        let joined = PolishFuzzyMatcher.tokenize(post.eventInfo.title).joined(separator: " ")
        return String(joined.prefix(titleStemMaxLength)).trimmingCharacters(in: .whitespaces)
    }

    nonisolated private static func normalizedVenueKey(for post: Post) -> String {
        let candidate = post.clubNight?.venue ?? (post.isRun ? post.runCity : post.eventInfo.venue)
        guard let raw = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return ""
        }
        let primary = raw.split(separator: ",", maxSplits: 1).first.map(String.init) ?? raw
        return PolishFuzzyMatcher.tokenize(primary).joined(separator: " ")
    }
}
