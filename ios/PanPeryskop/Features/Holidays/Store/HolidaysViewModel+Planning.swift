import Foundation

extension HolidaysViewModel {
    func rebuildCalendarMetricsIfNeeded() {
        let currentV2Key = originSelectionKey(for: effectiveV2OriginCodes)
        if isV2Active && v2CalendarSelectionKey == currentV2Key && calendarDayCounts != nil {
            return
        }
        guard !mergedCurrentOffers.isEmpty else {
            calendarDayCounts = nil
            calendarDayMinPrices = nil
            return
        }
        var counts: [String: Int] = [:]
        var minPrices: [String: Int] = [:]
        for offer in mergedCurrentOffers {
            let day = offer.departureDate
            counts[day, default: 0] += 1
            minPrices[day] = min(minPrices[day] ?? offer.pricePerPerson, offer.pricePerPerson)
        }
        calendarDayCounts = counts
        calendarDayMinPrices = minPrices
    }

    func resetLoadMorePagination() {
        loadMoreState.visibleRowCount = Self.pageSize
        loadMoreState.hasMore = false
    }

    func syncLoadMoreState(resetPage: Bool) {
        if resetPage {
            loadMoreState.visibleRowCount = Self.pageSize
        }
        loadMoreState.hasMore = loadMoreState.visibleRowCount < feedPlan.groupedHotels.count
    }

    func resetPaginationAndRebuild() {
        loadMoreState.visibleRowCount = Self.pageSize
        schedulePlanRebuild()
        if isSearchPresented && trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength {
            scheduleSearch(debounce: false)
        }
    }

