import Foundation
import Observation

struct HolidaySearchResultRow: Identifiable, Equatable, Sendable {
    let offer: HolidayOffer
    let presentation: HolidayRowPresentation

    var id: String { offer.id }
}

private struct OriginFetchOutcome: Sendable {
    let code: String
    let snapshot: HolidayOriginSnapshot?
    let etag: String?
    let existingEtag: String?
    let succeeded: Bool
    let isCancelled: Bool
}

@MainActor
struct HolidayAnalyticsSink {
    let holidayOfferOpened: @MainActor (String, String, String?, String?, String?) -> Void
    let outbound: @MainActor (URL, String?, String?, ContentKind?, [String: String]) -> Void
    let shareTapped: @MainActor (ContentKind, String, String?, String?) -> Void
    let searchUsed: @MainActor (String, Int, Int) -> Void
    let filterChanged: @MainActor (String, String, String) -> Void

    static let live = HolidayAnalyticsSink(
        holidayOfferOpened: { id, name, country, origin, source in
            ProductAnalytics.holidayOfferOpened(
                id: id,
                name: name,
                country: country,
                origin: origin,
                source: source
            )
        },
        outbound: { url, name, id, kind, extra in
            ProductAnalytics.outbound(
                url: url,
                name: name,
                id: id,
                kind: kind,
                extra: extra
            )
        },
        shareTapped: { kind, id, name, surface in
            ProductAnalytics.shareTapped(
                kind: kind,
                id: id,
                name: name,
                surface: surface
            )
        },
        searchUsed: { surface, queryLength, resultsCount in
            ProductAnalytics.search(
                surface: surface,
                queryLength: queryLength,
                resultsCount: resultsCount
            )
        },
        filterChanged: { surface, filter, value in
            ProductAnalytics.filterChanged(
                surface: surface,
                filter: filter,
                value: value
            )
        }
    )
}

@Observable
@MainActor
final class HolidaysViewModel {
    static let pageSize = HolidayDiscoveryPlanner.defaultVisibleRowLimit
    static let refreshCooldownSeconds: TimeInterval = 60
    static let manifestRefreshDebounceSeconds: TimeInterval = 60
    static let prefetchThreshold = 3
    static let searchDebounceNanoseconds: UInt64 = 60_000_000
    static let maxRetainedOriginsInMemory = 2

    private let httpClient: HTTPClient
    private let v2Client: HTTPClient?
    private let store: HolidayStore
    private let v2ShardCache: HolidayV2ShardCache
    private let nowProvider: () -> Date
    private let analytics: HolidayAnalyticsSink

    @ObservationIgnored let loadMoreState = HolidayLoadMoreState()

    var isHolidaysTabEnabled: Bool = false
    var manifest: HolidayManifest? = nil
    var airportOptions: [HolidayAirportOption] = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
    var selectedOriginCodes: Set<String>
    var filter: HolidayFilterState
    var feedPlan: HolidayFeedPlan = .empty
    var isInitialLoading = false
    private(set) var hasCompletedInitialPlan = false
    var isPlanning = false
    var isRefreshing = false
    var errorMessage: String? = nil
    private var isCustomOriginSelection = false

    var isSearchPresented = false
    var searchQuery: String = ""
    var searchDiscoveryHub: HolidaySearchDiscoveryHubData = .empty
    var searchResultRows: [HolidaySearchResultRow] = []
    var inFilterSearchCount: Int = 0
    var outsideFilterSearchCount: Int = 0
    var ignoreFiltersInSearch: Bool = false
    var isSearchDebouncing: Bool = false

    private(set) var todayIso: String
    private(set) var referenceYear: Int

    private var activeRegion: Region = .fallback
    private var manifestEtag: String? = nil
    private var v2Manifest: HolidayV2Manifest? = nil
    private var v2ManifestEtag: String? = nil
    private var v2CalendarSelectionKey: String? = nil
    private var loadedV2SelectionSignature: String? = nil
    private var hasLoadedV2OffersOnce = false
    private var lastManifestFetchAt: Date? = nil
    private var lastOriginRefreshAt: [String: Date] = [:]
    private var offersByOrigin: [String: [HolidayOffer]] = [:]
    private var originRetentionOrder: [String] = []
    private var mergedCurrentOffers: [HolidayOffer] = [] {
        didSet {
            rebuildCalendarMetricsIfNeeded()
        }
    }
    private(set) var calendarDayCounts: [String: Int]? = nil
    private(set) var calendarDayMinPrices: [String: Int]? = nil
    private var preparedSearchDocuments: [PreparedHolidaySearchDocument] = []
    private var searchDocumentsGeneration = 0
    private var etagByOrigin: [String: String] = [:]
    private var generationByOrigin: [String: String] = [:]
    private var planGeneration = 0
    private var originFetchGeneration = 0
    private var searchGeneration = 0
    private var hubGeneration = 0
    private var planTask: Task<Void, Never>? = nil
    private var originFetchTask: Task<Void, Never>? = nil
    private var allFallbackFetchTask: Task<Void, Never>? = nil
    private var searchTask: Task<Void, Never>? = nil
    private var hubTask: Task<Void, Never>? = nil
    private var didSeedOriginFromCity = false
    private var didAttemptAllFallbackFetch = false
    private var isSearchInFlight = false
    private var pendingSearchLogOnComplete = false
    private var lastLoggedSearchKey: String? = nil

