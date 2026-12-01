import Foundation

@MainActor
final class EuropaEventsListViewModel: ObservableObject {
    @Published private(set) var sections: [EuropaDaySection] = []
    @Published private(set) var tagCounts: [String: Int] = [:]
    @Published private(set) var availableDayCounts: [String: Int] = [:]
    @Published private(set) var hasLoadedCalendarCounts = false
    @Published private(set) var maxCountedIsoDay: String?
    @Published private(set) var isInitialLoading = false
    @Published private(set) var isLoadingMore = false
    @Published private(set) var hasMore = false
    @Published private(set) var hasFailed = false

    nonisolated private static let pageLimit = 100
    nonisolated private static let targetBatchCount = 20
    nonisolated private static let maxSubPagesPerBatch = 10
    nonisolated private static let refinementAttempts = 12
    nonisolated private static let refinementDelayMilliseconds = 400
    nonisolated private static let retryDelayMilliseconds = 200
    private static let eventTagIds = [
        TripsViewModel.TravelTag.football.rawValue,
        TripsViewModel.TravelTag.runs.rawValue,
    ]

    private struct BatchFetchResult: Sendable {
        let events: [TravelEvent]
        let nextCursor: String?
        let hasMore: Bool
        let failed: Bool
    }

    private weak var tripsViewModel: TripsViewModel?
    private var eventsByIsoDay: [String: [TravelEvent]] = [:]
    private var cachedCalendarEventsById: [String: TravelEvent] = [:]
    private var seenEventIds: Set<String> = []
    private var nextCursor: String?
    private var loadedOriginKey: String?
    private var loadedTagsParam: String?
    private var calendarCoverageTagsParam: String?
    private var hasFullHorizonCalendarCoverage = false
    private var currentStartOffset = 0
    private var currentEndOffset: Int?
    private var currentFromMs: Int64 = 0
    private var currentToMs: Int64 = 0
    private var currentReferenceDate = Date()
    private var currentLanguage = "pl"
    private var selectedEventTagIds: Set<String> = Set(eventTagIds)
    private var hasLoadedScope = false
    private var generation = 0
    private var loadTask: Task<Void, Never>?

    private var currentDayRange: DayRange {
        DayRange(startOffset: currentStartOffset, endOffset: currentEndOffset)
    }

    init(tripsViewModel: TripsViewModel? = nil) {
        self.tripsViewModel = tripsViewModel
    }

