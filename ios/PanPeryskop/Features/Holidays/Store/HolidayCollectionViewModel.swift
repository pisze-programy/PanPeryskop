import Foundation
import Observation

private struct HolidayCollectionPlanOutput: Sendable {
    let baseOffers: [HolidayOffer]
    let rows: [HolidayCollectionRow]
    let availableQuickChips: [HolidayQuickChip]
    let dealsOfferCount: Int
}

@Observable
@MainActor
final class HolidayCollectionViewModel {
    let inspiration: HolidayInspiration

    @ObservationIgnored let loadMoreState = HolidayLoadMoreState()

    var filter = HolidayFilterState()
    private(set) var collectionBaseOffers: [HolidayOffer] = []
    private(set) var rows: [HolidayCollectionRow] = []
    private(set) var availableQuickChips: [HolidayQuickChip] = []
    private(set) var dealsOfferCount: Int = 0
    private(set) var isPlanning = false
    private(set) var hasCompletedInitialPlan = false

    private var sourceOffers: [HolidayOffer] = []
    private var todayIso: String
    private var referenceYear: Int
    private var showsOriginTag: Bool
    private var originCityByCode: [String: String]
    private var region: Region
    private var planGeneration = 0
    private var planTask: Task<Void, Never>?

    init(
        inspiration: HolidayInspiration,
        todayIso: String = HolidayFormatters.todayIso(),
        region: Region = .fallback
    ) {
        self.inspiration = inspiration
        self.todayIso = todayIso
        self.referenceYear = HolidayFormatters.referenceYear(from: todayIso)
        self.showsOriginTag = false
        self.originCityByCode = [:]
        self.region = region
    }

    var showsDealsChip: Bool {
        dealsOfferCount >= HolidayFiltering.minimumDealsForChip
    }

    var shouldShowSkeleton: Bool {
        if !hasCompletedInitialPlan { return true }
        return isPlanning && rows.isEmpty
    }

    func syncSource(
        offers: [HolidayOffer],
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        region: Region,
        isOriginLoading: Bool
    ) {
        self.todayIso = todayIso
        self.referenceYear = referenceYear
        self.showsOriginTag = showsOriginTag
        self.originCityByCode = originCityByCode
        self.region = region

        if isOriginLoading && offers.isEmpty {
            enterOriginLoadingState()
            return
        }

        self.sourceOffers = offers
        resetPaginationAndRebuild()
    }

    func toggleQuickChip(_ chip: HolidayQuickChip) {
        chip.toggle(in: &filter)
        resetPaginationAndRebuild()
    }

    func updateSort(_ option: HolidaySortOption) {
        guard filter.sort != option else { return }
        filter.sort = option
        resetPaginationAndRebuild()
    }