    init(
        httpClient: HTTPClient = .shared,
        v2Client: HTTPClient? = nil,
        store: HolidayStore = .shared,
        nowProvider: @escaping () -> Date = Date.init,
        defaultCityIdProvider: @MainActor () -> String? = HolidaysViewModel.defaultSavedCityId,
        analytics: HolidayAnalyticsSink = .live
    ) {
        self.httpClient = httpClient
        self.v2Client = Self.resolveV2Client(explicit: v2Client, v1Client: httpClient)
        self.store = store
        self.v2ShardCache = HolidayV2ShardCache(diskCache: store.diskCache)
        self.nowProvider = nowProvider
        self.analytics = analytics

        let initialToday = HolidayFormatters.todayIso(now: nowProvider())
        self.todayIso = initialToday
        self.referenceYear = HolidayFormatters.referenceYear(from: initialToday)

        if let savedOrigins = store.loadSavedOriginCodes() {
            self.selectedOriginCodes = savedOrigins
            self.didSeedOriginFromCity = true
            self.isCustomOriginSelection = !savedOrigins.isEmpty
        } else {
            let initialCode = Self.resolveInitialOriginCode(from: defaultCityIdProvider())
            self.selectedOriginCodes = initialCode == HolidayCatalog.allOriginCode ? [] : [initialCode]
            self.didSeedOriginFromCity = initialCode != HolidayCatalog.allOriginCode
            self.isCustomOriginSelection = false
        }

        var initialFilter = HolidayFilterState()
        initialFilter.dateWindow = store.loadDateWindow(todayIso: initialToday)
        self.filter = initialFilter

        self.isHolidaysTabEnabled = store.loadLastKnownManifestEnabled()

        let initialCodes = HolidayCatalog.fetchOriginCodes(for: self.selectedOriginCodes, in: self.airportOptions)
        let initialV2Codes = HolidayCatalog.v2OriginCodes(for: self.selectedOriginCodes, in: self.airportOptions)
        let hasDiskCache = Set(initialCodes + initialV2Codes).contains { store.hasCachedSnapshot(for: $0) }
        self.isInitialLoading = !hasDiskCache
    }

    static func defaultSavedCityId() -> String? {
        UserDefaults.standard.string(forKey: AppConstants.lastCityIdPrefsKey) ?? CatalogueStore.shared.defaultCity.id
    }

    var selectedOriginCode: String {
        guard selectedOriginCodes.count == 1, let only = selectedOriginCodes.first else {
            return HolidayCatalog.allOriginCode
        }
        return only
    }

    var activeAirportPreset: HolidayAirportPreset? {
        HolidayCatalog.activeAirportPreset(for: selectedOriginCodes)
    }

    var effectiveFetchOriginCodes: [String] {
        HolidayCatalog.fetchOriginCodes(for: selectedOriginCodes, in: airportOptions)
    }

    var effectiveV2OriginCodes: [String] {
        HolidayCatalog.v2OriginCodes(for: selectedOriginCodes, in: airportOptions)
    }

    var isV2Active: Bool {
        v2Manifest != nil && v2Client != nil
    }

    var preparedSearchDocumentCountForTesting: Int {
        preparedSearchDocuments.count
    }

    var retainedOriginCountForTesting: Int {
        offersByOrigin.count
    }

    var shardCacheForTesting: HolidayV2ShardCache {
        v2ShardCache
    }

    var showsOriginTag: Bool {
        selectedOriginCodes.isEmpty || selectedOriginCodes.count > 1
    }

    var isAirportFilterActive: Bool {
        selectedOriginCodes.count > 1 || (!selectedOriginCodes.isEmpty && isCustomOriginSelection)
    }

    var shouldShowSkeleton: Bool {
        if isInitialLoading {
            return true
        }
        if !hasCompletedInitialPlan && errorMessage == nil {
            return true
        }
        return isPlanning && feedPlan.filteredOffers.isEmpty
    }

    var currentOriginOffers: [HolidayOffer] {
        mergedCurrentOffers
    }

