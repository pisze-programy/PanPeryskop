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
        if preparedSearchDocuments.isEmpty && !mergedCurrentOffers.isEmpty {
            scheduleHubAndIndexRebuild()
        }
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
        isSearchDebouncing = false
        ignoreFiltersInSearch = false
        clearSearchIndexState()
        guard !searchQuery.isEmpty || !searchResultRows.isEmpty else { return }
        searchQuery = ""
        searchResultRows = []
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
    }

    func refreshSearchIndexIfPresented() {
        if isSearchPresented {
            scheduleHubAndIndexRebuild()
            return
        }
        clearSearchIndexState()
    }

    func clearSearchIndexState() {
        hubGeneration += 1
        hubTask?.cancel()
        hubTask = nil
        preparedSearchDocuments = []
        searchDiscoveryHub = .empty
    }

    func scheduleHubAndIndexRebuild() {
        guard isSearchPresented else { return }
        hubGeneration += 1
        let generation = hubGeneration
        let offers = currentOriginOffers
        let originLabel = selectedOriginCityLabel
        let showOrigin = showsOriginTag
        let cityMap = originCityByCode
        let currentTodayIso = todayIso
        let region = activeRegion

        hubTask?.cancel()
        hubTask = Task.detached(priority: .userInitiated) {
            let hub = HolidayDiscoveryHubBuilder.build(
                offers: offers,
                originLabel: originLabel,
                showsOriginTag: showOrigin,
                originCityByCode: cityMap,
                todayIso: currentTodayIso,
                region: region
            )
            let docs = HolidayFuzzyMatcher.prepareDocuments(
                from: offers,
                languageCode: region.languageCode
            )
            await MainActor.run { [weak self] in
                guard let self, self.isSearchPresented, self.hubGeneration == generation else { return }
                self.searchDiscoveryHub = hub
                self.preparedSearchDocuments = docs
                self.searchDocumentsGeneration = generation
                if self.trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength
                    && self.searchResultRows.isEmpty
                    && !self.isSearchInFlight
                {
                    self.scheduleSearch(debounce: false)
                }
            }
        }
    }

    func scheduleSearch(debounce: Bool) {
        searchGeneration += 1
        let generation = searchGeneration
        let query = trimmedSearchQuery
        searchTask?.cancel()
        searchTask = nil

        guard query.count >= HolidayFuzzyMatcher.minimumQueryLength else {
            isSearchDebouncing = false
            isSearchInFlight = false
            pendingSearchLogOnComplete = false
            searchResultRows = []
            inFilterSearchCount = 0
            outsideFilterSearchCount = 0
            return
        }

        isSearchDebouncing = debounce
        isSearchInFlight = true
        let docs = preparedSearchDocuments
        let fallbackOffers = currentOriginOffers
        let currentFilter = filter
        let ignoreFilters = ignoreFiltersInSearch
        let currentTodayIso = todayIso
        let currentRefYear = referenceYear
        let showOrigin = showsOriginTag
        let cityMap = originCityByCode
        let region = activeRegion

        searchTask = Task.detached(priority: .userInitiated) {
            if debounce {
                try? await Task.sleep(nanoseconds: HolidaysViewModel.searchDebounceNanoseconds)
                guard !Task.isCancelled else { return }
            }
            let effectiveDocs = docs.isEmpty
                ? HolidayFuzzyMatcher.prepareDocuments(from: fallbackOffers, languageCode: region.languageCode)
                : docs
            let result = HolidayFuzzyMatcher.search(
                query: query,
                in: effectiveDocs,
                matchesFilter: { offer in
                    HolidayFiltering.matchesWithoutSearch(offer, state: currentFilter, todayIso: currentTodayIso)
                }
            )
            let inFilterGroups = HolidayHotelGroup.group(result.inFilter.map(\.offer))
            let allGroups = HolidayHotelGroup.group((result.inFilter + result.outsideFilter).map(\.offer))
            let groupedMatches = ignoreFilters ? allGroups : inFilterGroups
            let inFilterHotelCount = inFilterGroups.count
            let outsideFilterHotelCount = max(0, allGroups.count - inFilterGroups.count)
            let rows = groupedMatches.map { group in
                HolidaySearchResultRow(
                    offer: group.primaryOffer,
                    presentation: HolidayRowPresentation.make(
                        for: group,
                        todayIso: currentTodayIso,
                        referenceYear: currentRefYear,
                        showsOriginTag: showOrigin,
                        originCityByCode: cityMap,
                        region: region
                    )
                )
            }
            guard !Task.isCancelled else { return }
            await MainActor.run { [weak self] in
                guard let self, self.isSearchPresented, self.searchGeneration == generation else { return }
                if self.preparedSearchDocuments.isEmpty && !effectiveDocs.isEmpty {
                    self.preparedSearchDocuments = effectiveDocs
                }
                self.searchResultRows = rows
                self.inFilterSearchCount = inFilterHotelCount
                self.outsideFilterSearchCount = outsideFilterHotelCount
                self.isSearchDebouncing = false
                self.isSearchInFlight = false
                self.completePendingSearchLogIfNeeded()
            }
        }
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
