import Foundation

private struct V2SelectionRequest {
    let manifestGen: String
    let selectedSnapshot: Set<String>
    let origins: [String]
    let fetchTarget: HolidayV2FetchTarget
    let selectionKey: String
    let signature: String
    let generation: Int
    let hasMatchingTargetOffers: Bool
}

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

    func refreshV2ManifestIfConfigured(ignoreLocalCache: Bool = false) async -> Bool {
        guard let v2Client else { return false }
        return await refreshV2Manifest(using: v2Client, ignoreLocalCache: ignoreLocalCache)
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
        loadedV2FetchTarget = nil
        hasLoadedV2OffersOnce = false
        hasLoadedV2BrowseOnce = false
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
        resetLoadMorePagination()
        isPlanning = true
        startOriginFetchTask { viewModel in
            _ = await viewModel.loadV2ActiveSelection(preservePagination: false)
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
            isPlanning = false
            return false
        }
        originFetchGeneration += 1
        let generation = originFetchGeneration
        activeOriginFetchCount += 1
        defer { activeOriginFetchCount = max(0, activeOriginFetchCount - 1) }

        let request = makeV2SelectionRequest(manifest: activeManifest, generation: generation)
        if !request.hasMatchingTargetOffers {
            isInitialLoading = true
        }

        let catalog = await fetchV2CatalogOrHandleFailure(
            request: request,
            manifest: activeManifest,
            client: client,
            preservePagination: preservePagination
        )
        guard let catalog, isV2RequestStillCurrent(request) else { return false }

        let (calendarMetrics, outcome) = await fetchV2CalendarAndOffers(
            request: request,
            manifest: activeManifest,
            catalog: catalog,
            client: client
        )
        guard isV2RequestStillCurrent(request) else { return false }

        applyV2CalendarMetricsIfPresent(calendarMetrics, selectionKey: request.selectionKey)
        return await commitV2OffersOutcome(
            outcome,
            request: request,
            preservePagination: preservePagination
        )
    }

    private func makeV2SelectionRequest(
        manifest: HolidayV2Manifest,
        generation: Int
    ) -> V2SelectionRequest {
        let origins = effectiveV2OriginCodes
        let fetchTarget = effectiveV2FetchTarget
        let selectionKey = originSelectionKey(for: origins)
        let signature = makeV2SelectionSignature(
            gen: manifest.gen,
            origins: origins,
            fetchTarget: fetchTarget
        )
        let hasMatchingTargetOffers = !mergedCurrentOffers.isEmpty && loadedV2FetchTarget == fetchTarget
        return V2SelectionRequest(
            manifestGen: manifest.gen,
            selectedSnapshot: selectedOriginCodes,
            origins: origins,
            fetchTarget: fetchTarget,
            selectionKey: selectionKey,
            signature: signature,
            generation: generation,
            hasMatchingTargetOffers: hasMatchingTargetOffers
        )
    }

    private func refreshV2Manifest(using client: HTTPClient, ignoreLocalCache: Bool) async -> Bool {
        await hydrateV2ManifestFromDiskIfNeeded()
        do {
            let response = try await APIClient.fetchHolidaysV2Manifest(
                ifNoneMatch: v2ManifestEtag,
                ignoreLocalCache: ignoreLocalCache,
                using: client
            )
            guard !Task.isCancelled else { return true }
            await handleV2ManifestResponse(response.manifest, etag: response.etag)
            return v2Manifest != nil
        } catch {
            guard Self.isTransientV2ManifestError(error), v2Manifest != nil else {
                return false
            }
            return true
        }
    }

    private static func isTransientV2ManifestError(_ error: Error) -> Bool {
        if isCancellationErrorStatic(error) { return true }
        if let apiError = error as? APIError {
            return isTransientAPIError(apiError)
        }
        return error is URLError || (error as NSError).domain == NSURLErrorDomain
    }

    private static func isTransientAPIError(_ apiError: APIError) -> Bool {
        switch apiError {
        case .server(let statusCode, _):
            return statusCode == 408 || statusCode == 429 || statusCode >= 500
        case .cooldown:
            return true
        case .invalidResponse:
            return false
        }
    }

    private func handleV2ManifestResponse(_ fetched: HolidayV2Manifest?, etag: String?) async {
        if let etag {
            v2ManifestEtag = etag
        }
        guard let fetched else { return }
        let previousGen = v2Manifest?.gen
        let genChanged = previousGen != fetched.gen
        let hadInFlightFetch = originFetchTask != nil || activeOriginFetchCount > 0
        v2Manifest = fetched
        manifest = fetched.asLegacyManifest()
        airportOptions = HolidayCatalog.airportOptions(from: fetched.origins)
        store.saveManifestEnabled(fetched.enabled)
        let enabled = fetched.enabled && activeRegion.id == Region.europePoland.id
        if genChanged {
            invalidateV2RuntimeStateOnGenChange()
        }
        await v2ShardCache.saveManifest(fetched, etag: v2ManifestEtag, now: nowProvider())
        if genChanged {
            await v2ShardCache.invalidateForNewGeneration(fetched.gen)
        }
        guard !Task.isCancelled, v2Manifest?.gen == fetched.gen else { return }
        applyEnabledState(enabled)
        if genChanged {
            refreshActiveV2IfLoaded(enabled: enabled, hadInFlightFetch: hadInFlightFetch)
        }
    }

    private func invalidateV2RuntimeStateOnGenChange() {
        originFetchGeneration += 1
        cancelOriginFetchTask()
        hasLoadedV2BrowseOnce = false
        v2CalendarSelectionKey = nil
        loadedV2SelectionSignature = nil
        v2OriginBrowseFallbackBySelection.removeAll()
    }

    private func refreshActiveV2IfLoaded(enabled: Bool, hadInFlightFetch: Bool) {
        guard enabled, !isRefreshing else { return }
        let hasActiveFetch = hadInFlightFetch || originFetchTask != nil || activeOriginFetchCount > 0
        let shouldReload = !mergedCurrentOffers.isEmpty
            || hasActiveFetch
            || hasCompletedInitialPlan
            || errorMessage != nil
        guard shouldReload else { return }
        errorMessage = nil
        startOriginFetchTask { viewModel in
            _ = await viewModel.loadV2ActiveSelection(preservePagination: false)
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
        request: V2SelectionRequest,
        manifest: HolidayV2Manifest,
        client: HTTPClient,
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
            guard isV2RequestStillCurrent(request) else { return nil }
            await handleV2CatalogError(
                error,
                request: request,
                preservePagination: preservePagination
            )
            return nil
        }
    }

    private func handleV2CatalogError(
        _ error: Error,
        request: V2SelectionRequest,
        preservePagination: Bool
    ) async {
        guard !Self.isCancellationErrorStatic(error) else { return }
        let hasLoadedTarget = hasLoadedV2Target(request.fetchTarget)
        guard !request.hasMatchingTargetOffers, !hasLoadedTarget else {
            handleV2LoadFailure(hasMatchingTargetOffers: request.hasMatchingTargetOffers)
            return
        }
        _ = await fallbackToLegacyV1AfterV2Failure(preservePagination: preservePagination)
    }

    private func hasLoadedV2Target(_ fetchTarget: HolidayV2FetchTarget) -> Bool {
        fetchTarget == .browse ? hasLoadedV2BrowseOnce : hasLoadedV2OffersOnce
    }

    private func fetchV2CalendarAndOffers(
        request: V2SelectionRequest,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient
    ) async -> (HolidayV2CalendarMetrics?, HolidayV2LoadOutcome) {
        let shouldFetchCalendar = v2CalendarSelectionKey != request.selectionKey || calendarDayCounts == nil
        let cache = v2ShardCache
        let now = nowProvider()
        let allowedOrigins = selectedOriginCodes.isEmpty ? nil : selectedOriginCodes

        async let calendarResult: HolidayV2CalendarMetrics? = shouldFetchCalendar
            ? HolidayV2Loader.loadCalendarMetrics(
                origins: request.origins,
                manifest: manifest,
                client: client,
                cache: cache,
                now: now
            )
            : nil

        async let offersOutcome = HolidayV2Loader.loadOffers(
            origins: request.origins,
            dateWindow: request.fetchTarget.dateWindow,
            matchReturnDate: request.fetchTarget.matchReturnDate,
            allowedOrigins: allowedOrigins,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )

        return await (calendarResult, offersOutcome)
    }

    private func isV2RequestStillCurrent(_ request: V2SelectionRequest) -> Bool {
        !Task.isCancelled
            && isHolidaysTabEnabled
            && v2Manifest?.gen == request.manifestGen
            && request.selectedSnapshot == selectedOriginCodes
            && request.fetchTarget == effectiveV2FetchTarget
            && request.generation == originFetchGeneration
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
        request: V2SelectionRequest,
        preservePagination: Bool
    ) async -> Bool {
        if outcome.isPartialFailure && !outcome.offers.isEmpty {
            applyPartialV2Offers(
                outcome.offers,
                fetchTarget: request.fetchTarget,
                preservePagination: preservePagination
            )
            return false
        }
        guard outcome.succeeded else {
            return await handleFailedV2Outcome(
                outcome,
                request: request,
                preservePagination: preservePagination
            )
        }
        let filtered = filterOffersForSelectedOrigins(outcome.offers)
        recordLoadedV2Target(request.fetchTarget, signature: request.signature)
        errorMessage = nil
        if request.fetchTarget == .browse {
            v2OriginBrowseFallbackBySelection[request.selectionKey] = filtered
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

    private func recordLoadedV2Target(_ fetchTarget: HolidayV2FetchTarget, signature: String?) {
        hasLoadedV2OffersOnce = true
        if fetchTarget == .browse {
            hasLoadedV2BrowseOnce = true
        }
        loadedV2SelectionSignature = signature
        loadedV2FetchTarget = fetchTarget
    }

    private func applyPartialV2Offers(
        _ offers: [HolidayOffer],
        fetchTarget: HolidayV2FetchTarget,
        preservePagination: Bool
    ) {
        recordLoadedV2Target(fetchTarget, signature: nil)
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
        request: V2SelectionRequest,
        preservePagination: Bool
    ) async -> Bool {
        guard !outcome.isCancelled else { return false }
        let hasLoadedTarget = hasLoadedV2Target(request.fetchTarget)
        guard !request.hasMatchingTargetOffers, !hasLoadedTarget else {
            handleV2LoadFailure(hasMatchingTargetOffers: request.hasMatchingTargetOffers)
            return false
        }
        return await fallbackToLegacyV1AfterV2Failure(preservePagination: preservePagination)
    }

    private func fallbackToLegacyV1AfterV2Failure(preservePagination: Bool) async -> Bool {
        clearStaleV2TargetOffers()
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
            errorMessage = nil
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

    private func handleV2LoadFailure(hasMatchingTargetOffers: Bool) {
        isInitialLoading = false
        isPlanning = false
        hasCompletedInitialPlan = true
        guard !hasMatchingTargetOffers else { return }
        clearStaleV2TargetOffers()
        errorMessage = "Nie udało się pobrać ofert wycieczek."
    }

    private func clearStaleV2TargetOffers() {
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        isPlanning = false
        resetLoadMorePagination(clearEntries: true)
        loadedV2SelectionSignature = nil
        loadedV2FetchTarget = nil
        mergedCurrentOffers = []
        feedPlan = .empty
        clearSearchIndexState()
        searchResultRows = []
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
    }
}
