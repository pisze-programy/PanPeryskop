import Foundation
import Observation

@Observable
@MainActor
final class HolidaysViewModel {
    static let pageSize = 25
    static let refreshCooldownSeconds: TimeInterval = 60
    static let manifestRefreshDebounceSeconds: TimeInterval = 60
    static let prefetchThreshold = 3

    private let httpClient: HTTPClient
    private let store: HolidayStore
    private let nowProvider: () -> Date

    var isHolidaysTabEnabled: Bool = false
    var manifest: HolidayManifest? = nil
    var airportOptions: [HolidayAirportOption] = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
    var selectedOriginCode: String
    var filter: HolidayFilterState
    var feedPlan: HolidayFeedPlan = .empty
    var visibleRowCount: Int = HolidaysViewModel.pageSize
    var isInitialLoading = false
    var isPlanning = false
    var isRefreshing = false
    var errorMessage: String? = nil
    var isSearchPresented = false

    private var activeRegion: Region = .fallback
    private var manifestEtag: String? = nil
    private var lastManifestFetchAt: Date? = nil
    private var lastOriginRefreshAt: [String: Date] = [:]
    private var offersByOrigin: [String: [HolidayOffer]] = [:]
    private var etagByOrigin: [String: String] = [:]
    private var generationByOrigin: [String: String] = [:]
    private var planGeneration = 0
    private var originFetchGeneration = 0
    private var planTask: Task<Void, Never>? = nil
    private var originFetchTask: Task<Void, Never>? = nil
    private var allFallbackFetchTask: Task<Void, Never>? = nil
    private var didSeedOriginFromCity = false
    private var didAttemptAllFallbackFetch = false

    init(
        httpClient: HTTPClient = .shared,
        store: HolidayStore = .shared,
        nowProvider: @escaping () -> Date = Date.init
    ) {
        self.httpClient = httpClient
        self.store = store
        self.nowProvider = nowProvider

        let todayIso = HolidayFormatters.todayIso(now: nowProvider())
        let savedOrigin = store.loadSavedOriginCode()
        self.selectedOriginCode = savedOrigin ?? HolidayCatalog.allOriginCode
        self.didSeedOriginFromCity = savedOrigin != nil

        var initialFilter = HolidayFilterState()
        initialFilter.dateWindow = store.loadDateWindow(todayIso: todayIso)
        self.filter = initialFilter

        if let cachedManifest = store.loadCachedManifest() {
            self.manifest = cachedManifest.manifest
            self.manifestEtag = cachedManifest.etag
            self.airportOptions = HolidayCatalog.airportOptions(from: cachedManifest.manifest.origins)
            self.isHolidaysTabEnabled = store.loadLastKnownManifestEnabled()
        }
    }

    var todayIso: String {
        HolidayFormatters.todayIso(now: nowProvider())
    }

    var referenceYear: Int {
        HolidayFormatters.referenceYear(from: todayIso)
    }

    var currentOriginOffers: [HolidayOffer] {
        offersByOrigin[selectedOriginCode] ?? []
    }

    var selectedOriginCityLabel: String {
        HolidayCatalog.displayCity(for: selectedOriginCode, in: airportOptions)
    }

    var showsDealsChip: Bool {
        feedPlan.dealsOfferCount >= HolidayFiltering.minimumDealsForChip
    }

    var hasMoreRows: Bool {
        visibleRowCount < feedPlan.filteredOffers.count
    }

    var visibleVerticalEntries: [HolidayFeedEntry] {
        Self.sliceVerticalEntries(feedPlan.verticalEntries, maxOfferRows: visibleRowCount)
    }

    var prefetchOfferIDs: Set<String> {
        guard hasMoreRows else { return [] }
        let visibleOffers = feedPlan.filteredOffers.prefix(visibleRowCount)
        return Set(visibleOffers.suffix(Self.prefetchThreshold).map(\.id))
    }

    var currentDayRangeForCalendar: DayRange {
        HolidayFormatters.dayRange(from: filter.dateWindow, todayIso: todayIso)
    }

    func updateRegion(_ region: Region) {
        activeRegion = region
        let manifestEnabled = manifest?.enabled == true
        let nextEnabled = manifestEnabled && region.id == Region.europePoland.id
        applyEnabledState(nextEnabled)
    }

