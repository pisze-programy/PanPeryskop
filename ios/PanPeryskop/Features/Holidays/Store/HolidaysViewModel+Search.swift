import Foundation
import SwiftUI

extension HolidaysViewModel {
    func updateSearchQuery(_ query: String) {
        guard searchQuery != query else { return }
        searchQuery = query
        ignoreFiltersInSearch = false
        pendingSearchLogOnComplete = false
        if trimmedSearchQuery.count < HolidayFuzzyMatcher.minimumQueryLength {
            lastLoggedSearchKey = nil
        }
        scheduleSearch(debounce: true)
    }

    func selectHubQuery(_ query: String) {
        searchQuery = query
        ignoreFiltersInSearch = false
        analytics.filterChanged("holidays_search", "hub_country", query)
        pendingSearchLogOnComplete = true
        scheduleSearch(debounce: false)
    }

    func submitSearch() {
        guard isSearchPresented, trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength else {
            return
        }
        if isSearchInFlight {
            pendingSearchLogOnComplete = true
            return
        }
        recordCurrentSearchIfNeeded()
    }

    func setIgnoreFiltersInSearch(_ ignore: Bool) {
        guard ignoreFiltersInSearch != ignore else { return }
        ignoreFiltersInSearch = ignore
        analytics.filterChanged("holidays_search", "search_scope", ignore ? "all" : "filtered")
        scheduleSearch(debounce: false)
    }

    func openSearch() {
        let wasPresented = isSearchPresented
        isSearchPresented = true
        if !wasPresented {
            analytics.filterChanged("holidays", "search_mode", "open")
        }
        guard !mergedCurrentOffers.isEmpty else { return }
        let fingerprint = currentSearchIndexFingerprint
        let needsHub = searchDiscoveryHub.isEmpty && !isBuildingSearchHub
        let needsIndex = !hasValidPreparedSearchDocuments(for: fingerprint)
            && !isIndexingSearchDocuments(for: fingerprint)
        guard needsHub || needsIndex else { return }
        scheduleHubAndIndexRebuild()
    }

    func dismissSearch() {
        let wasPresented = isSearchPresented
        if wasPresented {
            recordSettledSearchIfNeeded()
            analytics.filterChanged("holidays", "search_mode", "close")
        }
        isSearchPresented = false
        isSearchInFlight = false
        isSearchDebouncing = false
        pendingSearchLogOnComplete = false
        lastLoggedSearchKey = nil
        searchGeneration += 1
        searchTask?.cancel()
        searchTask = nil
        cancelSearchBuildTasks()
        ignoreFiltersInSearch = false
        guard !searchQuery.isEmpty || !searchResultRows.isEmpty || totalSearchResultCount > 0 else {
            return
        }
        searchQuery = ""
        resetSearchResultState()
    }

