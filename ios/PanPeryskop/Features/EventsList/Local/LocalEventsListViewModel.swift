import Foundation

@MainActor
final class LocalEventsListViewModel: ObservableObject {
    @Published private(set) var sections: [LocalDaySection] = []
    @Published private(set) var tagCounts: [String: Int] = [:]
    @Published private(set) var availableDayCounts: [String: Int] = [:]
    @Published private(set) var hasLoadedCalendarScope = false
    @Published private(set) var loadedCalendarScope: String?
    @Published private(set) var isInitialLoading = false
    @Published private(set) var isLoadingMore = false
    @Published private(set) var hasMore = false
    @Published private(set) var hasLoadMoreFailed = false
    @Published private(set) var errorMessage: String?

    nonisolated static let restaurantTagId = "restauracje"
    nonisolated static let maxDayOffset = AppConstants.localEventsHorizonDays - 1

    nonisolated private static let pageLimit = 60
    nonisolated private static let maxEmptyPagesPerBatch = 5
    nonisolated private static let retryDelaysMs = [0, 180, 400]
    private static let loadErrorText = "Coś poszło nie tak, spróbuj ponownie"

    private struct BatchFetchResult: Sendable {
        let posts: [Post]
        let nextCursor: String?
        let hasMore: Bool
        let failed: Bool
    }

    nonisolated static func effectiveTagsParam(_ selectedTagsParam: String?, visibleTags: [TagPill]) -> String? {
        guard let selectedTagsParam, !selectedTagsParam.isEmpty else { return nil }
        let remaining = nonRestaurantTagIDs(from: selectedTagsParam)
        if !remaining.isEmpty {
            return remaining.joined(separator: ",")
        }
        let fallback = visibleTags.map(\.id).sorted()
        return fallback.isEmpty ? nil : fallback.joined(separator: ",")
    }

    nonisolated static func effectiveFilterTagIds(_ selectedTagsParam: String?, visibleTags: [TagPill]) -> Set<String>? {
        guard let selectedTagsParam, !selectedTagsParam.isEmpty else { return nil }
        let remaining = Set(nonRestaurantTagIDs(from: selectedTagsParam))
        guard !remaining.isEmpty else { return nil }
        let visibleIds = Set(visibleTags.map(\.id))
        if !visibleIds.isEmpty, remaining == visibleIds {
            return nil
        }
        return remaining
    }

    private var loadedPostsByDay: [String: [Post]] = [:]
    private var loadedPostsById: [String: Post] = [:]
    private var seenPostIds: Set<String> = []
    private lazy var discovery = LocalDiscoveryStore { [weak self] in
        self?.objectWillChange.send()
    }
    private var serverTagCounts: [String: Int] = [:]
    private var nextCursor: String?
    private var currentCity: City?
    private var currentStartOffset = 0
    private var currentEndOffset: Int?
    private var currentTagsParam: String?
    private var currentFromDay = ""
    private var currentToDay = ""
    private var currentReferenceDate = Date()
    private var filterTagIds: Set<String>?
    private var loadedCalendarCityId: String?
    private var loadedCalendarTagsParam: String?
    private var loadedCalendarDay = ""
    private var hasLoadedScope = false
    private var generation = 0
    private var calendarGeneration = 0
    private var tagCountsGeneration = 0
    private var activeTask: Task<Void, Never>?
    private var calendarTask: Task<Void, Never>?
    private var tagCountsTask: Task<Void, Never>?

