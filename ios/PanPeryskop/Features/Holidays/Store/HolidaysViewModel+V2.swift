import Foundation

extension HolidaysViewModel {
    static func resolveV2FetchTarget(
        dateWindow: HolidayDateWindow?,
        tripTypes: Set<HolidayTripTypeFilter>,
        todayIso: String
    ) -> HolidayV2FetchTarget {
        if let dateWindow {
            return .dateWindow(dateWindow)
        }
        guard tripTypes.contains(.lastMinute),
              let endIso = HolidayFormatters.isoByAddingDays(HolidayFiltering.lastMinuteHorizonDays, to: todayIso)
        else {
            return .browse
        }
        return .lastMinute(HolidayDateWindow(fromIso: todayIso, toIso: endIso))
    }

    func refreshV2ManifestIfConfigured() async -> Bool {
        guard let v2Client else { return false }
        return await refreshV2Manifest(using: v2Client)
    }

    func loadCurrentV2OriginIfNeeded() async {
        guard isHolidaysTabEnabled else { return }
        refreshTodayCache()
        guard !isCurrentV2SelectionAlreadyLoaded() else { return }
        _ = await loadV2ActiveSelection(preservePagination: false)
    }

    func hydrateV2ManifestFromDiskIfNeeded() async {
        guard v2Manifest == nil,
              manifest == nil,
              let cached = await v2ShardCache.loadCachedManifest(now: nowProvider())
        else {
            return
        }
        guard v2Manifest == nil, manifest == nil else { return }
        v2Manifest = cached.manifest
        v2ManifestEtag = cached.etag
        manifest = cached.manifest.asLegacyManifest()
        airportOptions = HolidayCatalog.airportOptions(from: cached.manifest.origins)
        let enabled = cached.manifest.enabled && activeRegion.id == Region.europePoland.id
        applyEnabledState(enabled)
    }

    func clearV2OnlyState() async {
        v2Manifest = nil
        v2ManifestEtag = nil
        v2CalendarSelectionKey = nil
        loadedV2SelectionSignature = nil
        v2OriginBrowseFallbackBySelection.removeAll()
        await v2ShardCache.clearMemory()
        await v2ShardCache.clearCachedManifest()
    }

    func clearV2StateForLegacyFallback() async {
        await clearV2OnlyState()
        manifest = nil
        manifestEtag = nil
    }