    func loadMoreSearchResults() {
        guard hasMoreSearchResults, let context = searchPresentationContext else { return }
        let start = searchResultRows.count
        let end = min(allSearchMatchedGroups.count, start + Self.searchPageSize)
        guard end > start else { return }
        let slice = Array(allSearchMatchedGroups[start..<end])
        let nextRows = Self.buildSearchResultRows(from: slice, context: context)
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            searchResultRows.append(contentsOf: nextRows)
        }
        prefetchUpcomingThumbnails(groups: allSearchMatchedGroups, startingAt: start)
    }

    func refreshSearchIndexIfPresented() {
        guard isSearchPresented, !mergedCurrentOffers.isEmpty else {
            clearSearchIndexState()
            return
        }
        scheduleHubAndIndexRebuild(forceHubRebuild: true)
        guard trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength else { return }
        scheduleSearch(debounce: false)
    }

    func clearSearchIndexState() {
        cancelSearchBuildTasks()
        preparedSearchDocuments = []
        preparedSearchDocumentsFingerprint = nil
        searchDiscoveryHub = .empty
    }

    func resetSearchResultState() {
        searchResultRows = []
        allSearchMatchedGroups = []
        searchPresentationContext = nil
        totalSearchResultCount = 0
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
    }

    func cancelSearchBuildTasks() {
        hubGeneration += 1
        searchIndexGeneration += 1
        hubTask?.cancel()
        hubTask = nil
        searchIndexTask?.cancel()
        searchIndexTask = nil
        searchIndexTaskFingerprint = nil
        isBuildingSearchHub = false
    }

    func hasValidPreparedSearchDocuments(for fingerprint: HolidaySearchIndexFingerprint) -> Bool {
        !preparedSearchDocuments.isEmpty && preparedSearchDocumentsFingerprint == fingerprint
    }

    private func isIndexingSearchDocuments(for fingerprint: HolidaySearchIndexFingerprint) -> Bool {
        searchIndexTask != nil && searchIndexTaskFingerprint == fingerprint
    }

    private struct HubBuildInput: Sendable {
        let offers: [HolidayOffer]
        let originLabel: String
        let showsOriginTag: Bool
        let originCityByCode: [String: String]
        let todayIso: String
        let region: Region
        let precomputedFacets: [HolidayCountryFacet]?
    }

    private struct SearchBuildInput: Sendable {
        let query: String
        let debounce: Bool
        let fingerprint: HolidaySearchIndexFingerprint
        let docs: [PreparedHolidaySearchDocument]
        let pendingIndexTask: Task<[PreparedHolidaySearchDocument], Never>?
        let fallbackOffers: [HolidayOffer]
        let filter: HolidayFilterState
        let ignoreFilters: Bool
        let context: HolidaySearchPresentationContext
    }

    private struct SearchBuildOutput: Sendable {
        let effectiveDocs: [PreparedHolidaySearchDocument]
        let rows: [HolidaySearchResultRow]
        let matchedGroups: [HolidayHotelGroup]
        let context: HolidaySearchPresentationContext
        let inFilterHotelCount: Int
        let outsideFilterHotelCount: Int
    }

    func scheduleHubAndIndexRebuild(forceHubRebuild: Bool = false) {
        guard isSearchPresented else { return }
        let offers = HolidayFiltering.activeOffers(currentOriginOffers, todayIso: todayIso)
        guard !offers.isEmpty else {
            clearSearchIndexState()
            resetSearchResultState()
            return
        }
        let fingerprint = currentSearchIndexFingerprint
        invalidateStalePreparedDocumentsIfNeeded(for: fingerprint)
        let shouldRebuildHub = forceHubRebuild || searchDiscoveryHub.isEmpty
        let shouldRebuildIndex = !hasValidPreparedSearchDocuments(for: fingerprint)
        guard shouldRebuildHub || shouldRebuildIndex else { return }
        guard shouldRebuildHub else {
            _ = ensureSearchIndexTask(for: offers, fingerprint: fingerprint, priority: .utility)
            return
        }
        launchHubBuildTask(offers: offers, fingerprint: fingerprint, shouldRebuildIndex: shouldRebuildIndex)
    }

    private func invalidateStalePreparedDocumentsIfNeeded(for fingerprint: HolidaySearchIndexFingerprint) {
        guard preparedSearchDocumentsFingerprint != fingerprint else { return }
        preparedSearchDocuments = []
        preparedSearchDocumentsFingerprint = nil
    }

    private func launchHubBuildTask(
        offers: [HolidayOffer],
        fingerprint: HolidaySearchIndexFingerprint,
        shouldRebuildIndex: Bool
    ) {
        hubGeneration += 1
        let generation = hubGeneration
        let input = HubBuildInput(
            offers: offers,
            originLabel: selectedOriginCityLabel,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            todayIso: todayIso,
            region: activeRegion,
            precomputedFacets: filter.isNarrowedBeyondTopBars ? nil : feedPlan.countryFacets
        )
        hubTask?.cancel()
        if searchIndexTaskFingerprint != fingerprint {
            searchIndexTask?.cancel()
            searchIndexTask = nil
            searchIndexTaskFingerprint = nil
        }
        isBuildingSearchHub = true
        hubTask = Task.detached(priority: .userInitiated) {
            let hub = HolidayDiscoveryHubBuilder.build(
                offers: input.offers,
                originLabel: input.originLabel,
                showsOriginTag: input.showsOriginTag,
                originCityByCode: input.originCityByCode,
                todayIso: input.todayIso,
                region: input.region,
                countryFacets: input.precomputedFacets
            )
            guard !Task.isCancelled else { return }
            await MainActor.run { [weak self] in
                self?.applyBuiltHub(
                    hub,
                    generation: generation,
                    offers: input.offers,
                    fingerprint: fingerprint,
                    shouldRebuildIndex: shouldRebuildIndex
                )
            }
        }
    }

    private func applyBuiltHub(
        _ hub: HolidaySearchDiscoveryHubData,
        generation: Int,
        offers: [HolidayOffer],
        fingerprint: HolidaySearchIndexFingerprint,
        shouldRebuildIndex: Bool
    ) {
        guard isSearchPresented, hubGeneration == generation else { return }
        searchDiscoveryHub = hub
        isBuildingSearchHub = false
        hubTask = nil
        guard shouldRebuildIndex, currentSearchIndexFingerprint == fingerprint else { return }
        _ = ensureSearchIndexTask(for: offers, fingerprint: fingerprint, priority: .utility)
    }

    @discardableResult
    private func ensureSearchIndexTask(
        for offers: [HolidayOffer],
        fingerprint: HolidaySearchIndexFingerprint,
        priority: TaskPriority
    ) -> Task<[PreparedHolidaySearchDocument], Never>? {
        guard !hasValidPreparedSearchDocuments(for: fingerprint) else { return nil }
        if let activeTask = searchIndexTask, searchIndexTaskFingerprint == fingerprint {
            return activeTask
        }
        let activeOffers = HolidayFiltering.activeOffers(offers, todayIso: fingerprint.todayIso)
        searchIndexGeneration += 1
        let generation = searchIndexGeneration
        searchIndexTask?.cancel()
        searchIndexTaskFingerprint = fingerprint
        let task = Task.detached(priority: priority) { () -> [PreparedHolidaySearchDocument] in
            let docs = HolidayFuzzyMatcher.prepareDocuments(
                from: activeOffers,
                languageCode: fingerprint.languageCode,
                todayIso: fingerprint.todayIso
            )
            guard !Task.isCancelled else { return [] }
            await MainActor.run { [weak self] in
                self?.applyPreparedSearchDocuments(docs, fingerprint: fingerprint, generation: generation)
            }
            return docs
        }
        searchIndexTask = task
        return task
    }

    private func applyPreparedSearchDocuments(
        _ docs: [PreparedHolidaySearchDocument],
        fingerprint: HolidaySearchIndexFingerprint,
        generation: Int
    ) {
        guard searchIndexGeneration == generation, currentSearchIndexFingerprint == fingerprint else {
            return
        }
        preparedSearchDocuments = docs
        preparedSearchDocumentsFingerprint = fingerprint
        searchDocumentsGeneration = generation
        searchIndexTask = nil
        searchIndexTaskFingerprint = nil
        triggerPendingSearchAfterIndexIfNeeded()
    }

    private func triggerPendingSearchAfterIndexIfNeeded() {
        guard isSearchPresented,
              trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength,
              searchResultRows.isEmpty,
              !isSearchInFlight
        else {
            return
        }
        scheduleSearch(debounce: false)
    }

    func scheduleSearch(debounce: Bool) {
        searchGeneration += 1
        let generation = searchGeneration
        let query = trimmedSearchQuery
        searchTask?.cancel()
        searchTask = nil

        guard query.count >= HolidayFuzzyMatcher.minimumQueryLength else {
            resetShortSearchState()
            return
        }

        isSearchDebouncing = debounce
        isSearchInFlight = true
        let input = makeSearchBuildInput(query: query, debounce: debounce)
        searchTask = Task.detached(priority: .userInitiated) {
            guard let output = await Self.executeSearch(input) else { return }
            await MainActor.run { [weak self] in
                self?.applySearchOutput(output, fingerprint: input.fingerprint, generation: generation)
            }
        }
    }

    private func resetShortSearchState() {
        isSearchDebouncing = false
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        resetSearchResultState()
    }

    private func makeSearchBuildInput(query: String, debounce: Bool) -> SearchBuildInput {
        let fingerprint = currentSearchIndexFingerprint
        let offers = HolidayFiltering.activeOffers(currentOriginOffers, todayIso: todayIso)
        let readyDocs = hasValidPreparedSearchDocuments(for: fingerprint) ? preparedSearchDocuments : []
        let pendingIndexTask = readyDocs.isEmpty && !offers.isEmpty
            ? ensureSearchIndexTask(for: offers, fingerprint: fingerprint, priority: .userInitiated)
            : nil
        let context = HolidaySearchPresentationContext(
            todayIso: todayIso,
            referenceYear: referenceYear,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            region: activeRegion
        )
        return SearchBuildInput(
            query: query,
            debounce: debounce,
            fingerprint: fingerprint,
            docs: readyDocs,
            pendingIndexTask: pendingIndexTask,
            fallbackOffers: offers,
            filter: filter,
            ignoreFilters: ignoreFiltersInSearch,
            context: context
        )
    }

    nonisolated private static func executeSearch(_ input: SearchBuildInput) async -> SearchBuildOutput? {
        if input.debounce {
            try? await Task.sleep(nanoseconds: HolidaysViewModel.searchDebounceNanoseconds)
        }
        guard !Task.isCancelled else { return nil }
        let effectiveDocs = await resolveSearchDocuments(for: input)
        guard !Task.isCancelled else { return nil }
        let activeDocs = filterActiveDocuments(effectiveDocs, todayIso: input.context.todayIso)
        let result = HolidayFuzzyMatcher.search(
            query: input.query,
            in: activeDocs,
            matchesFilter: { offer in
                HolidayFiltering.matchesWithoutSearch(offer, state: input.filter, todayIso: input.context.todayIso)
            }
        )
        let inFilterOffers = HolidayFiltering.activeOffers(
            result.inFilter.map(\.offer),
            todayIso: input.context.todayIso
        )
        let outsideFilterOffers = HolidayFiltering.activeOffers(
            result.outsideFilter.map(\.offer),
            todayIso: input.context.todayIso
        )
        let inFilterGroups = HolidayHotelGroup.group(inFilterOffers)
        let allGroups = HolidayHotelGroup.group(inFilterOffers + outsideFilterOffers)
        let groupedMatches = input.ignoreFilters ? allGroups : inFilterGroups
        let initialGroups = Array(groupedMatches.prefix(HolidaysViewModel.searchPageSize))
        let rows = buildSearchResultRows(from: initialGroups, context: input.context)
        guard !Task.isCancelled else { return nil }
        return SearchBuildOutput(
            effectiveDocs: activeDocs,
            rows: rows,
            matchedGroups: groupedMatches,
            context: input.context,
            inFilterHotelCount: inFilterGroups.count,
            outsideFilterHotelCount: max(0, allGroups.count - inFilterGroups.count)
        )
    }

    nonisolated private static func filterActiveDocuments(
        _ documents: [PreparedHolidaySearchDocument],
        todayIso: String
    ) -> [PreparedHolidaySearchDocument] {
        guard !todayIso.isEmpty else { return documents }
        return documents.filter {
            HolidayFiltering.isDepartingOnOrAfterToday($0.offer, todayIso: todayIso)
        }
    }

    nonisolated private static func resolveSearchDocuments(
        for input: SearchBuildInput
    ) async -> [PreparedHolidaySearchDocument] {
        if !input.docs.isEmpty {
            return input.docs
        }
        if let indexed = await awaitPendingIndex(input.pendingIndexTask) {
            return indexed
        }
        guard !Task.isCancelled else { return [] }
        let activeFallback = HolidayFiltering.activeOffers(
            input.fallbackOffers,
            todayIso: input.context.todayIso
        )
        return HolidayFuzzyMatcher.prepareDocuments(
            from: activeFallback,
            languageCode: input.context.region.languageCode,
            todayIso: input.context.todayIso
        )
    }

    nonisolated private static func awaitPendingIndex(
        _ task: Task<[PreparedHolidaySearchDocument], Never>?
    ) async -> [PreparedHolidaySearchDocument]? {
        guard let task else { return nil }
        let indexed = await task.value
        return indexed.isEmpty ? nil : indexed
    }

    nonisolated private static func buildSearchResultRows(
        from groups: [HolidayHotelGroup],
        context: HolidaySearchPresentationContext
    ) -> [HolidaySearchResultRow] {
        groups.map { group in
            HolidaySearchResultRow(
                offer: group.primaryOffer,
                presentation: HolidayRowPresentation.make(
                    for: group,
                    todayIso: context.todayIso,
                    referenceYear: context.referenceYear,
                    showsOriginTag: context.showsOriginTag,
                    originCityByCode: context.originCityByCode,
                    region: context.region
                )
            )
        }
    }

    private func applySearchOutput(
        _ output: SearchBuildOutput,
        fingerprint: HolidaySearchIndexFingerprint,
        generation: Int
    ) {
        guard isSearchPresented, searchGeneration == generation else { return }
        if !hasValidPreparedSearchDocuments(for: fingerprint),
           currentSearchIndexFingerprint == fingerprint,
           !output.effectiveDocs.isEmpty
        {
            preparedSearchDocuments = output.effectiveDocs
            preparedSearchDocumentsFingerprint = fingerprint
        }
        allSearchMatchedGroups = output.matchedGroups
        searchPresentationContext = output.context
        searchResultRows = output.rows
        totalSearchResultCount = output.matchedGroups.count
        inFilterSearchCount = output.inFilterHotelCount
        outsideFilterSearchCount = output.outsideFilterHotelCount
        isSearchDebouncing = false
        isSearchInFlight = false
        prefetchUpcomingThumbnails(groups: output.matchedGroups, startingAt: 0)
        completePendingSearchLogIfNeeded()
    }

    func recordSearchResultInteractionIfNeeded() {
        guard isSearchPresented else { return }
        recordCurrentSearchIfNeeded()
    }

    private func completePendingSearchLogIfNeeded() {
        guard pendingSearchLogOnComplete else { return }
        pendingSearchLogOnComplete = false
        recordCurrentSearchIfNeeded()
    }

    private func recordSettledSearchIfNeeded() {
        guard !isSearchInFlight else { return }
        recordCurrentSearchIfNeeded()
    }

    private func recordCurrentSearchIfNeeded() {
        let query = trimmedSearchQuery
        guard query.count >= HolidayFuzzyMatcher.minimumQueryLength else { return }
        guard lastLoggedSearchKey != query else { return }
        lastLoggedSearchKey = query
        analytics.searchUsed("holidays", query.count, totalSearchResultCount)
    }
}