    var feedModules: [ResolvedDiscoveryModule] { discovery.feedModules }
    var feedInsertionMap: [DiscoveryFeedInsertion: [ResolvedDiscoveryModule]] { discovery.feedInsertionMap }
    var discoveryHub: ResolvedDiscoveryHub? { discovery.discoveryHub }
    var highlightedIDs: Set<String> { discovery.highlightedIDs }
    var isSearchPresented: Bool { discovery.isSearchPresented }
    var collapsedSearchQuery: String { discovery.collapsedSearchQuery }
    var ignoreFiltersInSearch: Bool { discovery.ignoreFiltersInSearch }
    var searchResultPosts: [Post] { discovery.searchResultPosts }
    var inFilterSearchCount: Int { discovery.inFilterCount }
    var outsideFilterSearchCount: Int { discovery.outsideFilterCount }
    var isLoadingSearchIndex: Bool { discovery.isLoadingSearchIndex }
    var isSearchDebouncing: Bool { discovery.isSearchDebouncing }
    var searchError: String? { discovery.searchError }

    var searchQuery: String {
        get { discovery.searchQuery }
        set { discovery.setSearchQuery(newValue) }
    }

    func inlineDiscoveryModules(sectionIndex: Int, rowIndex: Int) -> [ResolvedDiscoveryModule] {
        discovery.inlineModules(sectionIndex: sectionIndex, rowIndex: rowIndex)
    }

    func trailingDiscoveryModules(afterSectionIndex sectionIndex: Int) -> [ResolvedDiscoveryModule] {
        discovery.trailingModules(afterSectionIndex: sectionIndex)
    }

    func selectHubQuery(_ raw: String) {
        discovery.selectHubQuery(raw)
    }

    func openSearch() {
        discovery.openSearch()
    }

    func dismissSearch() {
        discovery.dismissSearch()
    }

    func setIgnoreFiltersInSearch(_ ignore: Bool) {
        discovery.setIgnoreFiltersInSearch(ignore)
    }

    func retrySearchIndex() {
        discovery.retrySearchIndex()
    }

    func resolveFullPost(for post: Post) async -> Post? {
        await discovery.resolveFullPost(for: post) { [weak self] id in
            self?.loadedPostsById[id]
        }
    }

    func loadIfNeeded(
        city: City,
        tags: String?,
        dayRange: DayRange = .defaultOpen,
        visibleTags: [TagPill] = []
    ) {
        let clampedRange = dayRange.clamped(maxOffset: Self.maxDayOffset)
        let nextFilter = Self.effectiveFilterTagIds(tags, visibleTags: visibleTags)
        let nextTagsParam = Self.serverTagsParam(from: nextFilter)
        filterTagIds = nextFilter
        syncDiscoveryContext(
            city: city,
            dayRange: clampedRange,
            filterTagIds: nextFilter,
            visibleTags: visibleTags,
            forceRefresh: false
        )
        if isSameScopeActiveOrLoaded(cityId: city.id, dayRange: clampedRange, tagsParam: nextTagsParam) {
            return
        }
        startInitialLoad(city: city, dayRange: clampedRange, tagsParam: nextTagsParam, preserveSections: false)
    }

    func loadInitial(
        city: City,
        tags: String?,
        dayRange: DayRange = .defaultOpen,
        visibleTags: [TagPill] = []
    ) {
        let clampedRange = dayRange.clamped(maxOffset: Self.maxDayOffset)
        let nextFilter = Self.effectiveFilterTagIds(tags, visibleTags: visibleTags)
        let nextTagsParam = Self.serverTagsParam(from: nextFilter)
        filterTagIds = nextFilter
        syncDiscoveryContext(
            city: city,
            dayRange: clampedRange,
            filterTagIds: nextFilter,
            visibleTags: visibleTags,
            forceRefresh: false
        )
        startInitialLoad(city: city, dayRange: clampedRange, tagsParam: nextTagsParam, preserveSections: false)
    }

    func syncTags(_ nextFilterTagIds: Set<String>?, visibleTags: [TagPill]? = nil) {
        let visibleIds = visibleTags.map { Set($0.map(\.id)) }
        discovery.syncTags(nextFilterTagIds, visibleTagIds: visibleIds)
        guard filterTagIds != nextFilterTagIds else { return }
        filterTagIds = nextFilterTagIds
        let nextTagsParam = Self.serverTagsParam(from: nextFilterTagIds)
        guard let city = currentCity else { return }
        let activeRange = DayRange(startOffset: currentStartOffset, endOffset: currentEndOffset)
        startInitialLoad(city: city, dayRange: activeRange, tagsParam: nextTagsParam, preserveSections: false)
    }