    func seedInitialOriginIfNeeded(cityId: String) {
        guard !didSeedOriginFromCity else { return }
        didSeedOriginFromCity = true
        let mapped = HolidayCatalog.originCode(forCityId: cityId)
        guard mapped != selectedOriginCode else { return }
        if offersByOrigin[selectedOriginCode] != nil || originFetchTask != nil {
            selectOrigin(mapped)
            return
        }
        selectedOriginCode = mapped
    }

    func refreshManifestIfNeeded(
        region: Region,
        preferredCityId: String? = nil,
        force: Bool = false
    ) async {
        activeRegion = region
        if let preferredCityId {
            seedInitialOriginIfNeeded(cityId: preferredCityId)
        }
        guard region.id == Region.europePoland.id else {
            applyEnabledState(false)
            return
        }
        guard force || shouldFetchManifest else { return }
        lastManifestFetchAt = nowProvider()
        do {
            let response = try await APIClient.fetchHolidaysManifest(
                ifNoneMatch: manifestEtag,
                using: httpClient
            )
            handleManifestResponse(response.manifest, etag: response.etag)
        } catch {
            applyEnabledState(store.loadLastKnownManifestEnabled() && activeRegion.id == Region.europePoland.id)
        }
    }

    func loadCurrentOriginIfNeeded() async {
        guard isHolidaysTabEnabled else { return }
        let code = selectedOriginCode
        hydrateOriginFromDiskIfNeeded(code)
        hydrateAllOriginFallbackFromDiskIfNeeded()
        if offersByOrigin[code] != nil {
            schedulePlanRebuild()
            isInitialLoading = false
        }
        guard needsOriginNetworkFetch(for: code) else { return }
        _ = await fetchOriginSnapshot(code: code, force: false)
    }

