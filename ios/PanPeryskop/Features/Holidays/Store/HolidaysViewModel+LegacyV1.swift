import Foundation

private struct OriginFetchOutcome: Sendable {
    let code: String
    let snapshot: HolidayOriginSnapshot?
    let etag: String?
    let existingEtag: String?
    let succeeded: Bool
    let isCancelled: Bool
    let failureKind: HolidayLoadFailureKind?
}

extension HolidaysViewModel {
    func loadCurrentLegacyV1OriginIfNeeded() async {
        await hydrateManifestFromDiskIfNeeded()
        guard isHolidaysTabEnabled else { return }
        refreshTodayCache()
        let codes = effectiveFetchOriginCodes
        for code in codes {
            await hydrateOriginFromDiskIfNeeded(code)
        }
        await hydrateAllOriginFallbackFromDiskIfNeeded()
        guard codes == effectiveFetchOriginCodes else { return }
        if hasAnyLoadedOffers(for: codes) {
            await rebuildMergedOffersAndPlan(for: codes, preservePagination: false)
            isInitialLoading = false
        }
        let missingOrStale = codes.filter { needsOriginNetworkFetch(for: $0) }
        guard !missingOrStale.isEmpty else { return }
        _ = await fetchOriginSnapshots(codes: missingOrStale, allSelectedCodes: codes, force: false)
    }

    func refreshLegacyV1Manifest(ignoreLocalCache: Bool = false) async {
        let offlineV2Manifest = v2Manifest
        let offlineV2Etag = v2ManifestEtag
        if v2Manifest != nil {
            manifest = nil
            manifestEtag = nil
        }
        await hydrateManifestFromDiskIfNeeded()
        do {
            let response = try await APIClient.fetchHolidaysManifest(
                ifNoneMatch: manifestEtag,
                ignoreLocalCache: ignoreLocalCache,
                using: httpClient
            )
            await clearV2OnlyState()
            await handleManifestResponse(response.manifest, etag: response.etag)
        } catch {
            applyOfflineManifestFallback(previousV2: offlineV2Manifest, previousV2Etag: offlineV2Etag)
        }
    }

    func hydrateManifestFromDiskIfNeeded() async {
        guard manifest == nil,
              let cached = await store.loadCachedManifest(now: nowProvider())
        else {
            return
        }
        guard manifest == nil else { return }
        manifest = cached.manifest
        manifestEtag = cached.etag
        airportOptions = HolidayCatalog.airportOptions(from: cached.manifest.origins)
        let enabled = cached.manifest.enabled && activeRegion.id == Region.europePoland.id
        applyEnabledState(enabled)
    }

    func hydrateOriginFromDiskIfNeeded(_ code: String) async {
        guard offersByOrigin[code] == nil,
              let cached = await store.loadSnapshot(for: code, now: nowProvider())
        else {
            return
        }
        guard offersByOrigin[code] == nil else { return }
        storeOriginOffers(cached.snapshot.offers, for: code)
        etagByOrigin[code] = cached.etag
        generationByOrigin[code] = cached.snapshot.gen
    }

    func hydrateAllOriginFallbackFromDiskIfNeeded() async {
        let allCode = HolidayCatalog.allOriginCode
        guard !selectedOriginCodes.isEmpty,
              offersByOrigin[allCode] == nil,
              let cached = await store.loadSnapshot(for: allCode, now: nowProvider())
        else {
            return
        }
        guard offersByOrigin[allCode] == nil else { return }
        storeOriginOffers(cached.snapshot.offers, for: allCode)
    }

    func hasAnyLoadedOffers(for codes: [String]) -> Bool {
        codes.contains { offersByOrigin[$0] != nil }
    }

    func needsOriginNetworkFetch(for code: String) -> Bool {
        guard offersByOrigin[code] != nil else { return true }
        guard let expectedGen = manifestOriginMeta(for: code)?.gen else { return false }
        return generationByOrigin[code] != expectedGen
    }

    func manifestOriginMeta(for code: String) -> HolidayOriginMeta? {
        manifest?.origins.first { $0.code.uppercased() == code.uppercased() }
    }