    func refresh(
        city: City,
        tags: String?,
        dayRange: DayRange = .defaultOpen,
        visibleTags: [TagPill] = []
    ) async {
        let clampedRange = dayRange.clamped(maxOffset: Self.maxDayOffset)
        let nextFilter = Self.effectiveFilterTagIds(tags, visibleTags: visibleTags)
        let nextTagsParam = Self.serverTagsParam(from: nextFilter)
        filterTagIds = nextFilter
        syncDiscoveryContext(
            city: city,
            dayRange: clampedRange,
            filterTagIds: nextFilter,
            visibleTags: visibleTags,
            forceRefresh: true
        )
        let task = beginInitialLoad(
            city: city,
            dayRange: clampedRange,
            tagsParam: nextTagsParam,
            preserveSections: true
        )
        await task.value
    }

    func loadMoreIfNeeded(
        currentSection: LocalDaySection,
        city: City,
        tags: String?,
        dayRange: DayRange = .defaultOpen
    ) {
        guard hasMore, !isInitialLoading, !isLoadingMore, !hasLoadMoreFailed else { return }
        loadMore(city: city, tags: tags, dayRange: dayRange)
    }

    func loadMore(city: City, tags: String?, dayRange: DayRange = .defaultOpen) {
        let clampedRange = dayRange.clamped(maxOffset: Self.maxDayOffset)
        guard currentCity?.id == city.id,
              currentStartOffset == clampedRange.startOffset,
              currentEndOffset == clampedRange.endOffset,
              hasMore,
              let cursor = nextCursor,
              !isInitialLoading,
              !isLoadingMore,
              !hasLoadMoreFailed else { return }
        generation += 1
        let token = generation
        let fromDay = currentFromDay
        let toDay = currentToDay
        let tagsParam = currentTagsParam
        activeTask?.cancel()
        isLoadingMore = true
        activeTask = Task { [weak self] in
            await self?.performLoadMore(
                cityId: city.id,
                fromDay: fromDay,
                toDay: toDay,
                tagsParam: tagsParam,
                cursor: cursor,
                token: token
            )
        }
    }

    func retryLoadMore(city: City, tags: String?, dayRange: DayRange = .defaultOpen) {
        hasLoadMoreFailed = false
        loadMore(city: city, tags: tags, dayRange: dayRange)
    }

    private func isSameScopeActiveOrLoaded(
        cityId: String,
        dayRange: DayRange,
        tagsParam: String?
    ) -> Bool {
        guard currentCity?.id == cityId,
              currentStartOffset == dayRange.startOffset,
              currentEndOffset == dayRange.endOffset,
              currentTagsParam == tagsParam,
              errorMessage == nil else { return false }
        return hasLoadedScope || isInitialLoading || isLoadingMore
    }

    private func startInitialLoad(
        city: City,
        dayRange: DayRange,
        tagsParam: String?,
        preserveSections: Bool
    ) {
        _ = beginInitialLoad(
            city: city,
            dayRange: dayRange,
            tagsParam: tagsParam,
            preserveSections: preserveSections
        )
    }