    var selectedOriginCityLabel: String {
        HolidayCatalog.displayOriginsLabel(for: selectedOriginCodes, in: airportOptions)
    }

    var trimmedSearchQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var showsDealsChip: Bool {
        feedPlan.dealsOfferCount >= HolidayFiltering.minimumDealsForChip
    }

    var visibleRowCount: Int {
        get { loadMoreState.visibleRowCount }
        set {
            if newValue > feedPlan.materializedRowCount {
                feedPlan = feedPlan.expandingVisibleRows(to: newValue)
            }
            loadMoreState.visibleRowCount = newValue
            loadMoreState.hasMore = newValue < feedPlan.groupedHotels.count
        }
    }

    var currentDayRangeForCalendar: DayRange {
        HolidayFormatters.dayRange(from: filter.dateWindow, todayIso: todayIso)
    }

    var originCityByCode: [String: String] {
        var map: [String: String] = [:]
        for option in HolidayCatalog.defaultAirports {
            map[option.code] = option.city
        }
        for option in airportOptions where !option.isAllAirports {
            map[option.code] = option.city
        }
        return map
    }

    func updateRegion(_ region: Region) {
        let regionChanged = activeRegion != region
        activeRegion = region
        let manifestEnabled = manifest?.enabled == true
        let nextEnabled = manifestEnabled && region.id == Region.europePoland.id
        applyEnabledState(nextEnabled)
        guard regionChanged, !mergedCurrentOffers.isEmpty else { return }
        schedulePlanRebuild()
        if isSearchPresented {
            scheduleHubAndIndexRebuild()
        } else {
            clearSearchIndexState()
        }
    }

    func syncCity(_ city: City) {
        let mapped = HolidayCatalog.resolvedOriginCode(forCityId: city.id)
        let target: Set<String> = mapped == HolidayCatalog.allOriginCode ? [] : [mapped]
        store.clearSavedOriginCodes()
        didSeedOriginFromCity = true
        isCustomOriginSelection = false
        guard target != selectedOriginCodes else { return }
        applyOriginSelection(target, persist: false)
    }

    func seedInitialOriginIfNeeded(cityId: String) {
        guard !didSeedOriginFromCity else { return }
        didSeedOriginFromCity = true
        let mapped = HolidayCatalog.resolvedOriginCode(forCityId: cityId)
        let target: Set<String> = mapped == HolidayCatalog.allOriginCode ? [] : [mapped]
        guard target != selectedOriginCodes else { return }
        if !mergedCurrentOffers.isEmpty || originFetchTask != nil {
            applyOriginSelection(target, persist: false)
            return
        }
        selectedOriginCodes = target
        syncInitialLoadingForPendingLoad()
    }

    func refreshManifestIfNeeded(
        region: Region,
        preferredCityId: String? = nil,
        force: Bool = false
    ) async {
        refreshTodayCache()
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
        if await refreshV2ManifestIfConfigured() { return }
        await refreshLegacyV1Manifest()
    }

