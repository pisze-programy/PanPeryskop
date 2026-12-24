import Foundation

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
        guard (searchDiscoveryHub.isEmpty || preparedSearchDocuments.isEmpty)
            && !mergedCurrentOffers.isEmpty
        else {
            return
        }
        let needsHub = searchDiscoveryHub.isEmpty && !isBuildingSearchHub
        let needsIndex = preparedSearchDocuments.isEmpty && searchIndexTask == nil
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
        pendingSearchLogOnComplete = false
        lastLoggedSearchKey = nil
        searchGeneration += 1
        searchTask?.cancel()
        searchTask = nil
        cancelSearchBuildTasks()
        preparedSearchDocuments = []
        isSearchDebouncing = false
        ignoreFiltersInSearch = false
        guard !searchQuery.isEmpty || !searchResultRows.isEmpty else { return }
        searchQuery = ""
        searchResultRows = []
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
    }

    func refreshSearchIndexIfPresented() {
        guard isSearchPresented, !mergedCurrentOffers.isEmpty else {
            clearSearchIndexState()
            return
        }
        scheduleHubAndIndexRebuild(forceHubRebuild: true)
    }

    func clearSearchIndexState() {
        cancelSearchBuildTasks()
        preparedSearchDocuments = []
        searchDiscoveryHub = .empty
    }

    func cancelSearchBuildTasks() {
        hubGeneration += 1
        searchIndexGeneration += 1
        hubTask?.cancel()
        hubTask = nil
        searchIndexTask?.cancel()
        searchIndexTask = nil
        isBuildingSearchHub = false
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
        let docs: [PreparedHolidaySearchDocument]
        let fallbackOffers: [HolidayOffer]
        let filter: HolidayFilterState
        let ignoreFilters: Bool
        let todayIso: String
        let referenceYear: Int
        let showsOriginTag: Bool
        let originCityByCode: [String: String]
        let region: Region
    }

    private struct SearchBuildOutput: Sendable {
        let effectiveDocs: [PreparedHolidaySearchDocument]
        let rows: [HolidaySearchResultRow]
        let inFilterHotelCount: Int
        let outsideFilterHotelCount: Int
    }

    func scheduleHubAndIndexRebuild(forceHubRebuild: Bool = false) {
        guard isSearchPresented else { return }
        let offers = currentOriginOffers
        guard !offers.isEmpty else {
            clearSearchIndexState()
            return
        }
        let shouldRebuildHub = forceHubRebuild || searchDiscoveryHub.isEmpty
        let shouldRebuildIndex = forceHubRebuild || preparedSearchDocuments.isEmpty
        guard shouldRebuildHub || shouldRebuildIndex else { return }
        guard shouldRebuildHub else {
            scheduleSearchIndexRebuild(offers: offers, languageCode: activeRegion.languageCode)
            return
        }
        launchHubBuildTask(offers: offers, shouldRebuildIndex: shouldRebuildIndex)
    }

    private func launchHubBuildTask(offers: [HolidayOffer], shouldRebuildIndex: Bool) {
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
        searchIndexTask?.cancel()
        searchIndexTask = nil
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
                    languageCode: input.region.languageCode,
                    shouldRebuildIndex: shouldRebuildIndex
                )
            }
        }
    }

    private func applyBuiltHub(
        _ hub: HolidaySearchDiscoveryHubData,
        generation: Int,
        offers: [HolidayOffer],
        languageCode: String,
        shouldRebuildIndex: Bool
    ) {
        guard isSearchPresented, hubGeneration == generation else { return }
        searchDiscoveryHub = hub
        isBuildingSearchHub = false
        hubTask = nil
        guard shouldRebuildIndex else { return }
        scheduleSearchIndexRebuild(offers: offers, languageCode: languageCode)
    }

    private func scheduleSearchIndexRebuild(offers: [HolidayOffer], languageCode: String) {
        searchIndexGeneration += 1
        let generation = searchIndexGeneration
        searchIndexTask?.cancel()
        searchIndexTask = Task.detached(priority: .utility) {
            let docs = HolidayFuzzyMatcher.prepareDocuments(
                from: offers,
                languageCode: languageCode
            )
            guard !Task.isCancelled else { return }
            await MainActor.run { [weak self] in
                guard let self, self.isSearchPresented, self.searchIndexGeneration == generation else { return }
                self.preparedSearchDocuments = docs
                self.searchDocumentsGeneration = generation
                self.searchIndexTask = nil
                self.triggerPendingSearchAfterIndexIfNeeded()
            }
        }
    }

    private func triggerPendingSearchAfterIndexIfNeeded() {
        guard trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength,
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
                self?.applySearchOutput(output, generation: generation)
            }
        }
    }

    private func resetShortSearchState() {
        isSearchDebouncing = false
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        searchResultRows = []
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
    }

    private func makeSearchBuildInput(query: String, debounce: Bool) -> SearchBuildInput {
        SearchBuildInput(
            query: query,
            debounce: debounce,
            docs: preparedSearchDocuments,
            fallbackOffers: currentOriginOffers,
            filter: filter,
            ignoreFilters: ignoreFiltersInSearch,
            todayIso: todayIso,
            referenceYear: referenceYear,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            region: activeRegion
        )
    }

    nonisolated private static func executeSearch(_ input: SearchBuildInput) async -> SearchBuildOutput? {
        if input.debounce {
            try? await Task.sleep(nanoseconds: HolidaysViewModel.searchDebounceNanoseconds)
        }
        guard !Task.isCancelled else { return nil }
        let effectiveDocs = input.docs.isEmpty
            ? HolidayFuzzyMatcher.prepareDocuments(from: input.fallbackOffers, languageCode: input.region.languageCode)
            : input.docs
        let result = HolidayFuzzyMatcher.search(
            query: input.query,
            in: effectiveDocs,
            matchesFilter: { offer in
                HolidayFiltering.matchesWithoutSearch(offer, state: input.filter, todayIso: input.todayIso)
            }
        )
        let inFilterGroups = HolidayHotelGroup.group(result.inFilter.map(\.offer))
        let allGroups = HolidayHotelGroup.group((result.inFilter + result.outsideFilter).map(\.offer))
        let groupedMatches = input.ignoreFilters ? allGroups : inFilterGroups
        let rows = buildSearchResultRows(from: groupedMatches, input: input)
        guard !Task.isCancelled else { return nil }
        return SearchBuildOutput(
            effectiveDocs: effectiveDocs,
            rows: rows,
            inFilterHotelCount: inFilterGroups.count,
            outsideFilterHotelCount: max(0, allGroups.count - inFilterGroups.count)
        )
    }

    nonisolated private static func buildSearchResultRows(
        from groups: [HolidayHotelGroup],
        input: SearchBuildInput
    ) -> [HolidaySearchResultRow] {
        groups.map { group in
            HolidaySearchResultRow(
                offer: group.primaryOffer,
                presentation: HolidayRowPresentation.make(
                    for: group,
                    todayIso: input.todayIso,
                    referenceYear: input.referenceYear,
                    showsOriginTag: input.showsOriginTag,
                    originCityByCode: input.originCityByCode,
                    region: input.region
                )
            )
        }
    }

    private func applySearchOutput(_ output: SearchBuildOutput, generation: Int) {
        guard isSearchPresented, searchGeneration == generation else { return }
        if preparedSearchDocuments.isEmpty && !output.effectiveDocs.isEmpty {
            preparedSearchDocuments = output.effectiveDocs
        }
        searchResultRows = output.rows
        inFilterSearchCount = output.inFilterHotelCount
        outsideFilterSearchCount = output.outsideFilterHotelCount
        isSearchDebouncing = false
        isSearchInFlight = false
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
        analytics.searchUsed("holidays", query.count, searchResultRows.count)
    }
}