    private func beginInitialLoad(
        city: City,
        dayRange: DayRange,
        tagsParam: String?,
        preserveSections: Bool
    ) -> Task<Void, Never> {
        activeTask?.cancel()
        generation += 1
        let token = generation
        let referenceDate = Date()
        let clampedRange = dayRange.clamped(maxOffset: Self.maxDayOffset)
        let resolvedEndOffset = clampedRange.resolvedEnd(maxOffset: Self.maxDayOffset)
        let fromDay = Self.dayString(offset: clampedRange.startOffset, from: referenceDate)
        let toDay = Self.dayString(offset: resolvedEndOffset, from: referenceDate)
        let calendarFromDay = Self.dayString(offset: 0, from: referenceDate)
        let calendarToDay = Self.dayString(offset: Self.maxDayOffset, from: referenceDate)
        let tagScopeChanged = currentCity?.id != city.id
            || currentStartOffset != clampedRange.startOffset
            || currentEndOffset != clampedRange.endOffset
            || currentFromDay != fromDay
            || currentToDay != toDay
        let calendarScopeChanged = loadedCalendarCityId != city.id
            || loadedCalendarTagsParam != tagsParam
            || loadedCalendarDay != calendarFromDay
        prepareInitialState(
            city: city,
            dayRange: clampedRange,
            tagsParam: tagsParam,
            fromDay: fromDay,
            toDay: toDay,
            calendarFromDay: calendarFromDay,
            referenceDate: referenceDate,
            tagScopeChanged: tagScopeChanged,
            calendarScopeChanged: calendarScopeChanged,
            preserveSections: preserveSections
        )
        startMetadataLoads(
            cityId: city.id,
            fromDay: fromDay,
            toDay: toDay,
            calendarFromDay: calendarFromDay,
            calendarToDay: calendarToDay,
            tagsParam: tagsParam,
            reloadCalendar: calendarScopeChanged || preserveSections || (!hasLoadedCalendarScope && calendarTask == nil),
            reloadTagCounts: tagScopeChanged || preserveSections || (serverTagCounts.isEmpty && tagCountsTask == nil)
        )
        let task = Task<Void, Never> { [weak self] in
            await self?.fetchAndApplyInitialBatch(
                cityId: city.id,
                fromDay: fromDay,
                toDay: toDay,
                tagsParam: tagsParam,
                preserveSections: preserveSections,
                token: token
            )
        }
        activeTask = task
        return task
    }

    private func fetchAndApplyInitialBatch(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?,
        preserveSections: Bool,
        token: Int
    ) async {
        let result = await Self.fetchPageBatch(
            cityId: cityId,
            fromDay: fromDay,
            toDay: toDay,
            tagsParam: tagsParam,
            startCursor: nil
        )
        guard !Task.isCancelled, token == generation else { return }
        applyInitialBatch(result, preserveSections: preserveSections)
    }

    private func prepareInitialState(
        city: City,
        dayRange: DayRange,
        tagsParam: String?,
        fromDay: String,
        toDay: String,
        calendarFromDay: String,
        referenceDate: Date,
        tagScopeChanged: Bool,
        calendarScopeChanged: Bool,
        preserveSections: Bool
    ) {
        currentCity = city
        currentStartOffset = dayRange.startOffset
        currentEndOffset = dayRange.endOffset
        currentTagsParam = tagsParam
        currentFromDay = fromDay
        currentToDay = toDay
        currentReferenceDate = referenceDate
        nextCursor = nil
        hasLoadedScope = false
        hasMore = false
        hasLoadMoreFailed = false
        errorMessage = nil
        resetTagCountsIfNeeded(tagScopeChanged)
        resetCalendarIfNeeded(
            changed: calendarScopeChanged,
            cityId: city.id,
            tagsParam: tagsParam,
            calendarFromDay: calendarFromDay
        )
        resetSectionsIfNeeded(preserveSections: preserveSections)
        isInitialLoading = sections.isEmpty
        isLoadingMore = !sections.isEmpty
    }

    private func resetTagCountsIfNeeded(_ changed: Bool) {
        guard changed else { return }
        serverTagCounts = [:]
        tagCounts = [:]
    }

    private func resetCalendarIfNeeded(
        changed: Bool,
        cityId: String,
        tagsParam: String?,
        calendarFromDay: String
    ) {
        guard changed else { return }
        loadedCalendarCityId = cityId
        loadedCalendarTagsParam = tagsParam
        loadedCalendarDay = calendarFromDay
        hasLoadedCalendarScope = false
        loadedCalendarScope = nil
        availableDayCounts = [:]
    }