    func loadCurrentOriginIfNeeded() async {
        if v2Client != nil {
            await hydrateV2ManifestFromDiskIfNeeded()
        }
        if isV2Active {
            await loadCurrentV2OriginIfNeeded()
            return
        }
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

    func selectOrigin(_ code: String) {
        let normalized = code.uppercased()
        guard APIClient.isValidHolidayOriginCode(normalized) else { return }
        let target: Set<String> = normalized == HolidayCatalog.allOriginCode ? [] : [normalized]
        selectOrigins(target)
    }

    func selectAirportPreset(_ preset: HolidayAirportPreset) {
        selectOrigins(HolidayCatalog.originCodes(for: preset))
    }

    func selectOrigins(_ codes: Set<String>) {
        let normalized = HolidayCatalog.normalizedOriginSelection(codes)
        guard normalized != selectedOriginCodes else { return }
        let value = HolidayAnalyticsFormatter.originValue(for: normalized, in: airportOptions)
        analytics.filterChanged("holidays", "origin", value)
        applyOriginSelection(normalized, persist: true)
    }

    func refreshByPull() async {
        guard isHolidaysTabEnabled else { return }
        refreshTodayCache()
        let selectedSnapshot = selectedOriginCodes
        let refreshKey = originSelectionKey(for: selectedSnapshot.sorted())
        guard canPullRefresh(selectionKey: refreshKey) else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        await refreshManifestIfNeeded(region: activeRegion, force: true)
        guard isHolidaysTabEnabled, selectedSnapshot == selectedOriginCodes else { return }
        originFetchTask?.cancel()
        let succeeded = await performPullRefreshReload()
        if succeeded {
            lastOriginRefreshAt[refreshKey] = nowProvider()
        }
    }

    private func performPullRefreshReload() async -> Bool {
        if isV2Active {
            v2CalendarSelectionKey = nil
            loadedV2SelectionSignature = nil
            return await loadV2ActiveSelection(preservePagination: true)
        }
        let codes = effectiveFetchOriginCodes
        return await fetchOriginSnapshots(codes: codes, allSelectedCodes: codes, force: true)
    }

    func retryLoad() {
        guard isHolidaysTabEnabled else { return }
        errorMessage = nil
        originFetchTask?.cancel()
        if isV2Active {
            v2CalendarSelectionKey = nil
            loadedV2SelectionSignature = nil
            originFetchTask = Task { [weak self] in
                guard let self else { return }
                _ = await self.loadV2ActiveSelection(preservePagination: false)
            }
            return
        }
        let codes = effectiveFetchOriginCodes
        originFetchTask = Task { [weak self] in
            guard let self else { return }
            _ = await self.fetchOriginSnapshots(codes: codes, allSelectedCodes: codes, force: true)
        }
    }

    func loadNextPage() {
        guard loadMoreState.hasMore else { return }
        let totalRows = feedPlan.groupedHotels.count
        let nextCount = min(totalRows, loadMoreState.visibleRowCount + Self.pageSize)
        guard nextCount > loadMoreState.visibleRowCount else { return }
        feedPlan = feedPlan.expandingVisibleRows(to: nextCount)
        loadMoreState.visibleRowCount = nextCount
        loadMoreState.hasMore = nextCount < totalRows
        let value = HolidayAnalyticsFormatter.paginationValue(visibleCount: nextCount, pageSize: Self.pageSize)
        analytics.filterChanged("holidays", "pagination", value)
    }

    func updateDateRange(_ range: DayRange) {
        let previousWindow = filter.dateWindow
        let nextWindow = HolidayFormatters.dateWindow(from: range, todayIso: todayIso)
        let changed = nextWindow != previousWindow
        filter.dateWindow = nextWindow
        store.saveDateWindow(nextWindow)
        if changed {
            analytics.filterChanged("holidays", "date_range", HolidayAnalyticsFormatter.dateWindowValue(nextWindow))
        }
        handleDateWindowMutation(previous: previousWindow)
    }

    func clearDateRange() {
        let previousWindow = filter.dateWindow
        let hadWindow = previousWindow != nil
        filter.dateWindow = nil
        store.saveDateWindow(nil)
        if hadWindow {
            analytics.filterChanged("holidays", "date_range", "clear")
        }
        handleDateWindowMutation(previous: previousWindow)
    }

    func updateCountries(_ countries: Set<String>) {
        let changed = filter.countries != countries
        filter.countries = countries
        if changed {
            analytics.filterChanged("holidays", "destination", HolidayAnalyticsFormatter.countriesValue(for: countries))
        }
        resetPaginationAndRebuild()
    }

    func selectSingleCountry(_ country: String) {
        filter.countries = [country]
        analytics.filterChanged("holidays", "country_tile", country)
        resetPaginationAndRebuild()
    }

    func applyFilterSheet(_ updated: HolidayFilterState) {
        let previousWindow = filter.dateWindow
        let changed = updated != filter
        filter = updated
        store.saveDateWindow(updated.dateWindow)
        if changed {
            analytics.filterChanged("holidays", "filter_sheet", HolidayAnalyticsFormatter.filterSheetValue(for: updated))
        }
        handleDateWindowMutation(previous: previousWindow)
    }

    func toggleTripType(_ type: HolidayTripTypeFilter) {
        let isNowActive = !filter.tripTypes.contains(type)
        if isNowActive {
            filter.tripTypes.insert(type)
        } else {
            filter.tripTypes.remove(type)
        }
        let value = HolidayAnalyticsFormatter.toggleValue(name: type.rawValue, isNowActive: isNowActive)
        analytics.filterChanged("holidays", "trip_type", value)
        resetPaginationAndRebuild()
    }

    func toggleQuickChip(_ chip: HolidayQuickChip) {
        let isNowActive = !chip.isActive(in: filter)
        chip.toggle(in: &filter)
        let value = HolidayAnalyticsFormatter.toggleValue(name: chip.rawValue, isNowActive: isNowActive)
        analytics.filterChanged("holidays", "quick_chip", value)
        resetPaginationAndRebuild()
    }

    func toggleQuickAllInclusive() {
        toggleQuickChip(.allInclusive)
    }

    func updateSort(_ option: HolidaySortOption) {
        guard filter.sort != option else { return }
        filter.sort = option
        analytics.filterChanged("holidays", "sort", option.rawValue)
        resetPaginationAndRebuild()
    }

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

    func recordOfferOpened(_ offer: HolidayOffer, launchURL: URL) {
        recordSearchResultInteractionIfNeeded()
        analytics.holidayOfferOpened(
            offer.id,
            offer.hotelName,
            offer.country,
            offer.originCode,
            offer.sourceHost
        )
        analytics.outbound(
            launchURL,
            offer.hotelName,
            offer.id,
            .holiday,
            HolidayAnalyticsFormatter.outboundExtra(for: offer)
        )
    }

    func recordOfferShared(_ offer: HolidayOffer, surface: String) {
        analytics.shareTapped(.holiday, offer.id, offer.hotelName, surface)
    }

    func removeBoard(_ board: HolidayBoardFilter) {
        let removed = filter.boards.remove(board) != nil
        if removed {
            analytics.filterChanged("holidays", "board", "clear_\(board.rawValue)")
        }
        resetPaginationAndRebuild()
    }

    func removeNightsBucket(_ bucket: HolidayNightsBucket) {
        let removed = filter.nightsBuckets.remove(bucket) != nil
        if removed {
            analytics.filterChanged("holidays", "nights", "clear_\(bucket.rawValue)")
        }
        resetPaginationAndRebuild()
    }

    func clearMinStars() {
        let hadStars = filter.minStars != nil
        filter.minStars = nil
        if hadStars {
            analytics.filterChanged("holidays", "stars", "clear")
        }
        resetPaginationAndRebuild()
    }

    func clearMinRating() {
        let hadRating = filter.minRating != nil
        filter.minRating = nil
        if hadRating {
            analytics.filterChanged("holidays", "rating", "clear")
        }
        resetPaginationAndRebuild()
    }

    func clearMaxPrice() {
        let hadMaxPrice = filter.maxPricePLN != nil
        filter.maxPricePLN = nil
        if hadMaxPrice {
            analytics.filterChanged("holidays", "max_price", "clear")
        }
        resetPaginationAndRebuild()
    }

    func clearCountries() {
        let hadCountries = !filter.countries.isEmpty
        filter.countries.removeAll()
        if hadCountries {
            analytics.filterChanged("holidays", "destination", "clear")
        }
        resetPaginationAndRebuild()
    }

    func clearAllFilters() {
        let previousWindow = filter.dateWindow
        var next = HolidayFilterState()
        next.sort = filter.sort
        filter = next
        store.saveDateWindow(nil)
        analytics.filterChanged("holidays", "clear_all", "all")
        handleDateWindowMutation(previous: previousWindow)
    }

    func setLoadedOffersForTesting(_ offers: [HolidayOffer], originCode: String) {
        let upper = originCode.uppercased()
        selectedOriginCodes = upper == HolidayCatalog.allOriginCode ? [] : [upper]
        storeOriginOffers(offers, for: upper)
        mergedCurrentOffers = offers
        isInitialLoading = false
        clearSearchIndexState()
        if isSearchPresented {
            scheduleHubAndIndexRebuild()
        }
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

    private static func resolveInitialOriginCode(from cityId: String?) -> String {
        guard let cityId, !cityId.isEmpty else { return HolidayCatalog.allOriginCode }
        return HolidayCatalog.resolvedOriginCode(forCityId: cityId)
    }

    private static func resolveV2Client(
        explicit: HTTPClient?,
        v1Client: HTTPClient
    ) -> HTTPClient? {
        if let explicit { return explicit }
        return v1Client.baseURL == HTTPClient.shared.baseURL ? APIClient.holidaysV2HTTP : nil
    }

    private func clearSearchIndexState() {
        hubGeneration += 1
        hubTask?.cancel()
        hubTask = nil
        preparedSearchDocuments = []
        searchDiscoveryHub = .empty
    }

    private func storeOriginOffers(_ offers: [HolidayOffer], for code: String) {
        let key = code.uppercased()
        offersByOrigin[key] = offers
        touchOriginRetentionOrder(key)
        evictExcessRetainedOrigins()
    }

    private func touchOriginRetentionOrder(_ code: String) {
        if let existingIndex = originRetentionOrder.firstIndex(of: code) {
            originRetentionOrder.remove(at: existingIndex)
        }
        originRetentionOrder.append(code)
    }

    private func evictExcessRetainedOrigins() {
        let activeCodes = Set(isV2Active ? effectiveV2OriginCodes : effectiveFetchOriginCodes)
        let limit = max(Self.maxRetainedOriginsInMemory, activeCodes.count)
        guard offersByOrigin.count > limit else { return }
        originRetentionOrder = originRetentionOrder.filter { code in
            keepOrEvictRetainedOrigin(code, activeCodes: activeCodes, limit: limit)
        }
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

    private func rebuildCalendarMetricsIfNeeded() {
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

    private func refreshTodayCache() {
        let latest = HolidayFormatters.todayIso(now: nowProvider())
        guard latest != todayIso else { return }
        todayIso = latest
        referenceYear = HolidayFormatters.referenceYear(from: latest)
    }

    private func applyOriginSelection(_ target: Set<String>, persist: Bool) {
        selectedOriginCodes = target
        didSeedOriginFromCity = true
        didAttemptAllFallbackFetch = false
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = nil
        if persist {
            isCustomOriginSelection = !target.isEmpty
            store.saveOriginCodes(target)
        }
        resetLoadMorePagination()
        errorMessage = nil
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        searchTask?.cancel()
        searchTask = nil
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        v2CalendarSelectionKey = nil
        loadedV2SelectionSignature = nil
        calendarDayCounts = nil
        calendarDayMinPrices = nil
        mergedCurrentOffers = []
        feedPlan = .empty
        hasCompletedInitialPlan = false
        clearSearchIndexState()
        searchResultRows = []
        inFilterSearchCount = 0
        outsideFilterSearchCount = 0
        evictExcessRetainedOrigins()

        let codes = isV2Active ? effectiveV2OriginCodes : effectiveFetchOriginCodes
        let hasCached = !isV2Active && hasAnyLoadedOffers(for: codes)
        isPlanning = hasCached
        isInitialLoading = isHolidaysTabEnabled && !hasCached
        originFetchGeneration += 1
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            await self?.loadCurrentOriginIfNeeded()
        }
    }

    private func hasAnyLoadedOffers(for codes: [String]) -> Bool {
        codes.contains { offersByOrigin[$0] != nil }
    }

    private func originSelectionKey(for codes: [String]) -> String {
        codes.joined(separator: ",")
    }

    private var shouldFetchManifest: Bool {
        guard let lastManifestFetchAt else { return true }
        return nowProvider().timeIntervalSince(lastManifestFetchAt) >= Self.manifestRefreshDebounceSeconds
    }

    private func canPullRefresh(selectionKey: String) -> Bool {
        guard let last = lastOriginRefreshAt[selectionKey] else { return true }
        return nowProvider().timeIntervalSince(last) >= Self.refreshCooldownSeconds
    }

    private func refreshV2ManifestIfConfigured() async -> Bool {
        guard let v2Client else { return false }
        return await refreshV2Manifest(using: v2Client)
    }

    private func loadCurrentV2OriginIfNeeded() async {
        guard isHolidaysTabEnabled else { return }
        refreshTodayCache()
        guard !isCurrentV2SelectionAlreadyLoaded() else { return }
        _ = await loadV2ActiveSelection(preservePagination: false)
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
            refreshActiveV2IfLoaded(enabled: enabled)
        }
    }

    private func hydrateV2ManifestFromDiskIfNeeded() async {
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

    private func refreshActiveV2IfLoaded(enabled: Bool) {
        guard enabled, !isRefreshing, !mergedCurrentOffers.isEmpty else { return }
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            _ = await self?.loadV2ActiveSelection(preservePagination: false)
        }
    }

    private func refreshLegacyV1Manifest() async {
        await hydrateManifestFromDiskIfNeeded()
        do {
            let response = try await APIClient.fetchHolidaysManifest(
                ifNoneMatch: manifestEtag,
                using: httpClient
            )
            await clearV2StateForLegacyFallback()
            await handleManifestResponse(response.manifest, etag: response.etag)
        } catch {
            applyOfflineManifestFallback()
        }
    }

    private func clearV2StateForLegacyFallback() async {
        v2Manifest = nil
        v2ManifestEtag = nil
        v2CalendarSelectionKey = nil
        loadedV2SelectionSignature = nil
        await v2ShardCache.clearMemory()
        await v2ShardCache.clearCachedManifest()
    }

    private func applyOfflineManifestFallback() {
        if let cachedV2 = v2Manifest {
            applyEnabledState(cachedV2.enabled && activeRegion.id == Region.europePoland.id)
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

    private func hydrateManifestFromDiskIfNeeded() async {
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

    private func refreshActiveOriginsIfStale(enabled: Bool) {
        let codes = effectiveFetchOriginCodes
        let staleCodes = codes.filter { offersByOrigin[$0] != nil && needsOriginNetworkFetch(for: $0) }
        guard enabled, !isRefreshing, !staleCodes.isEmpty else { return }
        originFetchTask?.cancel()
        originFetchTask = Task { [weak self] in
            _ = await self?.fetchOriginSnapshots(codes: staleCodes, allSelectedCodes: codes, force: false)
        }
    }

    private func applyEnabledState(_ enabled: Bool) {
        isHolidaysTabEnabled = enabled
        if enabled {
            syncInitialLoadingForPendingLoad()
            return
        }
        originFetchGeneration += 1
        originFetchTask?.cancel()
        originFetchTask = nil
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = nil
        didAttemptAllFallbackFetch = false
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        searchTask?.cancel()
        searchTask = nil
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        hubTask?.cancel()
        hubTask = nil
        hasCompletedInitialPlan = false
        isInitialLoading = false
        isPlanning = false
        isRefreshing = false
    }

    private func syncInitialLoadingForPendingLoad() {
        guard !hasCompletedInitialPlan, mergedCurrentOffers.isEmpty else { return }
        let candidateCodes = Set(effectiveFetchOriginCodes + effectiveV2OriginCodes)
        let hasDiskCache = candidateCodes.contains { store.hasCachedSnapshot(for: $0) }
        isInitialLoading = !hasDiskCache
    }

    private func hydrateOriginFromDiskIfNeeded(_ code: String) async {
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

    private func hydrateAllOriginFallbackFromDiskIfNeeded() async {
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

    private func handleDateWindowMutation(previous: HolidayDateWindow?) {
        guard isV2Active, filter.dateWindow != previous else {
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
            dateWindow: filter.dateWindow
        )
        return loadedV2SelectionSignature == signature
    }

    private func makeV2SelectionSignature(
        gen: String,
        origins: [String],
        dateWindow: HolidayDateWindow?
    ) -> String {
        let originsKey = originSelectionKey(for: origins)
        let windowKey = dateWindow.map { "\($0.fromIso)_\($0.toIso ?? "open")" } ?? "browse"
        return "\(gen)|\(originsKey)|\(windowKey)"
    }

    @discardableResult
    private func loadV2ActiveSelection(preservePagination: Bool) async -> Bool {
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
        let activeWindow = filter.dateWindow
        let selectionKey = originSelectionKey(for: origins)
        let signature = makeV2SelectionSignature(gen: activeManifest.gen, origins: origins, dateWindow: activeWindow)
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
            activeWindow: activeWindow,
            generation: generation
        ) else {
            return false
        }

        let (calendarMetrics, outcome) = await fetchV2CalendarAndOffers(
            origins: origins,
            selectionKey: selectionKey,
            activeWindow: activeWindow,
            manifest: activeManifest,
            catalog: catalog,
            client: client
        )

        guard isV2RequestStillCurrent(
            selectedSnapshot: selectedSnapshot,
            activeWindow: activeWindow,
            generation: generation
        ) else {
            return false
        }

        applyV2CalendarMetricsIfPresent(calendarMetrics, selectionKey: selectionKey)
        return await commitV2OffersOutcome(
            outcome,
            activeWindow: activeWindow,
            signature: signature,
            preservePagination: preservePagination,
            hasExisting: hasExisting
        )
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
        activeWindow: HolidayDateWindow?,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient
    ) async -> (HolidayV2CalendarMetrics?, HolidayV2LoadOutcome) {
        let shouldFetchCalendar = v2CalendarSelectionKey != selectionKey || calendarDayCounts == nil
        let cache = v2ShardCache
        let now = nowProvider()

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
            dateWindow: activeWindow,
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
        activeWindow: HolidayDateWindow?,
        generation: Int
    ) -> Bool {
        !Task.isCancelled
            && isHolidaysTabEnabled
            && selectedSnapshot == selectedOriginCodes
            && activeWindow == filter.dateWindow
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
        activeWindow: HolidayDateWindow?,
        signature: String,
        preservePagination: Bool,
        hasExisting: Bool
    ) async -> Bool {
        guard outcome.succeeded else {
            return await handleFailedV2Outcome(
                outcome,
                preservePagination: preservePagination,
                hasExisting: hasExisting
            )
        }

        hasLoadedV2OffersOnce = true
        loadedV2SelectionSignature = signature
        errorMessage = nil
        if activeWindow == nil {
            await store.refreshCachedOriginsIndex()
        }
        mergedCurrentOffers = filterOffersForSelectedOrigins(outcome.offers)
        if !preservePagination {
            resetLoadMorePagination()
        }
        isInitialLoading = false
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
        return true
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
        v2Manifest = nil
        v2ManifestEtag = nil
        v2CalendarSelectionKey = nil
        loadedV2SelectionSignature = nil
        await refreshLegacyV1Manifest()
        guard isHolidaysTabEnabled else {
            isInitialLoading = false
            return false
        }
        let codes = effectiveFetchOriginCodes
        return await fetchOriginSnapshots(
            codes: codes,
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

    private func refreshSearchIndexIfPresented() {
        if isSearchPresented {
            scheduleHubAndIndexRebuild()
            return
        }
        clearSearchIndexState()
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
    private func fetchOriginSnapshots(
        codes: [String],
        allSelectedCodes: [String],
        force: Bool
    ) async -> Bool {
        guard isHolidaysTabEnabled, allSelectedCodes == effectiveFetchOriginCodes else { return false }
        originFetchGeneration += 1
        let generation = originFetchGeneration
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
                isCancelled: false
            )
        } catch {
            return OriginFetchOutcome(
                code: code,
                snapshot: nil,
                etag: nil,
                existingEtag: etag,
                succeeded: false,
                isCancelled: isCancellationErrorStatic(error)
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
        errorMessage = "Nie udało się pobrać ofert wycieczek."
    }

    private func rebuildMergedOffersAndPlan(for codes: [String], preservePagination: Bool) async {
        let perOriginLists = codes.compactMap { offersByOrigin[$0] }
        let merged: [HolidayOffer]
        if perOriginLists.count <= 1 {
            merged = perOriginLists.first ?? []
        } else {
            let combined = perOriginLists.flatMap { $0 }
            merged = await Task.detached(priority: .userInitiated) {
                HolidayFiltering.deduplicateMultiOriginOffers(combined)
            }.value
        }
        guard codes == effectiveFetchOriginCodes else { return }
        mergedCurrentOffers = filterOffersForSelectedOrigins(merged)
        if !preservePagination {
            resetLoadMorePagination()
        }
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
    }

    private func filterOffersForSelectedOrigins(_ offers: [HolidayOffer]) -> [HolidayOffer] {
        let allowed = selectedOriginCodes
        guard !allowed.isEmpty else { return offers }
        return offers.filter { allowed.contains($0.originCode.uppercased()) }
    }

    private nonisolated static func isCancellationErrorStatic(_ error: Error) -> Bool {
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

    func waitForSearchForTesting() async {
        await hubTask?.value
        await searchTask?.value
    }

    private func resetLoadMorePagination() {
        loadMoreState.visibleRowCount = Self.pageSize
        loadMoreState.hasMore = false
    }

    private func syncLoadMoreState(resetPage: Bool) {
        if resetPage {
            loadMoreState.visibleRowCount = Self.pageSize
        }
        loadMoreState.hasMore = loadMoreState.visibleRowCount < feedPlan.groupedHotels.count
    }

    private func resetPaginationAndRebuild() {
        loadMoreState.visibleRowCount = Self.pageSize
        schedulePlanRebuild()
        if isSearchPresented && trimmedSearchQuery.count >= HolidayFuzzyMatcher.minimumQueryLength {
            scheduleSearch(debounce: false)
        }
    }

    private func schedulePlanRebuild() {
        planGeneration += 1
        let generation = planGeneration
        let originOffers = currentOriginOffers
        let allFallbackOffers = offersByOrigin[HolidayCatalog.allOriginCode] ?? []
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
                self.feedPlan = plan
                self.hasCompletedInitialPlan = true
                self.isPlanning = false
                self.syncLoadMoreState(resetPage: false)
                self.fetchAllFallbackIfNeeded(for: plan)
            }
        }
    }

    private func scheduleHubAndIndexRebuild() {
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

    private func scheduleSearch(debounce: Bool) {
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

    private func completePendingSearchLogIfNeeded() {
        guard pendingSearchLogOnComplete else { return }
        pendingSearchLogOnComplete = false
        recordCurrentSearchIfNeeded()
    }

    private func recordSearchResultInteractionIfNeeded() {
        guard isSearchPresented else { return }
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

    private func fetchAllFallbackIfNeeded(for plan: HolidayFeedPlan) {
        let allCode = HolidayCatalog.allOriginCode
        guard isHolidaysTabEnabled,
              !selectedOriginCodes.isEmpty,
              !currentOriginOffers.isEmpty,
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
        if let activeManifest = v2Manifest, let client = v2Client {
            await fetchV2AllFallback(manifest: activeManifest, client: client)
            return
        }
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

    private func fetchV2AllFallback(manifest: HolidayV2Manifest, client: HTTPClient) async {
        let allCode = HolidayCatalog.allOriginCode
        do {
            let catalog = try await HolidayV2Loader.loadCatalog(
                manifest: manifest,
                client: client,
                cache: v2ShardCache,
                now: nowProvider()
            )
            let outcome = await HolidayV2Loader.loadBrowseOffers(
                origins: [allCode],
                manifest: manifest,
                catalog: catalog,
                client: client,
                cache: v2ShardCache,
                now: nowProvider()
            )
            guard !Task.isCancelled, isHolidaysTabEnabled, outcome.succeeded else {
                didAttemptAllFallbackFetch = false
                return
            }
            storeOriginOffers(outcome.offers, for: allCode)
            guard !selectedOriginCodes.isEmpty else { return }
            schedulePlanRebuild()
        } catch {
            didAttemptAllFallbackFetch = false
        }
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