    @discardableResult
    func fetchOriginSnapshots(
        codes: [String],
        allSelectedCodes: [String],
        force: Bool
    ) async -> Bool {
        guard isHolidaysTabEnabled, allSelectedCodes == effectiveFetchOriginCodes else { return false }
        originFetchGeneration += 1
        let generation = originFetchGeneration
        activeOriginFetchCount += 1
        defer { activeOriginFetchCount = max(0, activeOriginFetchCount - 1) }

        let hasExisting = !mergedCurrentOffers.isEmpty
        if !hasExisting {
            isInitialLoading = true
        }

        let requests = codes.map { code in
            (
                code: code,
                gen: manifestOriginMeta(for: code)?.gen,
                etag: etagByOrigin[code]
            )
        }
        let client = httpClient
        let outcomes = await withTaskGroup(of: OriginFetchOutcome.self) { group in
            for req in requests {
                group.addTask {
                    await Self.performSingleOriginFetch(
                        code: req.code,
                        gen: req.gen,
                        etag: req.etag,
                        using: client
                    )
                }
            }
            var collected: [OriginFetchOutcome] = []
            for await item in group {
                collected.append(item)
            }
            return collected
        }

        return await handleOriginFetchOutcomes(
            outcomes,
            allSelectedCodes: allSelectedCodes,
            generation: generation,
            preservePagination: force,
            hasExisting: hasExisting
        )
    }

    func rebuildMergedOffersAndPlan(for codes: [String], preservePagination: Bool) async {
        let perOriginLists = codes.compactMap { offersByOrigin[$0] }
        let merged = await mergeOriginOfferLists(perOriginLists)
        guard codes == effectiveFetchOriginCodes else { return }
        mergedCurrentOffers = filterOffersForSelectedOrigins(merged)
        if !preservePagination {
            resetLoadMorePagination()
        }
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
    }

    func storeOriginOffers(_ offers: [HolidayOffer], for code: String) {
        let key = code.uppercased()
        offersByOrigin[key] = offers
        touchOriginRetentionOrder(key)
        evictExcessRetainedOrigins()
    }

    func storeV2OriginBrowseFallback(_ offers: [HolidayOffer], for selectionKey: String) {
        v2OriginBrowseFallbackBySelection[selectionKey] = offers
        touchV2BrowseFallbackOrder(selectionKey)
        evictExcessRetainedOrigins()
    }

    func touchV2BrowseFallbackOrder(_ selectionKey: String) {
        if let existingIndex = v2BrowseFallbackRetentionOrder.firstIndex(of: selectionKey) {
            v2BrowseFallbackRetentionOrder.remove(at: existingIndex)
        }
        v2BrowseFallbackRetentionOrder.append(selectionKey)
    }

    func evictExcessRetainedOrigins() {
        let activeCodes = Set(isV2Active ? effectiveV2OriginCodes : effectiveFetchOriginCodes)
        let limit = max(Self.maxRetainedOriginsInMemory, activeCodes.count)
        if offersByOrigin.count > limit {
            originRetentionOrder = originRetentionOrder.filter { code in
                keepOrEvictRetainedOrigin(code, activeCodes: activeCodes, limit: limit)
            }
        }
        evictExcessV2BrowseFallbacks()
    }

    private func evictExcessV2BrowseFallbacks() {
        let limit = Self.maxRetainedOriginsInMemory
        guard v2OriginBrowseFallbackBySelection.count > limit else { return }
        let activeSelectionKey = originSelectionKey(for: effectiveV2OriginCodes)
        v2BrowseFallbackRetentionOrder = v2BrowseFallbackRetentionOrder.filter { key in
            keepOrEvictV2BrowseFallback(key, activeSelectionKey: activeSelectionKey, limit: limit)
        }
    }

    private func keepOrEvictV2BrowseFallback(
        _ key: String,
        activeSelectionKey: String,
        limit: Int
    ) -> Bool {
        guard v2OriginBrowseFallbackBySelection.count > limit, key != activeSelectionKey else {
            return true
        }
        v2OriginBrowseFallbackBySelection.removeValue(forKey: key)
        return false
    }

    private func mergeOriginOfferLists(_ perOriginLists: [[HolidayOffer]]) async -> [HolidayOffer] {
        guard perOriginLists.count > 1 else { return perOriginLists.first ?? [] }
        let combined = perOriginLists.flatMap { $0 }
        return await Task.detached(priority: .userInitiated) {
            HolidayFiltering.deduplicateMultiOriginOffers(combined)
        }.value
    }

    private func applyOfflineManifestFallback(
        previousV2: HolidayV2Manifest?,
        previousV2Etag: String?
    ) {
        if let manifest {
            applyEnabledState(manifest.enabled && activeRegion.id == Region.europePoland.id)
            return
        }
        if let previousV2 {
            v2Manifest = previousV2
            v2ManifestEtag = previousV2Etag
            manifest = previousV2.asLegacyManifest()
            airportOptions = HolidayCatalog.airportOptions(from: previousV2.origins)
            applyEnabledState(previousV2.enabled && activeRegion.id == Region.europePoland.id)
            return
        }
        applyEnabledState(store.loadLastKnownManifestEnabled() && activeRegion.id == Region.europePoland.id)
    }