    private func resetSectionsIfNeeded(preserveSections: Bool) {
        guard !preserveSections else { return }
        loadedPostsByDay = [:]
        loadedPostsById = [:]
        seenPostIds = []
        sections = []
        discovery.updateSections([], hasMorePages: false)
    }

    private func applyInitialBatch(_ result: BatchFetchResult, preserveSections: Bool) {
        isInitialLoading = false
        isLoadingMore = false
        if result.failed && result.posts.isEmpty {
            handleInitialFailure(preserveSections: preserveSections)
            return
        }
        loadedPostsByDay = [:]
        loadedPostsById = [:]
        seenPostIds = []
        appendPosts(result.posts)
        nextCursor = result.nextCursor
        hasMore = result.hasMore && result.nextCursor != nil
        hasLoadedScope = true
        rebuildSections()
        rebuildTagCounts()
    }

    private func handleInitialFailure(preserveSections: Bool) {
        hasMore = false
        discovery.updateHasMorePages(false)
        if !preserveSections || sections.isEmpty {
            errorMessage = Self.loadErrorText
        }
    }

    private func performLoadMore(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?,
        cursor: String,
        token: Int
    ) async {
        let result = await Self.fetchPageBatch(
            cityId: cityId,
            fromDay: fromDay,
            toDay: toDay,
            tagsParam: tagsParam,
            startCursor: cursor
        )
        guard !Task.isCancelled, token == generation else { return }
        isLoadingMore = false
        if result.failed {
            nextCursor = result.nextCursor ?? nextCursor
            hasLoadMoreFailed = true
            return
        }
        hasLoadMoreFailed = false
        appendPosts(result.posts)
        nextCursor = result.nextCursor
        hasMore = result.hasMore && result.nextCursor != nil
        rebuildSections()
        rebuildTagCounts()
    }

    private func startMetadataLoads(
        cityId: String,
        fromDay: String,
        toDay: String,
        calendarFromDay: String,
        calendarToDay: String,
        tagsParam: String?,
        reloadCalendar: Bool,
        reloadTagCounts: Bool
    ) {
        if reloadCalendar {
            startCalendarLoad(
                cityId: cityId,
                fromDay: calendarFromDay,
                toDay: calendarToDay,
                tagsParam: tagsParam
            )
        }
        if reloadTagCounts {
            startTagCountsLoad(cityId: cityId, fromDay: fromDay, toDay: toDay)
        }
    }

    private func startCalendarLoad(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?
    ) {
        calendarGeneration += 1
        let calToken = calendarGeneration
        let scope = MapViewModel.calendarScope(cityId: cityId, tagsParam: tagsParam)
        calendarTask?.cancel()
        calendarTask = Task { [weak self] in
            let days = await Self.fetchAvailableDays(
                cityId: cityId,
                fromDay: fromDay,
                toDay: toDay,
                tagsParam: tagsParam
            )
            guard !Task.isCancelled, let self, calToken == self.calendarGeneration else { return }
            self.calendarTask = nil
            guard let days else { return }
            self.availableDayCounts = days
            self.loadedCalendarScope = scope
            self.hasLoadedCalendarScope = true
        }
    }

    private func startTagCountsLoad(cityId: String, fromDay: String, toDay: String) {
        tagCountsGeneration += 1
        let countsToken = tagCountsGeneration
        tagCountsTask?.cancel()
        tagCountsTask = Task { [weak self] in
            let counts = await Self.fetchRangeTagCounts(cityId: cityId, fromDay: fromDay, toDay: toDay)
            guard !Task.isCancelled, let self, countsToken == self.tagCountsGeneration else { return }
            self.tagCountsTask = nil
            guard let counts, !counts.isEmpty else { return }
            self.serverTagCounts = counts
            self.rebuildTagCounts()
        }
    }