    func handleV2FetchTargetMutation(previous: HolidayV2FetchTarget) {
        guard isV2Active, effectiveV2FetchTarget != previous else {
            resetPaginationAndRebuild()
            return
        }
        loadMoreState.visibleRowCount = Self.pageSize
        isPlanning = true
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            guard let self else { return }
            _ = await self.loadV2ActiveSelection(preservePagination: false)
        }
    }

    func loadHotelTerms(for group: HolidayHotelGroup) async -> [HolidayOffer] {
        guard let activeManifest = v2Manifest, let client = v2Client else {
            return group.terms
        }
        guard let catalog = try? await HolidayV2Loader.loadCatalog(
            manifest: activeManifest,
            client: client,
            cache: v2ShardCache,
            now: nowProvider()
        ) else {
            return group.terms
        }
        let fetched = await HolidayV2Loader.loadHotelTerms(
            for: group,
            origins: effectiveV2OriginCodes,
            allowedOrigins: selectedOriginCodes.isEmpty ? nil : selectedOriginCodes,
            todayIso: todayIso,
            dateWindow: effectiveV2FetchTarget.dateWindow,
            manifest: activeManifest,
            catalog: catalog,
            client: client,
            cache: v2ShardCache,
            now: nowProvider()
        )
        let filtered = HolidayFiltering.filterAndSort(fetched, state: filter, todayIso: todayIso)
        if !filtered.isEmpty {
            return filtered
        }
        let sorted = HolidayFiltering.sortOffers(fetched, by: filter.sort)
        return sorted.isEmpty ? group.terms : sorted
    }

    @discardableResult
    func loadV2ActiveSelection(preservePagination: Bool) async -> Bool {
        guard isHolidaysTabEnabled,
              let activeManifest = v2Manifest,
              let client = v2Client
        else {
            return false
        }
        originFetchGeneration += 1
        let generation = originFetchGeneration
        let selectedSnapshot = selectedOriginCodes
        let origins = effectiveV2OriginCodes
        let fetchTarget = effectiveV2FetchTarget
        let selectionKey = originSelectionKey(for: origins)
        let signature = makeV2SelectionSignature(
            gen: activeManifest.gen,
            origins: origins,
            fetchTarget: fetchTarget
        )
        let hasExisting = !mergedCurrentOffers.isEmpty
        if !hasExisting {
            isInitialLoading = true
        }

        let catalog = await fetchV2CatalogOrHandleFailure(
            manifest: activeManifest,
            client: client,
            hasExisting: hasExisting,
            preservePagination: preservePagination
        )
        guard let catalog else { return false }
        guard isV2RequestStillCurrent(
            selectedSnapshot: selectedSnapshot,
            fetchTarget: fetchTarget,
            generation: generation
        ) else {
            return false
        }

        let (calendarMetrics, outcome) = await fetchV2CalendarAndOffers(
            origins: origins,
            selectionKey: selectionKey,
            fetchTarget: fetchTarget,
            manifest: activeManifest,
            catalog: catalog,
            client: client
        )

        guard isV2RequestStillCurrent(
            selectedSnapshot: selectedSnapshot,
            fetchTarget: fetchTarget,
            generation: generation
        ) else {
            return false
        }

        applyV2CalendarMetricsIfPresent(calendarMetrics, selectionKey: selectionKey)
        return await commitV2OffersOutcome(
            outcome,
            fetchTarget: fetchTarget,
            selectionKey: selectionKey,
            signature: signature,
            preservePagination: preservePagination,
            hasExisting: hasExisting
        )
    }

    private func refreshV2Manifest(using client: HTTPClient) async -> Bool {
        await hydrateV2ManifestFromDiskIfNeeded()
        do {
            let response = try await APIClient.fetchHolidaysV2Manifest(
                ifNoneMatch: v2ManifestEtag,
                using: client
            )
            await handleV2ManifestResponse(response.manifest, etag: response.etag)
            return v2Manifest != nil
        } catch {
            return false
        }
    }

    private func handleV2ManifestResponse(_ fetched: HolidayV2Manifest?, etag: String?) async {
        if let etag {
            v2ManifestEtag = etag
        }
        guard let fetched else { return }
        let previousGen = v2Manifest?.gen
        v2Manifest = fetched
        manifest = fetched.asLegacyManifest()
        airportOptions = HolidayCatalog.airportOptions(from: fetched.origins)
        store.saveManifestEnabled(fetched.enabled)
        await v2ShardCache.saveManifest(fetched, etag: v2ManifestEtag, now: nowProvider())
        let enabled = fetched.enabled && activeRegion.id == Region.europePoland.id
        applyEnabledState(enabled)
        if let previousGen, previousGen != fetched.gen {
            await v2ShardCache.invalidateForNewGeneration(fetched.gen)
            v2CalendarSelectionKey = nil
            loadedV2SelectionSignature = nil
            v2OriginBrowseFallbackBySelection.removeAll()
            refreshActiveV2IfLoaded(enabled: enabled)
        }
    }

    private func refreshActiveV2IfLoaded(enabled: Bool) {
        guard enabled, !isRefreshing, !mergedCurrentOffers.isEmpty else { return }
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            _ = await self?.loadV2ActiveSelection(preservePagination: false)
        }
    }

    private func isCurrentV2SelectionAlreadyLoaded() -> Bool {
        guard let activeManifest = v2Manifest,
              hasCompletedInitialPlan,
              errorMessage == nil
        else {
            return false
        }
        let signature = makeV2SelectionSignature(
            gen: activeManifest.gen,
            origins: effectiveV2OriginCodes,
            fetchTarget: effectiveV2FetchTarget
        )
        return loadedV2SelectionSignature == signature
    }

    private func makeV2SelectionSignature(
        gen: String,
        origins: [String],
        fetchTarget: HolidayV2FetchTarget
    ) -> String {
        let originsKey = originSelectionKey(for: origins)
        return "\(gen)|\(originsKey)|\(fetchTarget.signatureComponent)"
    }

    private func fetchV2CatalogOrHandleFailure(
        manifest: HolidayV2Manifest,
        client: HTTPClient,
        hasExisting: Bool,
        preservePagination: Bool
    ) async -> HolidayV2Catalog? {
        do {
            return try await HolidayV2Loader.loadCatalog(
                manifest: manifest,
                client: client,
                cache: v2ShardCache,
                now: nowProvider()
            )
        } catch {
            await handleV2CatalogError(
                error,
                hasExisting: hasExisting,
                preservePagination: preservePagination
            )
            return nil
        }
    }

    private func handleV2CatalogError(
        _ error: Error,
        hasExisting: Bool,
        preservePagination: Bool
    ) async {
        guard !Self.isCancellationErrorStatic(error) else { return }
        guard !hasLoadedV2OffersOnce, !hasExisting else {
            handleV2LoadFailure(hasExisting: hasExisting)
            return
        }
        _ = await fallbackToLegacyV1AfterV2Failure(preservePagination: preservePagination)
    }

    private func fetchV2CalendarAndOffers(
        origins: [String],
        selectionKey: String,
        fetchTarget: HolidayV2FetchTarget,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient
    ) async -> (HolidayV2CalendarMetrics?, HolidayV2LoadOutcome) {
        let shouldFetchCalendar = v2CalendarSelectionKey != selectionKey || calendarDayCounts == nil
        let cache = v2ShardCache
        let now = nowProvider()
        let allowedOrigins = selectedOriginCodes.isEmpty ? nil : selectedOriginCodes

        async let calendarResult: HolidayV2CalendarMetrics? = shouldFetchCalendar
            ? HolidayV2Loader.loadCalendarMetrics(
                origins: origins,
                manifest: manifest,
                client: client,
                cache: cache,
                now: now
            )
            : nil

        async let offersOutcome = HolidayV2Loader.loadOffers(
            origins: origins,
            dateWindow: fetchTarget.dateWindow,
            matchReturnDate: fetchTarget.matchReturnDate,
            allowedOrigins: allowedOrigins,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )

        return await (calendarResult, offersOutcome)
    }

    private func isV2RequestStillCurrent(
        selectedSnapshot: Set<String>,
        fetchTarget: HolidayV2FetchTarget,
        generation: Int
    ) -> Bool {
        !Task.isCancelled
            && isHolidaysTabEnabled
            && selectedSnapshot == selectedOriginCodes
            && fetchTarget == effectiveV2FetchTarget
            && generation == originFetchGeneration
    }

    private func applyV2CalendarMetricsIfPresent(
        _ metrics: HolidayV2CalendarMetrics?,
        selectionKey: String
    ) {
        guard let metrics else { return }
        v2CalendarSelectionKey = selectionKey
        calendarDayCounts = metrics.dayCounts
        calendarDayMinPrices = metrics.dayMinPrices
    }

    private func commitV2OffersOutcome(
        _ outcome: HolidayV2LoadOutcome,
        fetchTarget: HolidayV2FetchTarget,
        selectionKey: String,
        signature: String,
        preservePagination: Bool,
        hasExisting: Bool
    ) async -> Bool {
        if outcome.isPartialFailure && !outcome.offers.isEmpty {
            applyPartialV2Offers(outcome.offers, preservePagination: preservePagination)
            return false
        }
        guard outcome.succeeded else {
            return await handleFailedV2Outcome(
                outcome,
                preservePagination: preservePagination,
                hasExisting: hasExisting
            )
        }
        let filtered = filterOffersForSelectedOrigins(outcome.offers)
        hasLoadedV2OffersOnce = true
        loadedV2SelectionSignature = signature
        errorMessage = nil
        if fetchTarget == .browse {
            v2OriginBrowseFallbackBySelection[selectionKey] = filtered
            await store.refreshCachedOriginsIndex()
        }
        mergedCurrentOffers = filtered
        if !preservePagination {
            resetLoadMorePagination()
        }
        isInitialLoading = false
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
        return true
    }

    private func applyPartialV2Offers(_ offers: [HolidayOffer], preservePagination: Bool) {
        hasLoadedV2OffersOnce = true
        loadedV2SelectionSignature = nil
        errorMessage = nil
        mergedCurrentOffers = filterOffersForSelectedOrigins(offers)
        if !preservePagination {
            resetLoadMorePagination()
        }
        isInitialLoading = false
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
    }

    private func handleFailedV2Outcome(
        _ outcome: HolidayV2LoadOutcome,
        preservePagination: Bool,
        hasExisting: Bool
    ) async -> Bool {
        guard !outcome.isCancelled else { return false }
        guard !hasExisting, !hasLoadedV2OffersOnce else {
            handleV2LoadFailure(hasExisting: hasExisting)
            return false
        }
        return await fallbackToLegacyV1AfterV2Failure(preservePagination: preservePagination)
    }

    private func fallbackToLegacyV1AfterV2Failure(preservePagination: Bool) async -> Bool {
        await clearV2StateForLegacyFallback()
        await refreshLegacyV1Manifest()
        guard isHolidaysTabEnabled else {
            isInitialLoading = false
            return false
        }
        let codes = effectiveFetchOriginCodes
        for code in codes {
            await hydrateOriginFromDiskIfNeeded(code)
        }
        await hydrateAllOriginFallbackFromDiskIfNeeded()
        guard codes == effectiveFetchOriginCodes else { return false }
        if hasAnyLoadedOffers(for: codes) {
            await rebuildMergedOffersAndPlan(for: codes, preservePagination: preservePagination)
            isInitialLoading = false
        }
        let codesToFetch = preservePagination ? codes : codes.filter { needsOriginNetworkFetch(for: $0) }
        guard !codesToFetch.isEmpty else { return true }
        return await fetchOriginSnapshots(
            codes: codesToFetch,
            allSelectedCodes: codes,
            force: preservePagination
        )
    }

    private func handleV2LoadFailure(hasExisting: Bool) {
        isInitialLoading = false
        isPlanning = false
        hasCompletedInitialPlan = true
        guard !hasExisting else { return }
        errorMessage = "Nie udało się pobrać ofert wycieczek."
    }
}