    func applyFilterSheet(_ updated: HolidayFilterState) {
        filter = updated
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

    func clearUserFilters() {
        var next = HolidayFilterState()
        next.sort = filter.sort
        filter = next
        resetPaginationAndRebuild()
    }

    func loadNextPage() {
        guard loadMoreState.hasMore else { return }
        let total = rows.count
        let nextCount = min(total, loadMoreState.visibleRowCount + HolidaysViewModel.pageSize)
        loadMoreState.visibleRowCount = nextCount
        loadMoreState.hasMore = nextCount < total
    }

    func prefetchRowIDs(visibleCount: Int) -> Set<String> {
        guard loadMoreState.hasMore else { return [] }
        let visibleSlice = rows.prefix(visibleCount)
        return Set(visibleSlice.suffix(HolidaysViewModel.prefetchThreshold).map(\.id))
    }

    func setSourceOffersForTesting(
        _ offers: [HolidayOffer],
        todayIso: String = "2026-12-09",
        showsOriginTag: Bool = false,
        originCityByCode: [String: String] = [:],
        region: Region = .europePoland
    ) {
        self.sourceOffers = offers
        self.todayIso = todayIso
        self.referenceYear = HolidayFormatters.referenceYear(from: todayIso)
        self.showsOriginTag = showsOriginTag
        self.originCityByCode = originCityByCode
        self.region = region
        rebuildSynchronously()
    }

    func rebuildSynchronously() {
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        isPlanning = false
        let output = Self.buildOutput(
            sourceOffers: sourceOffers,
            inspiration: inspiration,
            filter: filter,
            todayIso: todayIso,
            referenceYear: referenceYear,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            region: region
        )
        applyOutput(output)
    }

    func waitForPlanForTesting() async {
        await planTask?.value
    }

    private func enterOriginLoadingState() {
        planGeneration += 1
        planTask?.cancel()
        planTask = nil
        sourceOffers = []
        collectionBaseOffers = []
        rows = []
        availableQuickChips = []
        dealsOfferCount = 0
        hasCompletedInitialPlan = false
        isPlanning = true
        loadMoreState.visibleRowCount = HolidaysViewModel.pageSize
        loadMoreState.hasMore = false
    }

    private func resetPaginationAndRebuild() {
        loadMoreState.visibleRowCount = HolidaysViewModel.pageSize
        schedulePlanRebuild()
    }

    private func schedulePlanRebuild() {
        planGeneration += 1
        let generation = planGeneration
        let offers = sourceOffers
        let currentInspiration = inspiration
        let currentFilter = filter
        let currentTodayIso = todayIso
        let currentRefYear = referenceYear
        let showOrigin = showsOriginTag
        let cityMap = originCityByCode
        let activeRegion = region

        isPlanning = true
        planTask?.cancel()
        planTask = Task.detached(priority: .userInitiated) {
            let output = Self.buildOutput(
                sourceOffers: offers,
                inspiration: currentInspiration,
                filter: currentFilter,
                todayIso: currentTodayIso,
                referenceYear: currentRefYear,
                showsOriginTag: showOrigin,
                originCityByCode: cityMap,
                region: activeRegion
            )
            guard !Task.isCancelled else { return }
            await MainActor.run { [weak self] in
                guard let self, self.planGeneration == generation else { return }
                self.isPlanning = false
                self.applyOutput(output)
            }
        }
    }

    private func applyOutput(_ output: HolidayCollectionPlanOutput) {
        collectionBaseOffers = output.baseOffers
        rows = output.rows
        availableQuickChips = output.availableQuickChips
        dealsOfferCount = output.dealsOfferCount
        hasCompletedInitialPlan = true
        loadMoreState.hasMore = loadMoreState.visibleRowCount < rows.count
    }

    private nonisolated static func buildOutput(
        sourceOffers: [HolidayOffer],
        inspiration: HolidayInspiration,
        filter: HolidayFilterState,
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        region: Region
    ) -> HolidayCollectionPlanOutput {
        let baseState = inspiration.baseFilterState
        let baseOffers = sourceOffers.filter { offer in
            HolidayFiltering.matchesWithoutSearch(offer, state: baseState, todayIso: todayIso)
        }
        let filtered = HolidayFiltering.filterAndSort(baseOffers, state: filter, todayIso: todayIso)
        let grouped = HolidayHotelGroup.group(filtered)
        let rows = grouped.map { group in
            HolidayCollectionRow(
                group: group,
                presentation: HolidayRowPresentation.make(
                    for: group,
                    todayIso: todayIso,
                    referenceYear: referenceYear,
                    showsOriginTag: showsOriginTag,
                    originCityByCode: originCityByCode,
                    region: region
                )
            )
        }
        let dealsCount = HolidayFiltering.dealsCount(in: baseOffers)
        let availableChips = HolidayQuickChip.visibleInactiveChips(
            candidates: HolidayQuickChip.collectionOrder,
            offers: baseOffers,
            filter: filter,
            todayIso: todayIso,
            showsDealsChip: dealsCount >= HolidayFiltering.minimumDealsForChip,
            locked: inspiration.lockedQuickChips
        )
        return HolidayCollectionPlanOutput(
            baseOffers: baseOffers,
            rows: rows,
            availableQuickChips: availableChips,
            dealsOfferCount: dealsCount
        )
    }
}