    private func appendPosts(_ posts: [Post]) {
        var touchedDays = Set<String>()
        for post in posts {
            appendSinglePost(post, touchedDays: &touchedDays)
        }
        for isoDay in touchedDays {
            loadedPostsByDay[isoDay] = ProviderSortRank.sort(loadedPostsByDay[isoDay] ?? [])
        }
    }

    private func appendSinglePost(_ post: Post, touchedDays: inout Set<String>) {
        guard post.isLocalListEvent, seenPostIds.insert(post.id).inserted else { return }
        let isoDay = Self.isoDay(for: post)
        loadedPostsByDay[isoDay, default: []].append(post)
        loadedPostsById[post.id] = post
        touchedDays.insert(isoDay)
    }

    private func rebuildSections() {
        let sortedDays = loadedPostsByDay.keys.sorted()
        let nextSections = sortedDays.compactMap(buildSection(for:))
        publishSections(nextSections)
    }

    private func buildSection(for isoDay: String) -> LocalDaySection? {
        guard let posts = loadedPostsByDay[isoDay], !posts.isEmpty else { return nil }
        let offset = Self.dayOffset(for: isoDay, from: currentReferenceDate)
        let title = EventsDateHeaderFormatter.title(isoDay: isoDay, now: currentReferenceDate)
        return LocalDaySection(dayOffset: offset, isoDay: isoDay, title: title, posts: posts)
    }

    private func publishSections(_ nextSections: [LocalDaySection]) {
        guard sections != nextSections else {
            discovery.updateHasMorePages(hasMore)
            return
        }
        sections = nextSections
        discovery.updateSections(nextSections, hasMorePages: hasMore)
    }

    private func syncDiscoveryContext(
        city: City,
        dayRange: DayRange,
        filterTagIds: Set<String>?,
        visibleTags: [TagPill],
        forceRefresh: Bool
    ) {
        discovery.syncContext(
            cityId: city.id,
            cityName: city.name,
            dayRange: dayRange,
            filterTagIds: filterTagIds,
            visibleTagIds: Set(visibleTags.map(\.id)),
            forceRefresh: forceRefresh
        )
    }

    private func rebuildTagCounts() {
        if !serverTagCounts.isEmpty {
            publishTagCounts(serverTagCounts)
            return
        }
        // Keep existing tag counts when switching filters before server counts arrive.
        if currentTagsParam != nil && !tagCounts.isEmpty {
            return
        }
        var counts: [String: Int] = [:]
        for posts in loadedPostsByDay.values {
            Self.accumulateCounts(&counts, posts: posts)
        }
        publishTagCounts(counts)
    }

    private static func accumulateCounts(_ counts: inout [String: Int], posts: [Post]) {
        for post in posts {
            accumulatePostTags(&counts, tags: post.tags)
        }
    }

    private static func accumulatePostTags(_ counts: inout [String: Int], tags: [String]?) {
        guard let tags else { return }
        for tag in Set(tags) where tag != restaurantTagId {
            counts[tag, default: 0] += 1
        }
    }

    private func publishTagCounts(_ counts: [String: Int]) {
        guard tagCounts != counts else { return }
        tagCounts = counts
    }

    nonisolated static func serverTagsParam(from filterTagIds: Set<String>?) -> String? {
        guard let filterTagIds, !filterTagIds.isEmpty else { return nil }
        return filterTagIds.sorted().joined(separator: ",")
    }