    func loadIfNeeded(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange = .defaultOpen,
        language: String = "pl"
    ) async {
        self.tripsViewModel = tripsViewModel
        let originKey = Self.originKey(from: tripsViewModel)
        let clampedRange = Self.clampedDayRange(dayRange)
        let nextTags = Self.selectedEventTags(from: tripsViewModel)
        let nextTagsParam = Self.serverTagsParam(from: nextTags)
        let languageChanged = currentLanguage != language
        currentLanguage = language
        selectedEventTagIds = nextTags
        if isSameScopeLoaded(originKey: originKey, dayRange: clampedRange, tagsParam: nextTagsParam) {
            rebuildAvailableDayCounts()
            rebuildSectionsIfLanguageChanged(languageChanged)
            return
        }
        await performInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: nextTagsParam,
            preserveScreen: false
        )
    }

    func reload(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange = .defaultOpen,
        language: String = "pl"
    ) async {
        self.tripsViewModel = tripsViewModel
        loadTask?.cancel()
        let originKey = Self.originKey(from: tripsViewModel)
        let clampedRange = Self.clampedDayRange(dayRange)
        let nextTags = Self.selectedEventTags(from: tripsViewModel)
        currentLanguage = language
        selectedEventTagIds = nextTags
        await performInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: Self.serverTagsParam(from: nextTags),
            preserveScreen: false
        )
    }

    func refresh(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange = .defaultOpen,
        language: String = "pl"
    ) async {
        self.tripsViewModel = tripsViewModel
        loadTask?.cancel()
        tripsViewModel.clearEventsCache()
        async let citiesRefresh: Void = tripsViewModel.refreshCities()
        async let eventsRefresh: Void = refreshEventsPreservingScreen(
            using: tripsViewModel,
            dayRange: dayRange,
            language: language
        )
        _ = await (citiesRefresh, eventsRefresh)
    }

    func syncTags(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange? = nil,
        language: String = "pl"
    ) {
        self.tripsViewModel = tripsViewModel
        let nextTags = Self.selectedEventTags(from: tripsViewModel)
        let tagsChanged = nextTags != selectedEventTagIds
        let languageChanged = language != currentLanguage
        guard tagsChanged || languageChanged else { return }
        selectedEventTagIds = nextTags
        currentLanguage = language
        let nextTagsParam = Self.serverTagsParam(from: nextTags)
        if !tagsChanged || (!hasMore && loadedTagsParam == nil && hasLoadedScope) {
            rebuildAvailableDayCounts()
            rebuildSections()
            return
        }
        let originKey = Self.originKey(from: tripsViewModel)
        let clampedRange = Self.clampedDayRange(dayRange ?? currentDayRange)
        startInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: nextTagsParam,
            preserveScreen: false
        )
    }

    func loadMoreIfNeeded(using tripsViewModel: TripsViewModel, language: String = "pl") {
        self.tripsViewModel = tripsViewModel
        currentLanguage = language
        loadMoreIfNeeded()
    }

    func loadMoreIfNeeded() {
        guard let tripsViewModel,
              hasMore,
              let cursor = nextCursor,
              !hasFailed,
              !isInitialLoading,
              !isLoadingMore else { return }
        startLoadMore(cursor: cursor, using: tripsViewModel)
    }

    func retry(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange? = nil,
        language: String = "pl"
    ) {
        self.tripsViewModel = tripsViewModel
        currentLanguage = language
        hasFailed = false
        if let cursor = nextCursor, !sections.isEmpty {
            startLoadMore(cursor: cursor, using: tripsViewModel)
            return
        }
        let originKey = Self.originKey(from: tripsViewModel)
        let clampedRange = Self.clampedDayRange(dayRange ?? currentDayRange)
        let tagsParam = Self.serverTagsParam(from: Self.selectedEventTags(from: tripsViewModel))
        startInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: tagsParam,
            preserveScreen: false
        )
    }

    private func rebuildSectionsIfLanguageChanged(_ changed: Bool) {
        guard changed else { return }
        rebuildSections()
    }

    private func isSameScopeLoaded(
        originKey: String,
        dayRange: DayRange,
        tagsParam: String?
    ) -> Bool {
        guard loadedOriginKey == originKey,
              currentStartOffset == dayRange.startOffset,
              currentEndOffset == dayRange.endOffset,
              loadedTagsParam == tagsParam,
              !hasFailed else { return false }
        return hasLoadedScope || isInitialLoading || isLoadingMore
    }

    private func refreshEventsPreservingScreen(
        using tripsViewModel: TripsViewModel,
        dayRange: DayRange,
        language: String
    ) async {
        let originKey = Self.originKey(from: tripsViewModel)
        let clampedRange = Self.clampedDayRange(dayRange)
        let nextTags = Self.selectedEventTags(from: tripsViewModel)
        currentLanguage = language
        selectedEventTagIds = nextTags
        await performInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: Self.serverTagsParam(from: nextTags),
            preserveScreen: true
        )
    }

    @discardableResult
    private func startInitialLoad(
        using tripsViewModel: TripsViewModel,
        originKey: String,
        dayRange: DayRange,
        tagsParam: String?,
        preserveScreen: Bool
    ) -> Task<Void, Never> {
        loadTask?.cancel()
        generation += 1
        let token = generation
        let referenceDate = Date()
        let clampedRange = Self.clampedDayRange(dayRange)
        let (fromMs, toMs) = Self.horizonBounds(dayRange: clampedRange, using: tripsViewModel)
        let origins = tripsViewModel.originIatas
        prepareInitialState(
            originKey: originKey,
            dayRange: clampedRange,
            tagsParam: tagsParam,
            fromMs: fromMs,
            toMs: toMs,
            referenceDate: referenceDate,
            preserveScreen: preserveScreen
        )
        let task = Task<Void, Never> { [weak self] in
            await self?.executeInitialLoad(
                fromMs: fromMs,
                toMs: toMs,
                origins: origins,
                tagsParam: tagsParam,
                preserveScreen: preserveScreen,
                token: token
            )
        }
        loadTask = task
        return task
    }

    private func performInitialLoad(
        using tripsViewModel: TripsViewModel,
        originKey: String,
        dayRange: DayRange,
        tagsParam: String?,
        preserveScreen: Bool
    ) async {
        loadTask?.cancel()
        let task = startInitialLoad(
            using: tripsViewModel,
            originKey: originKey,
            dayRange: dayRange,
            tagsParam: tagsParam,
            preserveScreen: preserveScreen
        )
        await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    private func executeInitialLoad(
        fromMs: Int64,
        toMs: Int64,
        origins: [String],
        tagsParam: String?,
        preserveScreen: Bool,
        token: Int
    ) async {
        let result = await Self.fetchBatch(
            from: fromMs,
            to: toMs,
            origins: origins,
            tags: tagsParam,
            startCursor: nil,
            existingIds: []
        )
        guard generation == token else { return }
        if Task.isCancelled {
            isInitialLoading = false
            isLoadingMore = false
            return
        }
        applyInitialBatch(result, preserveScreen: preserveScreen)
    }

    private func prepareInitialState(
        originKey: String,
        dayRange: DayRange,
        tagsParam: String?,
        fromMs: Int64,
        toMs: Int64,
        referenceDate: Date,
        preserveScreen: Bool
    ) {
        let originChanged = loadedOriginKey != originKey
        let rangeChanged = currentStartOffset != dayRange.startOffset
            || currentEndOffset != dayRange.endOffset
            || currentFromMs != fromMs
            || currentToMs != toMs
        loadedOriginKey = originKey
        loadedTagsParam = tagsParam
        currentStartOffset = dayRange.startOffset
        currentEndOffset = dayRange.endOffset
        currentFromMs = fromMs
        currentToMs = toMs
        currentReferenceDate = referenceDate
        nextCursor = nil
        hasLoadedScope = false
        hasFailed = false
        hasMore = false
        resetCalendarIfNeeded(
            originChanged: originChanged,
            tagsParam: tagsParam,
            preserveScreen: preserveScreen
        )
        if originChanged || !preserveScreen {
            eventsByIsoDay.removeAll()
            seenEventIds.removeAll()
            sections = []
        }
        if originChanged || rangeChanged {
            tagCounts = Self.zeroTagCounts()
        }
        rebuildAvailableDayCounts()
        isInitialLoading = sections.isEmpty
        isLoadingMore = !sections.isEmpty
    }

    private func applyInitialBatch(_ result: BatchFetchResult, preserveScreen: Bool) {
        isInitialLoading = false
        isLoadingMore = false
        if result.failed && result.events.isEmpty {
            handleInitialFailure(preserveScreen: preserveScreen)
            return
        }
        if preserveScreen {
            resetCalendarCoverage(tagsParam: loadedTagsParam)
        }
        eventsByIsoDay.removeAll()
        seenEventIds.removeAll()
        appendEvents(result.events)
        nextCursor = result.nextCursor
        hasMore = result.hasMore && result.nextCursor != nil
        hasFailed = result.failed
        hasLoadedScope = true
        updateCalendarCoverage()
        rebuildAll()
    }

    private func handleInitialFailure(preserveScreen: Bool) {
        hasMore = false
        if !preserveScreen || sections.isEmpty {
            hasFailed = true
        }
    }

    private func startLoadMore(cursor: String, using tripsViewModel: TripsViewModel) {
        generation += 1
        let token = generation
        let fromMs = currentFromMs
        let toMs = currentToMs
        let origins = tripsViewModel.originIatas
        let tagsParam = loadedTagsParam
        let knownIds = seenEventIds
        loadTask?.cancel()
        isLoadingMore = true
        hasFailed = false
        loadTask = Task { [weak self] in
            await self?.performLoadMore(
                fromMs: fromMs,
                toMs: toMs,
                origins: origins,
                tagsParam: tagsParam,
                cursor: cursor,
                knownIds: knownIds,
                token: token
            )
        }
    }

    private func performLoadMore(
        fromMs: Int64,
        toMs: Int64,
        origins: [String],
        tagsParam: String?,
        cursor: String,
        knownIds: Set<String>,
        token: Int
    ) async {
        let result = await Self.fetchBatch(
            from: fromMs,
            to: toMs,
            origins: origins,
            tags: tagsParam,
            startCursor: cursor,
            existingIds: knownIds
        )
        guard generation == token else { return }
        if Task.isCancelled {
            isLoadingMore = false
            return
        }
        isLoadingMore = false
        appendEvents(result.events)
        nextCursor = result.nextCursor
        hasMore = result.hasMore && result.nextCursor != nil
        hasFailed = result.failed
        updateCalendarCoverage()
        rebuildAll()
    }

    private func appendEvents(_ events: [TravelEvent]) {
        var touchedDays = Set<String>()
        for event in events {
            appendSingleEvent(event, touchedDays: &touchedDays)
        }
        for isoDay in touchedDays {
            eventsByIsoDay[isoDay] = Self.sortedDayEvents(eventsByIsoDay[isoDay] ?? [])
        }
    }

    private func appendSingleEvent(_ event: TravelEvent, touchedDays: inout Set<String>) {
        guard seenEventIds.insert(event.id).inserted else { return }
        let isoDay = Self.warsawIsoDay(for: event)
        eventsByIsoDay[isoDay, default: []].append(event)
        cacheCalendarEventIfNeeded(event)
        touchedDays.insert(isoDay)
    }

    private func cacheCalendarEventIfNeeded(_ event: TravelEvent) {
        guard event.tag != TripsViewModel.TravelTag.citybreak.rawValue else { return }
        cachedCalendarEventsById[event.id] = event
    }

    private func rebuildAll() {
        rebuildTagCounts()
        rebuildAvailableDayCounts()
        rebuildSections()
    }

    private func resetCalendarIfNeeded(
        originChanged: Bool,
        tagsParam: String?,
        preserveScreen: Bool
    ) {
        if originChanged {
            resetCalendarCoverage(tagsParam: tagsParam)
            return
        }
        guard !preserveScreen, !canReuseCalendarCoverage(for: tagsParam) else { return }
        resetCalendarCoverage(tagsParam: tagsParam)
    }

    private func canReuseCalendarCoverage(for tagsParam: String?) -> Bool {
        if hasFullHorizonCalendarCoverage {
            return calendarCoverageTagsParam == nil || calendarCoverageTagsParam == tagsParam
        }
        return hasLoadedCalendarCounts && calendarCoverageTagsParam == tagsParam
    }

    private func resetCalendarCoverage(tagsParam: String?) {
        cachedCalendarEventsById.removeAll()
        calendarCoverageTagsParam = tagsParam
        hasFullHorizonCalendarCoverage = false
        publishCalendarCoverage(loaded: false, maxIsoDay: nil)
    }

    private func updateCalendarCoverage() {
        guard !hasFullHorizonCalendarCoverage else {
            publishCalendarCoverage(loaded: true, maxIsoDay: nil)
            return
        }
        guard currentStartOffset == 0 else { return }
        if !hasMore {
            applyCompletedStartZeroCoverage()
            return
        }
        applyPartialStartZeroCoverage()
    }

    private func applyCompletedStartZeroCoverage() {
        calendarCoverageTagsParam = loadedTagsParam
        guard let endOffset = currentEndOffset else {
            hasFullHorizonCalendarCoverage = true
            publishCalendarCoverage(loaded: true, maxIsoDay: nil)
            return
        }
        let endIso = Self.isoDay(offset: endOffset, from: currentReferenceDate)
        let nextMaxIso = Self.laterIsoDay(maxCountedIsoDay, endIso)
        publishCalendarCoverage(loaded: true, maxIsoDay: nextMaxIso)
    }

    private func applyPartialStartZeroCoverage() {
        guard let loadedMaxIso = eventsByIsoDay.keys.max() else { return }
        calendarCoverageTagsParam = loadedTagsParam
        let nextMaxIso = Self.laterIsoDay(maxCountedIsoDay, loadedMaxIso)
        publishCalendarCoverage(loaded: true, maxIsoDay: nextMaxIso)
    }

    private func publishCalendarCoverage(loaded: Bool, maxIsoDay: String?) {
        if hasLoadedCalendarCounts != loaded {
            hasLoadedCalendarCounts = loaded
        }
        if maxCountedIsoDay != maxIsoDay {
            maxCountedIsoDay = maxIsoDay
        }
    }

    private func rebuildAvailableDayCounts() {
        var counts: [String: Int] = [:]
        for event in cachedCalendarEventsById.values where isCountableCalendarEvent(event) {
            let isoDay = Self.warsawIsoDay(for: event)
            counts[isoDay, default: 0] += 1
        }
        publishAvailableDayCounts(counts)
    }

    private func isCountableCalendarEvent(_ event: TravelEvent) -> Bool {
        guard event.tag != TripsViewModel.TravelTag.citybreak.rawValue else { return false }
        return selectedEventTagIds.contains(event.tag)
    }

    private func publishAvailableDayCounts(_ counts: [String: Int]) {
        guard availableDayCounts != counts else { return }
        availableDayCounts = counts
    }

    private func rebuildTagCounts() {
        var counts = initialCountsForRebuild()
        for dayEvents in eventsByIsoDay.values {
            accumulateTagCounts(&counts, events: dayEvents)
        }
        publishTagCounts(counts)
    }

    private func initialCountsForRebuild() -> [String: Int] {
        guard loadedTagsParam != nil else { return Self.zeroTagCounts() }
        var counts = tagCounts
        for tagId in selectedEventTagIds {
            counts[tagId] = 0
        }
        return counts
    }

    private func accumulateTagCounts(_ counts: inout [String: Int], events: [TravelEvent]) {
        for event in events {
            counts[event.tag, default: 0] += 1
        }
    }

    private func publishTagCounts(_ counts: [String: Int]) {
        guard tagCounts != counts else { return }
        tagCounts = counts
    }

    private func rebuildSections() {
        guard !selectedEventTagIds.isEmpty else {
            publishSections([])
            return
        }
        let sortedDays = eventsByIsoDay.keys.sorted()
        let filteredDays = sortedDays.compactMap(filteredDayTuple(isoDay:))
        let lastIsoDay = filteredDays.last?.0
        let nextSections = filteredDays.map { day in
            buildDaySection(
                isoDay: day.0,
                events: day.1,
                isLastSection: day.0 == lastIsoDay
            )
        }
        publishSections(nextSections)
    }

    private func filteredDayTuple(isoDay: String) -> (String, [TravelEvent])? {
        guard let dayEvents = eventsByIsoDay[isoDay] else { return nil }
        let matching = dayEvents.filter { selectedEventTagIds.contains($0.tag) }
        guard !matching.isEmpty else { return nil }
        return (isoDay, matching)
    }

    private func buildDaySection(
        isoDay: String,
        events: [TravelEvent],
        isLastSection: Bool
    ) -> EuropaDaySection {
        EuropaDaySection(
            dayOffset: Self.dayOffset(for: isoDay, from: currentReferenceDate),
            isoDay: isoDay,
            title: EventsDateHeaderFormatter.title(isoDay: isoDay, now: currentReferenceDate),
            events: events,
            items: EuropaEventCountryGroup.sectionItems(
                from: events,
                sectionId: isoDay,
                language: currentLanguage,
                isLastSection: isLastSection
            )
        )
    }

    private func publishSections(_ nextSections: [EuropaDaySection]) {
        guard sections != nextSections else { return }
        sections = nextSections
    }

    // Backend applies post-SQL origin filtering, so intermediate pages can be empty while has_more is true.
    nonisolated private static func fetchBatch(
        from: Int64,
        to: Int64,
        origins: [String],
        tags: String?,
        startCursor: String?,
        existingIds: Set<String>,
        pagesFetched: Int = 0,
        collected: [TravelEvent] = []
    ) async -> BatchFetchResult {
        let page = await fetchConfirmedPage(
            from: from,
            to: to,
            origins: origins,
            tags: tags,
            cursor: startCursor,
            attempt: 0
        )
        guard let page else {
            return BatchFetchResult(events: collected, nextCursor: startCursor, hasMore: true, failed: true)
        }
        var nextCollected = collected
        var nextSeen = existingIds
        appendUnique(page.events, into: &nextCollected, seen: &nextSeen)
        let nextPagesFetched = pagesFetched + 1
        let nextHasMore = page.hasMore && page.nextCursor != nil
        guard shouldContinueBatch(
            hasMore: nextHasMore,
            cursor: page.nextCursor,
            pagesFetched: nextPagesFetched,
            collectedCount: nextCollected.count
        ) else {
            return BatchFetchResult(events: nextCollected, nextCursor: page.nextCursor, hasMore: nextHasMore, failed: false)
        }
        return await fetchBatch(
            from: from,
            to: to,
            origins: origins,
            tags: tags,
            startCursor: page.nextCursor,
            existingIds: nextSeen,
            pagesFetched: nextPagesFetched,
            collected: nextCollected
        )
    }

    nonisolated private static func shouldContinueBatch(
        hasMore: Bool,
        cursor: String?,
        pagesFetched: Int,
        collectedCount: Int
    ) -> Bool {
        guard hasMore, cursor != nil, pagesFetched < maxSubPagesPerBatch else { return false }
        return collectedCount < targetBatchCount
    }

    nonisolated private static func appendUnique(
        _ incoming: [TravelEvent],
        into collected: inout [TravelEvent],
        seen: inout Set<String>
    ) {
        for event in incoming where seen.insert(event.id).inserted {
            collected.append(event)
        }
    }

    nonisolated private static func fetchConfirmedPage(
        from: Int64,
        to: Int64,
        origins: [String],
        tags: String?,
        cursor: String?,
        attempt: Int
    ) async -> TravelEventsPage? {
        guard !Task.isCancelled, attempt < refinementAttempts else { return nil }
        guard let page = await requestPageWithRetry(
            from: from,
            to: to,
            origins: origins,
            tags: tags,
            cursor: cursor
        ) else { return nil }
        if page.enriched ?? true { return page }
        guard attempt + 1 < refinementAttempts else { return nil }
        try? await Task.sleep(for: .milliseconds(refinementDelayMilliseconds))
        return await fetchConfirmedPage(
            from: from,
            to: to,
            origins: origins,
            tags: tags,
            cursor: cursor,
            attempt: attempt + 1
        )
    }

    nonisolated private static func requestPageWithRetry(
        from: Int64,
        to: Int64,
        origins: [String],
        tags: String?,
        cursor: String?
    ) async -> TravelEventsPage? {
        if let first = await requestPageOnce(from: from, to: to, origins: origins, tags: tags, cursor: cursor) {
            return first
        }
        guard !Task.isCancelled else { return nil }
        try? await Task.sleep(for: .milliseconds(retryDelayMilliseconds))
        guard !Task.isCancelled else { return nil }
        return await requestPageOnce(from: from, to: to, origins: origins, tags: tags, cursor: cursor)
    }

    nonisolated private static func requestPageOnce(
        from: Int64,
        to: Int64,
        origins: [String],
        tags: String?,
        cursor: String?
    ) async -> TravelEventsPage? {
        do {
            return try await APIClient.getTravelEventsPage(
                from: from,
                to: to,
                tags: tags,
                origins: origins,
                cursor: cursor,
                limit: pageLimit
            )
        } catch {
            return nil
        }
    }

    private static func horizonBounds(dayRange: DayRange, using tripsViewModel: TripsViewModel) -> (Int64, Int64) {
        let clamped = clampedDayRange(dayRange)
        let endOffset = clamped.resolvedEnd(maxOffset: TripsViewModel.maxDayOffset)
        let (fromMs, _) = tripsViewModel.dayRange(offset: clamped.startOffset)
        let (_, toMs) = tripsViewModel.dayRange(offset: endOffset)
        return (fromMs, toMs)
    }

    private static func sortedDayEvents(_ events: [TravelEvent]) -> [TravelEvent] {
        events.sorted {
            $0.start_ms == $1.start_ms ? $0.id < $1.id : $0.start_ms < $1.start_ms
        }
    }

    private static func dayOffset(for isoDay: String, from referenceDate: Date) -> Int {
        guard let target = AppConstants.isoDayFormatter.date(from: isoDay) else { return 0 }
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: referenceDate)
        return calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: target)).day ?? 0
    }

    private static func serverTagsParam(from tags: Set<String>) -> String? {
        let allEventTags = Set(eventTagIds)
        if tags.isEmpty || tags == allEventTags { return nil }
        return tags.sorted().joined(separator: ",")
    }

    private static func zeroTagCounts() -> [String: Int] {
        Dictionary(uniqueKeysWithValues: eventTagIds.map { ($0, 0) })
    }

    private static func originKey(from tripsViewModel: TripsViewModel) -> String {
        let joined = tripsViewModel.originIatas.joined(separator: ",")
        return joined.isEmpty ? tripsViewModel.selectedCity.id : joined
    }

    private static func clampedDayRange(_ dayRange: DayRange) -> DayRange {
        dayRange.clamped(maxOffset: TripsViewModel.maxDayOffset)
    }

    private static func warsawIsoDay(for event: TravelEvent) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(event.start_ms) / 1000)
        return AppConstants.isoDayFormatter.string(from: date)
    }

    private static func isoDay(offset: Int, from referenceDate: Date) -> String {
        AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: offset, now: referenceDate))
    }

    private static func laterIsoDay(_ lhs: String?, _ rhs: String) -> String {
        guard let lhs else { return rhs }
        return max(lhs, rhs)
    }

    static func selectedEventTags(from tripsViewModel: TripsViewModel) -> Set<String> {
        let explicit = Set(eventTagIds.filter { tripsViewModel.isTagSelected($0) })
        return explicit.isEmpty ? Set(eventTagIds) : explicit
    }
}
