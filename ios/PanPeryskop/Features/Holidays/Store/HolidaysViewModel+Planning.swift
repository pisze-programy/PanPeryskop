import Foundation
import SwiftUI

extension HolidaysViewModel {
    func rebuildCalendarMetricsIfNeeded() {
        let hasCalendarFilter = !filter.countries.isEmpty || !filter.boards.isEmpty
        if hasCalendarFilter {
            rebuildFilteredCalendarMetrics()
            return
        }
        if applyRawV2CalendarMetricsIfCurrent() {
            return
        }
        applyOfferDerivedCalendarMetrics(from: mergedCurrentOffers, applyFilter: false)
    }

    private func applyRawV2CalendarMetricsIfCurrent() -> Bool {
        let currentV2Key = originSelectionKey(for: effectiveV2OriginCodes)
        guard isV2Active,
              v2CalendarSelectionKey == currentV2Key,
              let raw = v2RawCalendarMetrics
        else {
            return false
        }
        calendarDayCounts = raw.dayCounts.filter { $0.key >= todayIso }
        calendarDayMinPrices = raw.dayMinPrices.filter { $0.key >= todayIso }
        return true
    }

    private func rebuildFilteredCalendarMetrics() {
        let sourceOffers = calendarMetricSourceOffers()
        guard !sourceOffers.isEmpty else {
            if !applyRawV2CalendarMetricsIfCurrent() {
                calendarDayCounts = nil
                calendarDayMinPrices = nil
            }
            return
        }
        applyOfferDerivedCalendarMetrics(from: sourceOffers, applyFilter: true)
    }

    private func calendarMetricSourceOffers() -> [HolidayOffer] {
        guard isV2Active, filter.dateWindow != nil else {
            return mergedCurrentOffers
        }
        let browseFallback = currentV2OriginFallbackOffers()
        guard !browseFallback.isEmpty else {
            return mergedCurrentOffers
        }
        var seenIDs: Set<String> = []
        seenIDs.reserveCapacity(browseFallback.count + mergedCurrentOffers.count)
        return (browseFallback + mergedCurrentOffers).filter { seenIDs.insert($0.id).inserted }
    }

    private func applyOfferDerivedCalendarMetrics(
        from offers: [HolidayOffer],
        applyFilter: Bool
    ) {
        guard !offers.isEmpty else {
            calendarDayCounts = nil
            calendarDayMinPrices = nil
            return
        }
        var counts: [String: Int] = [:]
        var minPrices: [String: Int] = [:]
        for offer in offers where matchesCalendarMetricScope(offer, applyFilter: applyFilter) {
            let day = offer.departureDate
            counts[day, default: 0] += 1
            minPrices[day] = min(minPrices[day] ?? offer.pricePerPerson, offer.pricePerPerson)
        }
        calendarDayCounts = counts
        calendarDayMinPrices = minPrices
    }

    private func matchesCalendarMetricScope(_ offer: HolidayOffer, applyFilter: Bool) -> Bool {
        guard HolidayFiltering.isDepartingOnOrAfterToday(offer, todayIso: todayIso) else {
            return false
        }
        guard applyFilter else { return true }
        if !filter.countries.isEmpty && !filter.countries.contains(offer.country) {
            return false
        }
        if !filter.boards.isEmpty && !filter.boards.contains(where: { $0.matches(offer) }) {
            return false
        }
        return true
    }

    func cancelLoadMoreTask() {
        loadMoreGeneration += 1
        loadMoreTask?.cancel()
        loadMoreTask = nil
        isLoadMoreInFlight = false
        loadMoreState.isLoadingMore = false
    }

    func resetLoadMorePagination(clearEntries: Bool = false) {
        cancelLoadMoreTask()
        requestedVisibleRowCount = Self.pageSize
        loadMoreState.visibleRowCount = Self.pageSize
        loadMoreState.hasMore = false
        loadMoreState.isLoadingMore = false
        loadMoreState.prefetchIDs = []
        guard clearEntries else { return }
        materializedRowCount = 0
        placedModuleCount = 0
        nextModuleInsertionRow = HolidayDiscoveryPlanner.firstInlineModuleAfterRow
        loadMoreState.entries = []
    }

    func syncLoadMoreState(from plan: HolidayFeedPlan) {
        cancelLoadMoreTask()
        materializedRowCount = plan.materializedRowCount
        placedModuleCount = plan.placedModuleCount
        nextModuleInsertionRow = plan.nextModuleInsertionRow
        let visibleCount = max(Self.pageSize, plan.materializedRowCount)
        requestedVisibleRowCount = visibleCount
        let hasMore = plan.materializedRowCount < plan.groupedHotels.count
        let prefetchIDs = Self.makePrefetchIDs(
            groups: plan.groupedHotels,
            visibleCount: plan.materializedRowCount,
            hasMore: hasMore
        )
        loadMoreState.prefetchIDs = prefetchIDs
        loadMoreState.entries = plan.verticalEntries
        loadMoreState.visibleRowCount = visibleCount
        loadMoreState.hasMore = hasMore
        loadMoreState.isLoadingMore = false
    }

