import Foundation
import Observation

struct HolidaySearchResultRow: Identifiable, Equatable, Sendable {
    let offer: HolidayOffer
    let presentation: HolidayRowPresentation

    var id: String { offer.id }
}

struct HolidaySearchIndexFingerprint: Equatable, Sendable {
    let offerRevision: Int
    let offerCount: Int
    let languageCode: String
    let todayIso: String
}

struct HolidaySearchPresentationContext: Sendable {
    let todayIso: String
    let referenceYear: Int
    let showsOriginTag: Bool
    let originCityByCode: [String: String]
    let region: Region
}

enum HolidayV2FetchTarget: Equatable, Hashable, Sendable {
    case browse
    case dateWindow(HolidayDateWindow)
    case lastMinute(HolidayDateWindow)

    var dateWindow: HolidayDateWindow? {
        switch self {
        case .browse: return nil
        case .dateWindow(let window), .lastMinute(let window): return window
        }
    }

    var matchReturnDate: Bool {
        if case .lastMinute = self { return false }
        return true
    }

    var signatureComponent: String {
        switch self {
        case .browse:
            return "browse"
        case .dateWindow(let window):
            return "win:\(window.fromIso)_\(window.toIso ?? "open")"
        case .lastMinute(let window):
            return "lm:\(window.fromIso)_\(window.toIso ?? "open")"
        }
    }
}