    func rebuildPlanSynchronously() {
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        isPlanning = false
        let plan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: currentOriginOffers,
            allCountryFallbackOffers: offersByOrigin[HolidayCatalog.allOriginCode] ?? [],
            originFallbackOffers: currentV2OriginFallbackOffers(),
            showsOriginTag: showsOriginTag,
            originCityLabel: selectedOriginCityLabel,
            originCityByCode: originCityByCode,
            filter: filter,
            todayIso: todayIso,
            region: activeRegion,
            visibleRowLimit: loadMoreState.visibleRowCount
        )
        feedPlan = plan
        hasCompletedInitialPlan = true
        syncLoadMoreState(resetPage: false)
    }

    func schedulePlanRebuild() {
        planGeneration += 1
        let generation = planGeneration
        let originOffers = currentOriginOffers
        let allFallbackOffers = offersByOrigin[HolidayCatalog.allOriginCode] ?? []
        let originFallbackOffers = currentV2OriginFallbackOffers()
        let showOrigin = showsOriginTag
        let originCityLabel = selectedOriginCityLabel
        let cityMap = originCityByCode
        let currentFilter = filter
        let currentTodayIso = todayIso
        let region = activeRegion
        let rowLimit = loadMoreState.visibleRowCount

        isPlanning = true
        planTask?.cancel()
        planTask = Task.detached(priority: .userInitiated) {
            let plan = HolidayDiscoveryPlanner.buildPlan(
                originOffers: originOffers,
                allCountryFallbackOffers: allFallbackOffers,
                originFallbackOffers: originFallbackOffers,
                showsOriginTag: showOrigin,
                originCityLabel: originCityLabel,
                originCityByCode: cityMap,
                filter: currentFilter,
                todayIso: currentTodayIso,
                region: region,
                visibleRowLimit: rowLimit
            )
            await MainActor.run { [weak self] in
                guard let self, self.planGeneration == generation else { return }
                let expandedPlan = plan.expandingVisibleRows(to: self.loadMoreState.visibleRowCount)
                self.feedPlan = expandedPlan
                self.hasCompletedInitialPlan = true
                self.isPlanning = false
                self.syncLoadMoreState(resetPage: false)
                self.fetchAllFallbackIfNeeded(for: expandedPlan)
            }
        }
    }

    func currentV2OriginFallbackOffers() -> [HolidayOffer] {
        guard isV2Active else { return [] }
        let selectionKey = originSelectionKey(for: effectiveV2OriginCodes)
        return v2OriginBrowseFallbackBySelection[selectionKey] ?? []
    }

    func fetchAllFallbackIfNeeded(for plan: HolidayFeedPlan) {
        guard isHolidaysTabEnabled,
              !didAttemptAllFallbackFetch,
              needsFallbackFetch(for: plan)
        else {
            return
        }
        didAttemptAllFallbackFetch = true
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = Task { [weak self] in
            await self?.fetchAllFallbackSnapshot()
        }
    }

    private func needsFallbackFetch(for plan: HolidayFeedPlan) -> Bool {
        if isV2Active && plan.filteredOffers.isEmpty && plan.emptyFallbackShelves.isEmpty {
            let hasOriginBrowse = !currentV2OriginFallbackOffers().isEmpty
            let hasAll = offersByOrigin[HolidayCatalog.allOriginCode] != nil
            return !hasOriginBrowse || !hasAll
        }
        let allCode = HolidayCatalog.allOriginCode
        guard !selectedOriginCodes.isEmpty,
              !currentOriginOffers.isEmpty,
              offersByOrigin[allCode] == nil
        else {
            return false
        }
        if currentOriginOffers.count < HolidayDiscoveryPlanner.minimumShelfCards {
            return true
        }
        return plan.filteredOffers.isEmpty && plan.emptyFallbackShelves.isEmpty
    }

    private func fetchAllFallbackSnapshot() async {
        if let activeManifest = v2Manifest, let client = v2Client {
            await fetchV2FallbackOffers(manifest: activeManifest, client: client)
            return
        }
        let allCode = HolidayCatalog.allOriginCode
        let targetGen = manifestOriginMeta(for: allCode)?.gen
        let existingEtag = etagByOrigin[allCode]
        do {
            let result = try await APIClient.fetchHolidaysOriginSnapshot(
                originCode: allCode,
                gen: targetGen,
                ifNoneMatch: existingEtag,
                using: httpClient
            )
            await handleAllFallbackResult(result.snapshot, etag: result.etag, existingEtag: existingEtag)
        } catch {
            didAttemptAllFallbackFetch = false
        }
    }

    private func fetchV2FallbackOffers(manifest: HolidayV2Manifest, client: HTTPClient) async {
        do {
            let catalog = try await HolidayV2Loader.loadCatalog(
                manifest: manifest,
                client: client,
                cache: v2ShardCache,
                now: nowProvider()
            )
            let updatedOrigin = await fetchV2OriginBrowseFallbackIfNeeded(
                manifest: manifest,
                catalog: catalog,
                client: client
            )
            let updatedAll = await fetchV2NationwideFallbackIfNeeded(
                manifest: manifest,
                catalog: catalog,
                client: client
            )
            guard !Task.isCancelled, isHolidaysTabEnabled, updatedOrigin || updatedAll else {
                didAttemptAllFallbackFetch = false
                return
            }
            schedulePlanRebuild()
        } catch {
            didAttemptAllFallbackFetch = false
        }
    }

    private func fetchV2OriginBrowseFallbackIfNeeded(
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient
    ) async -> Bool {
        let origins = effectiveV2OriginCodes
        let selectionKey = originSelectionKey(for: origins)
        guard v2OriginBrowseFallbackBySelection[selectionKey] == nil else { return false }
        let outcome = await HolidayV2Loader.loadBrowseOffers(
            origins: origins,
            allowedOrigins: selectedOriginCodes.isEmpty ? nil : selectedOriginCodes,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: v2ShardCache,
            now: nowProvider()
        )
        guard !Task.isCancelled, outcome.succeeded, !outcome.offers.isEmpty else { return false }
        v2OriginBrowseFallbackBySelection[selectionKey] = filterOffersForSelectedOrigins(outcome.offers)
        return true
    }

    private func fetchV2NationwideFallbackIfNeeded(
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient
    ) async -> Bool {
        let allCode = HolidayCatalog.allOriginCode
        guard !selectedOriginCodes.isEmpty, offersByOrigin[allCode] == nil else { return false }
        let outcome = await HolidayV2Loader.loadBrowseOffers(
            origins: [allCode],
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: v2ShardCache,
            now: nowProvider()
        )
        guard !Task.isCancelled, outcome.succeeded, !outcome.offers.isEmpty else { return false }
        storeOriginOffers(outcome.offers, for: allCode)
        return true
    }

    private func handleAllFallbackResult(
        _ snapshot: HolidayOriginSnapshot?,
        etag: String?,
        existingEtag: String?
    ) async {
        guard !Task.isCancelled, isHolidaysTabEnabled else { return }
        let allCode = HolidayCatalog.allOriginCode
        if let etag {
            etagByOrigin[allCode] = etag
        }
        guard let snapshot else { return }
        storeOriginOffers(snapshot.offers, for: allCode)
        generationByOrigin[allCode] = snapshot.gen
        await store.saveSnapshot(snapshot, originCode: allCode, etag: etag ?? existingEtag, now: nowProvider())
        guard !selectedOriginCodes.isEmpty else { return }
        schedulePlanRebuild()
    }
}