    private static func dayString(offset: Int, from referenceDate: Date) -> String {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: referenceDate)
        let target = calendar.date(byAdding: .day, value: offset, to: today) ?? referenceDate
        return AppConstants.isoDayFormatter.string(from: target)
    }

    private static func isoDay(for post: Post) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(post.created_at) / 1000)
        return AppConstants.isoDayFormatter.string(from: date)
    }

    private static func dayOffset(for isoDay: String, from referenceDate: Date) -> Int {
        guard let target = AppConstants.isoDayFormatter.date(from: isoDay) else { return 0 }
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: referenceDate)
        return calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: target)).day ?? 0
    }

    nonisolated private static func fetchPageBatch(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?,
        startCursor: String?,
        pagesFetched: Int = 0,
        collected: [Post] = []
    ) async -> BatchFetchResult {
        let page = await fetchPageWithRetry(
            cityId: cityId,
            fromDay: fromDay,
            toDay: toDay,
            tagsParam: tagsParam,
            cursor: startCursor,
            attempt: 0
        )
        guard let page else {
            return BatchFetchResult(posts: collected, nextCursor: startCursor, hasMore: true, failed: true)
        }
        let nextCollected = collected + page.stories.filter(\.isLocalListEvent)
        let nextPagesFetched = pagesFetched + 1
        let nextHasMore = page.hasMore && page.nextCursor != nil
        guard shouldContinueEmptyScan(
            hasMore: nextHasMore,
            cursor: page.nextCursor,
            pagesFetched: nextPagesFetched,
            collected: nextCollected.count
        ) else {
            return BatchFetchResult(posts: nextCollected, nextCursor: page.nextCursor, hasMore: nextHasMore, failed: false)
        }
        return await fetchPageBatch(
            cityId: cityId,
            fromDay: fromDay,
            toDay: toDay,
            tagsParam: tagsParam,
            startCursor: page.nextCursor,
            pagesFetched: nextPagesFetched,
            collected: nextCollected
        )
    }

    nonisolated private static func shouldContinueEmptyScan(
        hasMore: Bool,
        cursor: String?,
        pagesFetched: Int,
        collected: Int
    ) -> Bool {
        guard hasMore, cursor != nil, pagesFetched < maxEmptyPagesPerBatch else { return false }
        return collected == 0
    }

    nonisolated private static func fetchPageWithRetry(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?,
        cursor: String?,
        attempt: Int
    ) async -> StoriesFeedPage? {
        guard !Task.isCancelled, attempt < retryDelaysMs.count else { return nil }
        let delayMs = retryDelaysMs[attempt]
        if delayMs > 0 {
            try? await Task.sleep(for: .milliseconds(delayMs))
        }
        guard !Task.isCancelled else { return nil }
        do {
            return try await APIClient.getStoriesFeed(
                city: cityId,
                fromDay: fromDay,
                toDay: toDay,
                tags: tagsParam,
                cursor: cursor,
                limit: pageLimit
            )
        } catch {
            guard !isCancellation(error) else { return nil }
            return await fetchPageWithRetry(
                cityId: cityId,
                fromDay: fromDay,
                toDay: toDay,
                tagsParam: tagsParam,
                cursor: cursor,
                attempt: attempt + 1
            )
        }
    }

    nonisolated private static func fetchAvailableDays(
        cityId: String,
        fromDay: String,
        toDay: String,
        tagsParam: String?
    ) async -> [String: Int]? {
        try? await APIClient.getAvailableStoryDays(
            city: cityId,
            fromDay: fromDay,
            toDay: toDay,
            tags: tagsParam
        )
    }

    nonisolated private static func fetchRangeTagCounts(
        cityId: String,
        fromDay: String,
        toDay: String
    ) async -> [String: Int]? {
        guard let response = try? await APIClient.getTagCounts(city: cityId, from: fromDay, to: toDay) else {
            return nil
        }
        let pairs = response.counts
            .filter { $0.tag != restaurantTagId }
            .map { ($0.tag, $0.count) }
        return Dictionary(pairs, uniquingKeysWith: { _, latest in latest })
    }

    nonisolated private static func isCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        guard let urlError = error as? URLError else { return false }
        return urlError.code == .cancelled
    }

    nonisolated private static func nonRestaurantTagIDs(from rawTags: String) -> [String] {
        rawTags
            .split(separator: ",")
            .map(String.init)
            .filter { !$0.isEmpty && $0 != restaurantTagId }
            .sorted()
    }
}