typealias HolidayImagePrefetcher = @MainActor ([URL], Int) -> Void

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
    static let searchPageSize = 30
    static let refreshCooldownSeconds: TimeInterval = 60
    static let manifestRefreshDebounceSeconds: TimeInterval = 60
    static let prefetchThreshold = 8
    static let thumbnailPrefetchCount = 10
    static let thumbnailPrefetchPixelSize = 260
    static let searchDebounceNanoseconds: UInt64 = 60_000_000
    static let maxRetainedOriginsInMemory = 2

    let httpClient: HTTPClient
    let v2Client: HTTPClient?
    let store: HolidayStore
    let v2ShardCache: HolidayV2ShardCache
    let nowProvider: () -> Date
    let analytics: HolidayAnalyticsSink
    let imagePrefetcher: HolidayImagePrefetcher

    @ObservationIgnored let loadMoreState = HolidayLoadMoreState()

    var isHolidaysTabEnabled: Bool = false
    var manifest: HolidayManifest? = nil
    var airportOptions: [HolidayAirportOption] = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
    var selectedOriginCodes: Set<String>
    var filter: HolidayFilterState
    var feedPlan: HolidayFeedPlan = .empty
    var isInitialLoading = false
    var hasCompletedInitialPlan = false
    var isPlanning = false
    var isRefreshing = false
    var errorMessage: String? = nil
    var isCustomOriginSelection = false
    var feedScrollResetToken: Int = 0

    var isSearchPresented = false
    var searchQuery: String = ""
    var searchDiscoveryHub: HolidaySearchDiscoveryHubData = .empty
    var searchResultRows: [HolidaySearchResultRow] = []
    var totalSearchResultCount: Int = 0
    var inFilterSearchCount: Int = 0
    var outsideFilterSearchCount: Int = 0
    var ignoreFiltersInSearch: Bool = false
    var isSearchDebouncing: Bool = false
    var isSearchInFlight: Bool = false
    var isBuildingSearchHub: Bool = false

    var todayIso: String
    var referenceYear: Int
    var v2Manifest: HolidayV2Manifest? = nil
    var offersByOrigin: [String: [HolidayOffer]] = [:]
    var mergedCurrentOffers: [HolidayOffer] = [] {
        didSet {
            offersRevision += 1
            rebuildCalendarMetricsIfNeeded()
        }
    }
    var calendarDayCounts: [String: Int]? = nil
    var calendarDayMinPrices: [String: Int]? = nil

    @ObservationIgnored var activeRegion: Region = .fallback
    @ObservationIgnored var manifestEtag: String? = nil
    @ObservationIgnored var v2ManifestEtag: String? = nil
    @ObservationIgnored var v2CalendarSelectionKey: String? = nil
    @ObservationIgnored var v2RawCalendarMetrics: HolidayV2CalendarMetrics? = nil
    @ObservationIgnored var loadedV2SelectionSignature: String? = nil
    @ObservationIgnored var loadedV2FetchTarget: HolidayV2FetchTarget? = nil
    @ObservationIgnored var loadedV2BrowseSelections: Set<String> = []
    @ObservationIgnored var loadedV2TermsSelections: Set<String> = []
    @ObservationIgnored var lastManifestFetchAt: Date? = nil
    @ObservationIgnored var lastOriginRefreshAt: [String: Date] = [:]
    @ObservationIgnored var originRetentionOrder: [String] = []
    @ObservationIgnored var v2OriginBrowseFallbackBySelection: [String: [HolidayOffer]] = [:]
    @ObservationIgnored var v2BrowseFallbackRetentionOrder: [String] = []
    @ObservationIgnored var preparedSearchDocuments: [PreparedHolidaySearchDocument] = []
    @ObservationIgnored var preparedSearchDocumentsFingerprint: HolidaySearchIndexFingerprint? = nil
    @ObservationIgnored var searchIndexTaskFingerprint: HolidaySearchIndexFingerprint? = nil
    @ObservationIgnored var offersRevision = 0
    @ObservationIgnored var allSearchMatchedGroups: [HolidayHotelGroup] = []
    @ObservationIgnored var searchPresentationContext: HolidaySearchPresentationContext? = nil
    @ObservationIgnored var searchDocumentsGeneration = 0
    @ObservationIgnored var etagByOrigin: [String: String] = [:]
    @ObservationIgnored var generationByOrigin: [String: String] = [:]
    @ObservationIgnored var planGeneration = 0
    @ObservationIgnored var loadMoreGeneration = 0
    @ObservationIgnored var originFetchGeneration = 0
    @ObservationIgnored var searchGeneration = 0
    @ObservationIgnored var hubGeneration = 0
    @ObservationIgnored var searchIndexGeneration = 0
    @ObservationIgnored var planTask: Task<Void, Never>? = nil
    @ObservationIgnored var loadMoreTask: Task<Void, Never>? = nil
    @ObservationIgnored var isLoadMoreInFlight = false
    @ObservationIgnored var requestedVisibleRowCount = HolidayDiscoveryPlanner.defaultVisibleRowLimit
    @ObservationIgnored var materializedRowCount = 0
    @ObservationIgnored var placedModuleCount = 0
    @ObservationIgnored var nextModuleInsertionRow = HolidayDiscoveryPlanner.firstInlineModuleAfterRow
    @ObservationIgnored var originFetchTask: Task<Void, Never>? = nil
    @ObservationIgnored var originFetchTaskToken: UUID? = nil
    @ObservationIgnored var manifestRefreshTask: Task<Void, Never>? = nil
    @ObservationIgnored var manifestRefreshTaskToken: UUID? = nil
    @ObservationIgnored var activeOriginFetchCount = 0
    @ObservationIgnored var allFallbackFetchTask: Task<Void, Never>? = nil
    @ObservationIgnored var searchTask: Task<Void, Never>? = nil
    @ObservationIgnored var hubTask: Task<Void, Never>? = nil
    @ObservationIgnored var searchIndexTask: Task<[PreparedHolidaySearchDocument], Never>? = nil
    @ObservationIgnored var didSeedOriginFromCity = false
    @ObservationIgnored var didAttemptAllFallbackFetch = false
    @ObservationIgnored var pendingSearchLogOnComplete = false
    @ObservationIgnored var lastLoggedSearchKey: String? = nil
    @ObservationIgnored var pendingFeedScrollReset = false

    init(
        httpClient: HTTPClient = .shared,
        v2Client: HTTPClient? = nil,
        store: HolidayStore = .shared,
        nowProvider: @escaping () -> Date = Date.init,
        defaultCityIdProvider: @MainActor () -> String? = HolidaysViewModel.defaultSavedCityId,
        analytics: HolidayAnalyticsSink = .live,
        imagePrefetcher: @escaping HolidayImagePrefetcher = { urls, maxPixelSize in
            RemoteImageStore.shared.prefetch(urls, maxPixelSize: maxPixelSize)
        }
    ) {
        self.httpClient = httpClient
        self.v2Client = Self.resolveV2Client(explicit: v2Client, v1Client: httpClient)
        self.store = store
        self.v2ShardCache = HolidayV2ShardCache(diskCache: store.diskCache)
        self.nowProvider = nowProvider
        self.analytics = analytics
        self.imagePrefetcher = imagePrefetcher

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
        initialFilter.travelers = store.loadTravelers()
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

    var effectiveFetchOriginCodes: [String] {
        HolidayCatalog.fetchOriginCodes(for: selectedOriginCodes, in: airportOptions)
    }

    var effectiveV2OriginCodes: [String] {
        HolidayCatalog.v2OriginCodes(for: selectedOriginCodes, in: airportOptions)
    }

    var effectiveV2FetchTarget: HolidayV2FetchTarget {
        Self.resolveV2FetchTarget(
            dateWindow: filter.dateWindow,
            tripTypes: filter.tripTypes,
            todayIso: todayIso
        )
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

    var retainedV2BrowseFallbackCountForTesting: Int {
        v2OriginBrowseFallbackBySelection.count
    }

    var hasLoadedAnyV2Selection: Bool {
        !loadedV2BrowseSelections.isEmpty || !loadedV2TermsSelections.isEmpty
    }

    var shardCacheForTesting: HolidayV2ShardCache {
        v2ShardCache
    }

    var loadedV2SelectionSignatureForTesting: String? {
        loadedV2SelectionSignature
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

    var travelersPillTitle: String {
        HolidayFormatters.travelersPillTitle(for: filter.travelers)
    }

    var hasActiveTravelersFilter: Bool {
        filter.hasActiveTravelersFilter
    }

    var trimmedSearchQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var isSearching: Bool {
        isSearchDebouncing || isSearchInFlight
    }

    var hasMoreSearchResults: Bool {
        searchResultRows.count < totalSearchResultCount
    }

    var currentSearchIndexFingerprint: HolidaySearchIndexFingerprint {
        HolidaySearchIndexFingerprint(
            offerRevision: offersRevision,
            offerCount: mergedCurrentOffers.count,
            languageCode: activeRegion.languageCode,
            todayIso: todayIso
        )
    }

    var isSearchHubLoading: Bool {
        isBuildingSearchHub || (mergedCurrentOffers.isEmpty && (isInitialLoading || isPlanning))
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
            syncLoadMoreState(from: feedPlan)
            requestedVisibleRowCount = max(Self.pageSize, newValue)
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

    var shouldFetchManifest: Bool {
        guard let lastManifestFetchAt else { return true }
        return nowProvider().timeIntervalSince(lastManifestFetchAt) >= Self.manifestRefreshDebounceSeconds
    }

    func updateRegion(_ region: Region) {
        let regionChanged = activeRegion != region
        activeRegion = region
        let manifestEnabled = manifest?.enabled == true
        let nextEnabled = manifestEnabled && region.id == Region.europePoland.id
        applyEnabledState(nextEnabled)
        guard regionChanged, !mergedCurrentOffers.isEmpty else { return }
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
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
            cancelManifestRefreshTask()
            applyEnabledState(false)
            return
        }
        if !force,
           let existingTask = manifestRefreshTask,
           let existingToken = manifestRefreshTaskToken
        {
            await awaitManifestRefresh(task: existingTask, token: existingToken)
            return
        }
        guard force || shouldFetchManifest else { return }
        cancelManifestRefreshTask()
        lastManifestFetchAt = nowProvider()
        let (task, token) = startManifestRefreshTask(ignoreLocalCache: force)
        await awaitManifestRefresh(task: task, token: token)
    }

    private func startManifestRefreshTask(ignoreLocalCache: Bool) -> (Task<Void, Never>, UUID) {
        let token = UUID()
        manifestRefreshTaskToken = token
        let task = Task { [weak self] in
            guard let self else { return }
            defer { self.clearManifestRefreshTask(matching: token) }
            await self.performManifestRefresh(ignoreLocalCache: ignoreLocalCache, token: token)
        }
        manifestRefreshTask = task
        return (task, token)
    }

    private func clearManifestRefreshTask(matching token: UUID) {
        guard manifestRefreshTaskToken == token else { return }
        manifestRefreshTask = nil
        manifestRefreshTaskToken = nil
    }

    private func performManifestRefresh(ignoreLocalCache: Bool, token: UUID) async {
        if await refreshV2ManifestIfConfigured(ignoreLocalCache: ignoreLocalCache) { return }
        guard !Task.isCancelled, manifestRefreshTaskToken == token else { return }
        await refreshLegacyV1Manifest(ignoreLocalCache: ignoreLocalCache)
    }

    private func awaitManifestRefresh(task: Task<Void, Never>, token: UUID) async {
        var pending: (task: Task<Void, Never>, token: UUID)? = (task, token)
        while let current = pending {
            await current.task.value
            pending = nextPendingManifestRefresh(after: current.token)
        }
    }

    private func nextPendingManifestRefresh(after token: UUID) -> (task: Task<Void, Never>, token: UUID)? {
        guard let task = manifestRefreshTask,
              let currentToken = manifestRefreshTaskToken,
              currentToken != token
        else {
            return nil
        }
        return (task, currentToken)
    }

    func cancelManifestRefreshTask() {
        manifestRefreshTaskToken = nil
        manifestRefreshTask?.cancel()
        manifestRefreshTask = nil
    }

    func loadCurrentOriginIfNeeded() async {
        if v2Client != nil {
            await hydrateV2ManifestFromDiskIfNeeded()
        }
        if isV2Active {
            await loadCurrentV2OriginIfNeeded()
            return
        }
        await loadCurrentLegacyV1OriginIfNeeded()
    }

    func selectOrigin(_ code: String) {
        let normalized = code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard APIClient.isValidHolidayOriginCode(normalized) else { return }
        if HolidayCatalog.isAggregateOriginCode(normalized) {
            selectOrigins([])
            return
        }
        selectOrigins([normalized])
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
        cancelOriginFetchTask()
        let succeeded = await performPullRefreshReload()
        if succeeded {
            lastOriginRefreshAt[refreshKey] = nowProvider()
        }
    }

    func retryLoad() {
        guard isHolidaysTabEnabled else { return }
        errorMessage = nil
        cancelOriginFetchTask()
        if isV2Active {
            retryV2Load()
            return
        }
        let codes = effectiveFetchOriginCodes
        startOriginFetchTask { viewModel in
            _ = await viewModel.fetchOriginSnapshots(codes: codes, allSelectedCodes: codes, force: true)
        }
    }

    private func retryV2Load() {
        v2CalendarSelectionKey = nil
        v2RawCalendarMetrics = nil
        loadedV2SelectionSignature = nil
        startOriginFetchTask { viewModel in
            _ = await viewModel.loadV2ActiveSelection(preservePagination: false)
        }
    }

    func loadNextPage() {
        scheduleNextPageLoad()
    }

    func requestFeedScrollReset() {
        pendingFeedScrollReset = true
    }

    func flushPendingFeedScrollResetIfNeeded() {
        guard pendingFeedScrollReset else { return }
        pendingFeedScrollReset = false
        feedScrollResetToken += 1
    }

    func updateDateRange(_ range: DayRange) {
        let previousTarget = effectiveV2FetchTarget
        let previousWindow = filter.dateWindow
        let nextWindow = HolidayFormatters.dateWindow(from: range, todayIso: todayIso)
        filter.dateWindow = nextWindow
        store.saveDateWindow(nextWindow)
        if nextWindow != previousWindow {
            requestFeedScrollReset()
            analytics.filterChanged("holidays", "date_range", HolidayAnalyticsFormatter.dateWindowValue(nextWindow))
        }
        handleV2FetchTargetMutation(previous: previousTarget)
    }

    func clearDateRange() {
        let previousTarget = effectiveV2FetchTarget
        let hadWindow = filter.dateWindow != nil
        filter.dateWindow = nil
        store.saveDateWindow(nil)
        if hadWindow {
            analytics.filterChanged("holidays", "date_range", "clear")
        }
        handleV2FetchTargetMutation(previous: previousTarget)
    }

    func updateCountries(_ countries: Set<String>) {
        let changed = filter.countries != countries
        filter.countries = countries
        if changed {
            requestFeedScrollReset()
            analytics.filterChanged("holidays", "destination", HolidayAnalyticsFormatter.countriesValue(for: countries))
        }
        resetPaginationAndRebuild()
    }

    func updateTravelers(_ travelers: HolidayTravelers) {
        guard filter.travelers != travelers else { return }
        filter.travelers = travelers
        store.saveTravelers(travelers)
        analytics.filterChanged(
            "holidays",
            "travelers",
            HolidayAnalyticsFormatter.travelersValue(for: travelers)
        )
    }

    func selectSingleCountry(_ country: String) {
        let target: Set<String> = [country]
        if filter.countries != target {
            requestFeedScrollReset()
        }
        filter.countries = target
        analytics.filterChanged("holidays", "country_tile", country)
        resetPaginationAndRebuild()
    }

    func applyFilterSheet(_ updated: HolidayFilterState) {
        let previousTarget = effectiveV2FetchTarget
        let changed = updated != filter
        filter = updated
        store.saveDateWindow(updated.dateWindow)
        if changed {
            requestFeedScrollReset()
            analytics.filterChanged("holidays", "filter_sheet", HolidayAnalyticsFormatter.filterSheetValue(for: updated))
        }
        handleV2FetchTargetMutation(previous: previousTarget)
    }

    func toggleTripType(_ type: HolidayTripTypeFilter) {
        let previousTarget = effectiveV2FetchTarget
        let isNowActive = !filter.tripTypes.contains(type)
        if isNowActive {
            filter.tripTypes.insert(type)
        } else {
            filter.tripTypes.remove(type)
        }
        let value = HolidayAnalyticsFormatter.toggleValue(name: type.rawValue, isNowActive: isNowActive)
        analytics.filterChanged("holidays", "trip_type", value)
        handleV2FetchTargetMutation(previous: previousTarget)
    }

    func updateSort(_ option: HolidaySortOption) {
        guard filter.sort != option else { return }
        filter.sort = option
        requestFeedScrollReset()
        analytics.filterChanged("holidays", "sort", option.rawValue)
        resetPaginationAndRebuild()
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
        let previousTarget = effectiveV2FetchTarget
        var next = HolidayFilterState()
        next.sort = filter.sort
        let changed = filter != next
        filter = next
        store.saveDateWindow(nil)
        store.saveTravelers(.default)
        if changed {
            requestFeedScrollReset()
        }
        analytics.filterChanged("holidays", "clear_all", "all")
        handleV2FetchTargetMutation(previous: previousTarget)
    }

    func setLoadedOffersForTesting(_ offers: [HolidayOffer], originCode: String) {
        let upper = originCode.uppercased()
        selectedOriginCodes = upper == HolidayCatalog.allOriginCode ? [] : [upper]
        loadedV2FetchTarget = nil
        storeOriginOffers(offers, for: upper)
        mergedCurrentOffers = offers
        isInitialLoading = false
        clearSearchIndexState()
        if isSearchPresented {
            scheduleHubAndIndexRebuild()
        }
        rebuildPlanSynchronously()
    }

    func waitForOriginFetchForTesting() async {
        await originFetchTask?.value
    }

    func waitForPlanForTesting() async {
        await planTask?.value
    }

    func waitForLoadMoreForTesting() async {
        await loadMoreTask?.value
    }

    func waitForAllFallbackForTesting() async {
        await allFallbackFetchTask?.value
    }

    func waitForSearchForTesting() async {
        await hubTask?.value
        _ = await searchIndexTask?.value
        await searchTask?.value
    }

    static func sliceVerticalEntries(_ entries: [HolidayFeedEntry], maxOfferRows: Int) -> [HolidayFeedEntry] {
        var result: [HolidayFeedEntry] = []
        var offersSeen = 0
        var index = 0
        while index < entries.count && offersSeen < maxOfferRows {
            let entry = entries[index]
            offersSeen += isOfferEntry(entry) ? 1 : 0
            result.append(entry)
            index += 1
        }
        return result
    }

    static func isOfferEntry(_ entry: HolidayFeedEntry) -> Bool {
        if case .offer = entry { return true }
        return false
    }

    static func resolveInitialOriginCode(from cityId: String?) -> String {
        guard let cityId, !cityId.isEmpty else { return HolidayCatalog.allOriginCode }
        return HolidayCatalog.resolvedOriginCode(forCityId: cityId)
    }

    static func resolveV2Client(
        explicit: HTTPClient?,
        v1Client: HTTPClient
    ) -> HTTPClient? {
        if let explicit { return explicit }
        return v1Client.baseURL == HTTPClient.shared.baseURL ? APIClient.holidaysV2HTTP : nil
    }

    nonisolated static func isCancellationErrorStatic(_ error: Error) -> Bool {
        if Task.isCancelled || error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }

    func performPullRefreshReload() async -> Bool {
        if isV2Active {
            v2CalendarSelectionKey = nil
            v2RawCalendarMetrics = nil
            loadedV2SelectionSignature = nil
            return await loadV2ActiveSelection(preservePagination: true)
        }
        let codes = effectiveFetchOriginCodes
        return await fetchOriginSnapshots(codes: codes, allSelectedCodes: codes, force: true)
    }

    func refreshTodayCache() {
        let latest = HolidayFormatters.todayIso(now: nowProvider())
        guard latest != todayIso else { return }
        let previousTarget = effectiveV2FetchTarget
        todayIso = latest
        referenceYear = HolidayFormatters.referenceYear(from: latest)
        let prunedWindow = Self.prunedDateWindow(filter.dateWindow, todayIso: latest)
        if prunedWindow != filter.dateWindow {
            filter.dateWindow = prunedWindow
            store.saveDateWindow(prunedWindow)
            requestFeedScrollReset()
        }
        guard !mergedCurrentOffers.isEmpty || hasCompletedInitialPlan else { return }
        if isV2Active && effectiveV2FetchTarget != previousTarget {
            handleV2FetchTargetMutation(previous: previousTarget)
            return
        }
        rebuildCalendarMetricsIfNeeded()
        schedulePlanRebuild()
        refreshSearchIndexIfPresented()
    }

    static func prunedDateWindow(_ window: HolidayDateWindow?, todayIso: String) -> HolidayDateWindow? {
        guard let window else { return nil }
        guard let toIso = window.toIso else {
            return window.fromIso >= todayIso ? window : nil
        }
        guard toIso >= todayIso, toIso >= window.fromIso else { return nil }
        let clampedFrom = max(window.fromIso, todayIso)
        if window.fromIso < toIso && clampedFrom >= toIso {
            return nil
        }
        return HolidayDateWindow(fromIso: clampedFrom, toIso: toIso)
    }

    func applyOriginSelection(_ target: Set<String>, persist: Bool) {
        selectedOriginCodes = target
        didSeedOriginFromCity = true
        didAttemptAllFallbackFetch = false
        requestFeedScrollReset()
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = nil
        if persist {
            isCustomOriginSelection = !target.isEmpty
            store.saveOriginCodes(target)
        }
        resetLoadMorePagination(clearEntries: true)
        errorMessage = nil
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        searchTask?.cancel()
        searchTask = nil
        isSearchDebouncing = false
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        v2CalendarSelectionKey = nil
        v2RawCalendarMetrics = nil
        loadedV2SelectionSignature = nil
        loadedV2FetchTarget = nil
        calendarDayCounts = nil
        calendarDayMinPrices = nil
        mergedCurrentOffers = []
        feedPlan = .empty
        hasCompletedInitialPlan = false
        clearSearchIndexState()
        resetSearchResultState()
        evictExcessRetainedOrigins()

        let codes = isV2Active ? effectiveV2OriginCodes : effectiveFetchOriginCodes
        let hasCached = !isV2Active && hasAnyLoadedOffers(for: codes)
        isPlanning = hasCached
        isInitialLoading = isHolidaysTabEnabled && !hasCached
        originFetchGeneration += 1
        startOriginFetchTask { viewModel in
            await viewModel.loadCurrentOriginIfNeeded()
        }
    }

    func startOriginFetchTask(_ operation: @escaping @MainActor (HolidaysViewModel) async -> Void) {
        originFetchTask?.cancel()
        let token = UUID()
        originFetchTaskToken = token
        originFetchTask = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.originFetchTaskToken == token {
                    self.originFetchTask = nil
                    self.originFetchTaskToken = nil
                }
            }
            await operation(self)
        }
    }

    func cancelOriginFetchTask() {
        originFetchTaskToken = nil
        originFetchTask?.cancel()
        originFetchTask = nil
    }

    func originSelectionKey(for codes: [String]) -> String {
        codes.joined(separator: ",")
    }

    func canPullRefresh(selectionKey: String) -> Bool {
        guard let last = lastOriginRefreshAt[selectionKey] else { return true }
        return nowProvider().timeIntervalSince(last) >= Self.refreshCooldownSeconds
    }

    func applyEnabledState(_ enabled: Bool) {
        isHolidaysTabEnabled = enabled
        if enabled {
            syncInitialLoadingForPendingLoad()
            return
        }
        originFetchGeneration += 1
        cancelOriginFetchTask()
        allFallbackFetchTask?.cancel()
        allFallbackFetchTask = nil
        didAttemptAllFallbackFetch = false
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        cancelLoadMoreTask()
        loadMoreState.isLoadingMore = false
        searchTask?.cancel()
        searchTask = nil
        isSearchDebouncing = false
        isSearchInFlight = false
        pendingSearchLogOnComplete = false
        cancelSearchBuildTasks()
        hasCompletedInitialPlan = false
        isInitialLoading = false
        isPlanning = false
        isRefreshing = false
    }

    func syncInitialLoadingForPendingLoad() {
        guard !hasCompletedInitialPlan, mergedCurrentOffers.isEmpty else { return }
        let candidateCodes = Set(effectiveFetchOriginCodes + effectiveV2OriginCodes)
        let hasDiskCache = candidateCodes.contains { store.hasCachedSnapshot(for: $0) }
        isInitialLoading = !hasDiskCache
    }

    func filterOffersForSelectedOrigins(_ offers: [HolidayOffer]) -> [HolidayOffer] {
        let allowed = selectedOriginCodes
        guard !allowed.isEmpty else { return offers }
        return offers.filter { allowed.contains($0.originCode.uppercased()) }
    }
}