    private func handleManifestResponse(_ fetched: HolidayManifest?, etag: String?) async {
        if let etag {
            manifestEtag = etag
        }
        guard let fetched else { return }
        manifest = fetched
        airportOptions = HolidayCatalog.airportOptions(from: fetched.origins)
        await store.saveManifest(fetched, etag: manifestEtag, now: nowProvider())
        let enabled = fetched.enabled && activeRegion.id == Region.europePoland.id
        applyEnabledState(enabled)
        refreshActiveOriginsIfStale(enabled: enabled)
    }

    private func refreshActiveOriginsIfStale(enabled: Bool) {
        let codes = effectiveFetchOriginCodes
        let staleCodes = codes.filter { offersByOrigin[$0] != nil && needsOriginNetworkFetch(for: $0) }
        guard enabled, !isRefreshing, !staleCodes.isEmpty else { return }
        startOriginFetchTask { viewModel in
            _ = await viewModel.fetchOriginSnapshots(codes: staleCodes, allSelectedCodes: codes, force: false)
        }
    }

    private nonisolated static func performSingleOriginFetch(
        code: String,
        gen: String?,
        etag: String?,
        using client: HTTPClient
    ) async -> OriginFetchOutcome {
        do {
            let result = try await APIClient.fetchHolidaysOriginSnapshot(
                originCode: code,
                gen: gen,
                ifNoneMatch: etag,
                using: client
            )
            return OriginFetchOutcome(
                code: code,
                snapshot: result.snapshot,
                etag: result.etag,
                existingEtag: etag,
                succeeded: true,
                isCancelled: false,
                failureKind: nil
            )
        } catch {
            let cancelled = isCancellationErrorStatic(error)
            return OriginFetchOutcome(
                code: code,
                snapshot: nil,
                etag: nil,
                existingEtag: etag,
                succeeded: false,
                isCancelled: cancelled,
                failureKind: cancelled ? nil : HolidayLoadFailureKind.classify(error)
            )
        }
    }

    private func handleOriginFetchOutcomes(
        _ outcomes: [OriginFetchOutcome],
        allSelectedCodes: [String],
        generation: Int,
        preservePagination: Bool,
        hasExisting: Bool
    ) async -> Bool {
        guard !Task.isCancelled, isHolidaysTabEnabled else { return false }
        var anySnapshotUpdated = false
        var anySucceeded = false
        for outcome in outcomes where outcome.succeeded {
            anySucceeded = true
            await recordSuccessfulOutcome(outcome, anySnapshotUpdated: &anySnapshotUpdated)
        }
        guard allSelectedCodes == effectiveFetchOriginCodes, generation == originFetchGeneration else {
            return false
        }
        if !anySucceeded {
            handleAllOutcomesFailed(outcomes, hasExisting: hasExisting)
            return false
        }
        errorMessage = nil
        if anySnapshotUpdated || mergedCurrentOffers.isEmpty {
            await rebuildMergedOffersAndPlan(for: allSelectedCodes, preservePagination: preservePagination)
        }
        isInitialLoading = false
        return true
    }

    private func recordSuccessfulOutcome(
        _ outcome: OriginFetchOutcome,
        anySnapshotUpdated: inout Bool
    ) async {
        if let etag = outcome.etag {
            etagByOrigin[outcome.code] = etag
        }
        guard let snapshot = outcome.snapshot else { return }
        storeOriginOffers(snapshot.offers, for: outcome.code)
        generationByOrigin[outcome.code] = snapshot.gen
        await store.saveSnapshot(
            snapshot,
            originCode: outcome.code,
            etag: outcome.etag ?? outcome.existingEtag,
            now: nowProvider()
        )
        anySnapshotUpdated = true
    }

    private func handleAllOutcomesFailed(_ outcomes: [OriginFetchOutcome], hasExisting: Bool) {
        let allCancelled = !outcomes.isEmpty && outcomes.allSatisfy(\.isCancelled)
        guard !allCancelled else { return }
        isInitialLoading = false
        hasCompletedInitialPlan = true
        guard !hasExisting else { return }
        let dominant = HolidayLoadFailureKind.dominantFailure(in: outcomes.compactMap(\.failureKind))
        errorMessage = resolveErrorMessage(for: dominant)
    }

    private func touchOriginRetentionOrder(_ code: String) {
        if let existingIndex = originRetentionOrder.firstIndex(of: code) {
            originRetentionOrder.remove(at: existingIndex)
        }
        originRetentionOrder.append(code)
    }

    private func keepOrEvictRetainedOrigin(
        _ code: String,
        activeCodes: Set<String>,
        limit: Int
    ) -> Bool {
        guard offersByOrigin.count > limit, !activeCodes.contains(code) else {
            return true
        }
        offersByOrigin.removeValue(forKey: code)
        return false
    }
}