    func selectOrigin(_ code: String) {
        let normalized = code.uppercased()
        guard APIClient.isValidHolidayOriginCode(normalized), normalized != selectedOriginCode else {
            return
        }
        selectedOriginCode = normalized
        didSeedOriginFromCity = true
        store.saveOriginCode(normalized)
        visibleRowCount = Self.pageSize
        errorMessage = nil
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        feedPlan = .empty
        let hasCachedOrigin = offersByOrigin[normalized] != nil
        isPlanning = hasCachedOrigin
        isInitialLoading = isHolidaysTabEnabled && !hasCachedOrigin
        originFetchGeneration += 1
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            await self?.loadCurrentOriginIfNeeded()
        }
    }

    func refreshByPull() async {
        guard isHolidaysTabEnabled else { return }
        let code = selectedOriginCode
        guard canPullRefresh(originCode: code) else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        await refreshManifestIfNeeded(region: activeRegion, force: true)
        guard isHolidaysTabEnabled, code == selectedOriginCode else { return }
        originFetchTask?.cancel()
        let succeeded = await fetchOriginSnapshot(code: code, force: true)
        if succeeded {
            lastOriginRefreshAt[code] = nowProvider()
        }
    }

    func retryLoad() {
        guard isHolidaysTabEnabled else { return }
        errorMessage = nil
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            guard let self else { return }
            _ = await self.fetchOriginSnapshot(code: self.selectedOriginCode, force: true)
        }
    }

    func loadNextPage() {
        guard hasMoreRows else { return }
        visibleRowCount = min(feedPlan.filteredOffers.count, visibleRowCount + Self.pageSize)
    }

    func updateDateRange(_ range: DayRange) {
        let nextWindow = HolidayFormatters.dateWindow(from: range, todayIso: todayIso)
        filter.dateWindow = nextWindow
        store.saveDateWindow(nextWindow)
        resetPaginationAndRebuild()
    }

    func clearDateRange() {
        filter.dateWindow = nil
        store.saveDateWindow(nil)
        resetPaginationAndRebuild()
    }

    func updateCountries(_ countries: Set<String>) {
        filter.countries = countries
        resetPaginationAndRebuild()
    }

    func selectSingleCountry(_ country: String) {
        filter.countries = [country]
        resetPaginationAndRebuild()
    }

    func applyFilterSheet(_ updated: HolidayFilterState) {
        filter = updated
        store.saveDateWindow(updated.dateWindow)
        resetPaginationAndRebuild()
    }

    func toggleTripType(_ type: HolidayTripTypeFilter) {
        if filter.tripTypes.contains(type) {
            filter.tripTypes.remove(type)
        } else {
            filter.tripTypes.insert(type)
        }
        resetPaginationAndRebuild()
    }

    func toggleQuickAllInclusive() {
        if filter.boards.contains(.allInclusive) {
            filter.boards.remove(.allInclusive)
        } else {
            filter.boards.insert(.allInclusive)
        }
        resetPaginationAndRebuild()
    }

    func toggleQuickFourStars() {
        filter.minStars = filter.minStars == .fourPlus ? nil : .fourPlus
        resetPaginationAndRebuild()
    }

    func toggleQuickWeekStay() {
        if filter.nightsBuckets.contains(.week) {
            filter.nightsBuckets.remove(.week)
        } else {
            filter.nightsBuckets.insert(.week)
        }
        resetPaginationAndRebuild()
    }

    func updateSort(_ option: HolidaySortOption) {
        guard filter.sort != option else { return }
        filter.sort = option
        resetPaginationAndRebuild()
    }

    func updateSearchQuery(_ query: String) {
        guard filter.searchQuery != query else { return }
        filter.searchQuery = query
        resetPaginationAndRebuild()
    }

    func openSearch() {
        isSearchPresented = true
    }

    func dismissSearch() {
        isSearchPresented = false
        guard !filter.searchQuery.isEmpty else { return }
        filter.searchQuery = ""
        resetPaginationAndRebuild()
    }

    func removeBoard(_ board: HolidayBoardFilter) {
        filter.boards.remove(board)
        resetPaginationAndRebuild()
    }

    func removeNightsBucket(_ bucket: HolidayNightsBucket) {
        filter.nightsBuckets.remove(bucket)
        resetPaginationAndRebuild()
    }

    func clearMinStars() {
        filter.minStars = nil
        resetPaginationAndRebuild()
    }

    func clearMinRating() {
        filter.minRating = nil
        resetPaginationAndRebuild()
    }

    func clearMaxPrice() {
        filter.maxPricePLN = nil
        resetPaginationAndRebuild()
    }

    func clearCountries() {
        filter.countries.removeAll()
        resetPaginationAndRebuild()
    }

    func setLoadedOffersForTesting(_ offers: [HolidayOffer], originCode: String) {
        offersByOrigin[originCode.uppercased()] = offers
        selectedOriginCode = originCode.uppercased()
        rebuildPlanSynchronously()
    }

    func rebuildPlanSynchronously() {
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        isPlanning = false
        let plan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: currentOriginOffers,
            allCountryFallbackOffers: offersByOrigin[HolidayCatalog.allOriginCode] ?? [],
            originCode: selectedOriginCode,
            originCityLabel: selectedOriginCityLabel,
            filter: filter,
            todayIso: todayIso
        )
        feedPlan = plan
    }

    static func sliceVerticalEntries(_ entries: [HolidayFeedEntry], maxOfferRows: Int) -> [HolidayFeedEntry] {
        var result: [HolidayFeedEntry] = []
        var offersSeen = 0
        for entry in entries {
            guard offersSeen < maxOfferRows else { break }
            offersSeen += isOfferEntry(entry) ? 1 : 0
            result.append(entry)
        }
        return result
    }

    private static func isOfferEntry(_ entry: HolidayFeedEntry) -> Bool {
        if case .offer = entry { return true }
        return false
    }

    private var shouldFetchManifest: Bool {
        guard let lastManifestFetchAt else { return true }
        return nowProvider().timeIntervalSince(lastManifestFetchAt) >= Self.manifestRefreshDebounceSeconds
    }

    private func canPullRefresh(originCode: String) -> Bool {
        guard let last = lastOriginRefreshAt[originCode] else { return true }
        return nowProvider().timeIntervalSince(last) >= Self.refreshCooldownSeconds
    }

    private func handleManifestResponse(_ fetched: HolidayManifest?, etag: String?) {
        if let etag {
            manifestEtag = etag
        }
        guard let fetched else { return }
        manifest = fetched
        airportOptions = HolidayCatalog.airportOptions(from: fetched.origins)
        store.saveManifest(fetched, etag: manifestEtag, now: nowProvider())
        let enabled = fetched.enabled && activeRegion.id == Region.europePoland.id
        applyEnabledState(enabled)
        refreshActiveOriginIfStale(enabled: enabled)
    }

    private func refreshActiveOriginIfStale(enabled: Bool) {
        guard enabled,
              !isRefreshing,
              offersByOrigin[selectedOriginCode] != nil,
              needsOriginNetworkFetch(for: selectedOriginCode)
        else {
            return
        }
        let code = selectedOriginCode
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            _ = await self?.fetchOriginSnapshot(code: code, force: false)
        }
    }

    private func applyEnabledState(_ enabled: Bool) {
        isHolidaysTabEnabled = enabled
        guard !enabled else { return }
        originFetchGeneration += 1
        originFetchTask?.cancel()
        originFetchTask = nil
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = nil
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        isInitialLoading = false
        isPlanning = false
        isRefreshing = false
    }

    private func hydrateOriginFromDiskIfNeeded(_ code: String) {
        guard offersByOrigin[code] == nil,
              let cached = store.loadSnapshot(for: code)
        else {
            return
        }
        offersByOrigin[code] = cached.snapshot.offers
        etagByOrigin[code] = cached.etag
        generationByOrigin[code] = cached.snapshot.gen
    }

    private func hydrateAllOriginFallbackFromDiskIfNeeded() {
        let allCode = HolidayCatalog.allOriginCode
        guard selectedOriginCode != allCode,
              offersByOrigin[allCode] == nil,
              let cached = store.loadSnapshot(for: allCode)
        else {
            return
        }
        offersByOrigin[allCode] = cached.snapshot.offers
    }

    private func needsOriginNetworkFetch(for code: String) -> Bool {
        guard offersByOrigin[code] != nil else { return true }
        guard let expectedGen = manifestOriginMeta(for: code)?.gen else { return false }
        return generationByOrigin[code] != expectedGen
    }

    private func manifestOriginMeta(for code: String) -> HolidayOriginMeta? {
        manifest?.origins.first { $0.code.uppercased() == code.uppercased() }
    }

    @discardableResult
    private func fetchOriginSnapshot(code: String, force: Bool) async -> Bool {
        guard isHolidaysTabEnabled, code == selectedOriginCode else { return false }
        originFetchGeneration += 1
        let generation = originFetchGeneration
        let hasExistingOffers = !(offersByOrigin[code]?.isEmpty ?? true)
        if !hasExistingOffers {
            isInitialLoading = true
        }

        let targetGen = manifestOriginMeta(for: code)?.gen
        let existingEtag = etagByOrigin[code]
        do {
            let result = try await APIClient.fetchHolidaysOriginSnapshot(
                originCode: code,
                gen: targetGen,
                ifNoneMatch: existingEtag,
                using: httpClient
            )
            return handleOriginSnapshotResult(
                result.snapshot,
                etag: result.etag,
                existingEtag: existingEtag,
                code: code,
                generation: generation,
                preservePagination: force
            )
        } catch {
            handleOriginSnapshotFailure(
                error,
                code: code,
                generation: generation,
                hasExistingOffers: hasExistingOffers
            )
            return false
        }
    }

    private func handleOriginSnapshotResult(
        _ snapshot: HolidayOriginSnapshot?,
        etag: String?,
        existingEtag: String?,
        code: String,
        generation: Int,
        preservePagination: Bool
    ) -> Bool {
        guard !Task.isCancelled, isHolidaysTabEnabled else { return false }
        if let etag {
            etagByOrigin[code] = etag
        }
        if let snapshot {
            offersByOrigin[code] = snapshot.offers
            generationByOrigin[code] = snapshot.gen
            store.saveSnapshot(snapshot, originCode: code, etag: etag ?? existingEtag, now: nowProvider())
        }
        guard isCurrentOriginFetch(code: code, generation: generation) else { return false }
        errorMessage = nil
        guard snapshot != nil else {
            isInitialLoading = false
            return true
        }
        if !preservePagination {
            visibleRowCount = Self.pageSize
        }
        schedulePlanRebuild()
        isInitialLoading = false
        return true
    }

    private func handleOriginSnapshotFailure(
        _ error: Error,
        code: String,
        generation: Int,
        hasExistingOffers: Bool
    ) {
        guard !isCancellationError(error),
              isHolidaysTabEnabled,
              isCurrentOriginFetch(code: code, generation: generation)
        else {
            return
        }
        isInitialLoading = false
        guard !hasExistingOffers else { return }
        errorMessage = "Nie udało się pobrać ofert wycieczek."
    }

    private func isCurrentOriginFetch(code: String, generation: Int) -> Bool {
        code == selectedOriginCode && generation == originFetchGeneration
    }

    private func isCancellationError(_ error: Error) -> Bool {
        if Task.isCancelled || error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }

    func waitForOriginFetchForTesting() async {
        await originFetchTask?.value
    }

    func waitForPlanForTesting() async {
        await planTask?.value
    }

    func waitForAllFallbackForTesting() async {
        await allFallbackFetchTask?.value
    }

    private func resetPaginationAndRebuild() {
        visibleRowCount = Self.pageSize
        schedulePlanRebuild()
    }

    private func schedulePlanRebuild() {
        planGeneration += 1
        let generation = planGeneration
        let originOffers = currentOriginOffers
        let allFallbackOffers = offersByOrigin[HolidayCatalog.allOriginCode] ?? []
        let originCode = selectedOriginCode
        let originCityLabel = selectedOriginCityLabel
        let currentFilter = filter
        let currentTodayIso = todayIso

        isPlanning = true
        planTask?.cancel()
        planTask = Task.detached(priority: .userInitiated) {
            let plan = HolidayDiscoveryPlanner.buildPlan(
                originOffers: originOffers,
                allCountryFallbackOffers: allFallbackOffers,
                originCode: originCode,
                originCityLabel: originCityLabel,
                filter: currentFilter,
                todayIso: currentTodayIso
            )
            await MainActor.run { [weak self] in
                guard let self, self.planGeneration == generation else { return }
                self.feedPlan = plan
                self.isPlanning = false
                self.fetchAllFallbackIfNeeded(for: plan)
            }
        }
    }

    private func fetchAllFallbackIfNeeded(for plan: HolidayFeedPlan) {
        let allCode = HolidayCatalog.allOriginCode
        guard isHolidaysTabEnabled,
              selectedOriginCode != allCode,
              offersByOrigin[selectedOriginCode] != nil,
              offersByOrigin[allCode] == nil,
              !didAttemptAllFallbackFetch,
              needsAllFallback(for: plan)
        else {
            return
        }
        didAttemptAllFallbackFetch = true
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = Task { [weak self] in
            await self?.fetchAllFallbackSnapshot()
        }
    }

    private func needsAllFallback(for plan: HolidayFeedPlan) -> Bool {
        if currentOriginOffers.count < HolidayDiscoveryPlanner.minimumShelfCards {
            return true
        }
        return plan.filteredOffers.isEmpty && plan.emptyFallbackShelves.isEmpty
    }

    private func fetchAllFallbackSnapshot() async {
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
            handleAllFallbackResult(result.snapshot, etag: result.etag, existingEtag: existingEtag)
        } catch {
            return
        }
    }

    private func handleAllFallbackResult(
        _ snapshot: HolidayOriginSnapshot?,
        etag: String?,
        existingEtag: String?
    ) {
        guard !Task.isCancelled, isHolidaysTabEnabled else { return }
        let allCode = HolidayCatalog.allOriginCode
        if let etag {
            etagByOrigin[allCode] = etag
        }
        guard let snapshot else { return }
        offersByOrigin[allCode] = snapshot.offers
        generationByOrigin[allCode] = snapshot.gen
        store.saveSnapshot(snapshot, originCode: allCode, etag: etag ?? existingEtag, now: nowProvider())
        guard selectedOriginCode != allCode else { return }
        schedulePlanRebuild()
    }
}