    func scheduleNextPageLoad() {
        guard loadMoreState.hasMore, !loadMoreState.isLoadingMore, !isLoadMoreInFlight else { return }
        let groups = feedPlan.groupedHotels
        let startRow = materializedRowCount
        let endRow = min(groups.count, startRow + Self.pageSize)
        guard endRow > startRow else { return }

        loadMoreGeneration += 1
        let pageGeneration = loadMoreGeneration
        let generation = planGeneration
        let highlightedIDs = feedPlan.highlightedOfferIDs
        let inlineModules = feedPlan.inlineModules
        let context = feedPlan.presentationContext
        let startModuleIndex = placedModuleCount
        let startInsertionRow = nextModuleInsertionRow

        isLoadMoreInFlight = true
        requestedVisibleRowCount = max(requestedVisibleRowCount, endRow)
        let analyticsValue = HolidayAnalyticsFormatter.paginationValue(visibleCount: endRow, pageSize: Self.pageSize)
        analytics.filterChanged("holidays", "pagination", analyticsValue)

        loadMoreTask = Task { @MainActor [weak self] in
            guard let self,
                  self.planGeneration == generation,
                  self.loadMoreGeneration == pageGeneration
            else {
                return
            }
            self.loadMoreState.isLoadingMore = true
            let page = await Task.detached(priority: .userInitiated) {
                HolidayDiscoveryPlanner.materializePage(
                    groups: groups,
                    range: startRow..<endRow,
                    highlightedIDs: highlightedIDs,
                    inlineModules: inlineModules,
                    context: context,
                    placedModuleCount: startModuleIndex,
                    nextModuleInsertionRow: startInsertionRow
                )
            }.value
            self.commitMaterializedPage(
                page,
                groups: groups,
                startRow: startRow,
                endRow: endRow,
                planGeneration: generation,
                pageGeneration: pageGeneration
            )
        }
    }

    private func commitMaterializedPage(
        _ page: HolidayMaterializedPage,
        groups: [HolidayHotelGroup],
        startRow: Int,
        endRow: Int,
        planGeneration generation: Int,
        pageGeneration: Int
    ) {
        guard !Task.isCancelled,
              self.planGeneration == generation,
              self.loadMoreGeneration == pageGeneration
        else {
            return
        }
        materializedRowCount = endRow
        placedModuleCount = page.placedModuleCount
        nextModuleInsertionRow = page.nextModuleInsertionRow
        isLoadMoreInFlight = false
        loadMoreTask = nil

        let hasMore = endRow < groups.count
        let nextPrefetchIDs = Self.makePrefetchIDs(
            groups: groups,
            visibleCount: endRow,
            hasMore: hasMore
        )
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            loadMoreState.prefetchIDs = nextPrefetchIDs
            loadMoreState.entries.append(contentsOf: page.entries)
            loadMoreState.visibleRowCount = endRow
            loadMoreState.hasMore = hasMore
            loadMoreState.isLoadingMore = false
        }
        prefetchUpcomingThumbnails(groups: groups, startingAt: startRow)
    }

    func prefetchUpcomingThumbnails(groups: [HolidayHotelGroup], startingAt index: Int) {
        guard index < groups.count else { return }
        var urls: [URL] = []
        urls.reserveCapacity(Self.thumbnailPrefetchCount)
        var seen: Set<URL> = []
        for group in groups[index...] {
            let url = group.primaryOffer.imageURL
            guard seen.insert(url).inserted else { continue }
            urls.append(url)
            if urls.count == Self.thumbnailPrefetchCount { break }
        }
        guard !urls.isEmpty else { return }
        imagePrefetcher(urls, Self.thumbnailPrefetchPixelSize)
    }

    static func makePrefetchIDs(
        groups: [HolidayHotelGroup],
        visibleCount: Int,
        hasMore: Bool
    ) -> Set<String> {
        guard hasMore, visibleCount > 0 else { return [] }
        let visibleGroups = groups.prefix(visibleCount)
        return Set(visibleGroups.suffix(Self.prefetchThreshold).map(\.primaryOffer.id))
    }

    func resetPaginationAndRebuild() {
        cancelLoadMoreTask()
        requestedVisibleRowCount = Self.pageSize
        loadMoreState.visibleRowCount = Self.pageSize
        loadMoreState.isLoadingMore = false
        schedulePlanRebuild()
        if isSearchPresented && trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength {
            scheduleSearch(debounce: false)
        }
    }

    func rebuildPlanSynchronously() {
        cancelLoadMoreTask()
        rebuildCalendarMetricsIfNeeded()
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
            visibleRowLimit: max(Self.pageSize, requestedVisibleRowCount)
        )
        feedPlan = plan
        hasCompletedInitialPlan = true
        syncLoadMoreState(from: plan)
        flushPendingFeedScrollResetIfNeeded()
    }

    func schedulePlanRebuild() {
        cancelLoadMoreTask()
        rebuildCalendarMetricsIfNeeded()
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
        let rowLimit = max(Self.pageSize, requestedVisibleRowCount)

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
                let targetRows = max(rowLimit, self.requestedVisibleRowCount)
                let expandedPlan = plan.expandingVisibleRows(to: targetRows)
                self.feedPlan = expandedPlan
                self.hasCompletedInitialPlan = true
                self.isPlanning = false
                self.syncLoadMoreState(from: expandedPlan)
                self.flushPendingFeedScrollResetIfNeeded()
                self.prefetchUpcomingThumbnails(groups: expandedPlan.groupedHotels, startingAt: 0)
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
