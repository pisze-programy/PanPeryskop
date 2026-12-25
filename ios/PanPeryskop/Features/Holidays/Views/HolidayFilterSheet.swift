import SwiftUI

struct HolidayFilterSheet: View {
    let offers: [HolidayOffer]
    let facetSourceOffers: [HolidayOffer]?
    let initialFilter: HolidayFilterState
    let todayIso: String
    let showsDealsChip: Bool
    let onApply: (HolidayFilterState) -> Void

    private let availableTripTypes: Set<HolidayTripTypeFilter>
    private let availableBoards: Set<HolidayBoardFilter>

    @Environment(\.region) private var region
    @Environment(\.dismiss) private var dismiss
    @State private var draft: HolidayFilterState
    @State private var matchingCount: Int?
    @State private var detent: PresentationDetent = .large

    init(
        offers: [HolidayOffer],
        facetSourceOffers: [HolidayOffer]? = nil,
        initialFilter: HolidayFilterState,
        todayIso: String,
        showsDealsChip: Bool,
        onApply: @escaping (HolidayFilterState) -> Void
    ) {
        self.offers = offers
        self.facetSourceOffers = facetSourceOffers
        self.initialFilter = initialFilter
        self.todayIso = todayIso
        self.showsDealsChip = showsDealsChip
        self.onApply = onApply
        let facets = Self.resolveAvailableFacets(
            offers: offers,
            facetSourceOffers: facetSourceOffers,
            filter: initialFilter,
            todayIso: todayIso
        )
        self.availableTripTypes = facets.tripTypes
        self.availableBoards = facets.boards
        _draft = State(initialValue: initialFilter)
        _matchingCount = State(initialValue: nil)
    }

    static func countMatchingOffMainActor(
        offers: [HolidayOffer],
        state: HolidayFilterState,
        todayIso: String
    ) async -> Int? {
        let worker = Task.detached(priority: .userInitiated) {
            HolidayFiltering.countMatchingCancellable(offers, state: state, todayIso: todayIso)
        }
        return await withTaskCancellationHandler {
            await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private var visibleTripTypes: [HolidayTripTypeFilter] {
        Self.visibleTripTypes(
            available: availableTripTypes,
            selected: draft.tripTypes,
            showsDealsChip: showsDealsChip
        )
    }

    private var visibleBoards: [HolidayBoardFilter] {
        Self.visibleBoards(
            available: availableBoards,
            selected: draft.boards
        )
    }

    static func resolveAvailableFacets(
        offers: [HolidayOffer],
        facetSourceOffers: [HolidayOffer]?,
        filter: HolidayFilterState,
        todayIso: String
    ) -> (tripTypes: Set<HolidayTripTypeFilter>, boards: Set<HolidayBoardFilter>) {
        guard filter.dateWindow == nil,
              let fallback = facetSourceOffers,
              !fallback.isEmpty
        else {
            return resolveUnbackedFacets(offers: offers, filter: filter, todayIso: todayIso)
        }
        let scopedFallback = topBarScopedOffers(from: fallback, filter: filter, todayIso: todayIso)
        let baseTripTypes = collectAvailableTripTypes(from: scopedFallback, todayIso: todayIso)
        let baseBoards = collectAvailableBoards(from: scopedFallback)
        if hasSameOfferEndpoints(offers, fallback) {
            return (baseTripTypes, baseBoards)
        }
        let scopedOffers = topBarScopedOffers(from: offers, filter: filter, todayIso: todayIso)
        return (
            collectAvailableTripTypes(from: scopedOffers, todayIso: todayIso, excluding: baseTripTypes),
            collectAvailableBoards(from: scopedOffers, excluding: baseBoards)
        )
    }

    static func isUnbackedLastMinuteSlice(
        filter: HolidayFilterState,
        facetSourceOffers: [HolidayOffer]?
    ) -> Bool {
        filter.dateWindow == nil
            && filter.tripTypes == [.lastMinute]
            && (facetSourceOffers?.isEmpty ?? true)
    }

    static func isV2BrowseSlice(
        offers: [HolidayOffer] = [],
        initial: HolidayFilterState,
        facetSourceOffers: [HolidayOffer]?
    ) -> Bool {
        guard initial.dateWindow == nil, initial.tripTypes != [.lastMinute] else {
            return false
        }
        if let fallback = facetSourceOffers, !fallback.isEmpty {
            return true
        }
        return offers.contains { $0.browseCapabilities != nil }
    }

    static func isEnablingLastMinuteOnV2Browse(
        offers: [HolidayOffer] = [],
        initial: HolidayFilterState,
        draft: HolidayFilterState,
        facetSourceOffers: [HolidayOffer]?
    ) -> Bool {
        guard draft.dateWindow == nil,
              draft.tripTypes.contains(.lastMinute),
              draft != initial
        else {
            return false
        }
        return isV2BrowseSlice(
            offers: offers,
            initial: initial,
            facetSourceOffers: facetSourceOffers
        )
    }

    static func shouldDeferCount(
        offers: [HolidayOffer] = [],
        initial: HolidayFilterState,
        draft: HolidayFilterState,
        facetSourceOffers: [HolidayOffer]?
    ) -> Bool {
        if isUnbackedLastMinuteSlice(filter: initial, facetSourceOffers: facetSourceOffers)
            && draft.tripTypes != [.lastMinute]
        {
            return true
        }
        return isEnablingLastMinuteOnV2Browse(
            offers: offers,
            initial: initial,
            draft: draft,
            facetSourceOffers: facetSourceOffers
        )
    }

    private static func resolveUnbackedFacets(
        offers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String
    ) -> (tripTypes: Set<HolidayTripTypeFilter>, boards: Set<HolidayBoardFilter>) {
        let scopedOffers = topBarScopedOffers(from: offers, filter: filter, todayIso: todayIso)
        var tripTypes = collectAvailableTripTypes(from: scopedOffers, todayIso: todayIso)
        if isUnbackedLastMinuteSlice(filter: filter, facetSourceOffers: nil) {
            tripTypes.insert(.firstMinute)
        }
        return (tripTypes, collectAvailableBoards(from: scopedOffers))
    }

    static func countSourceOffers(
        offers: [HolidayOffer],
        facetSourceOffers: [HolidayOffer]?,
        draft: HolidayFilterState
    ) -> [HolidayOffer] {
        guard draft.dateWindow == nil,
              let fallback = facetSourceOffers,
              !fallback.isEmpty,
              draft.tripTypes != [.lastMinute]
        else {
            return offers
        }
        return fallback
    }

    private static func hasSameOfferEndpoints(_ lhs: [HolidayOffer], _ rhs: [HolidayOffer]) -> Bool {
        lhs.count == rhs.count && lhs.first?.id == rhs.first?.id && lhs.last?.id == rhs.last?.id
    }

    static func topBarScopedOffers(
        from offers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String = ""
    ) -> [HolidayOffer] {
        guard filter.hasActiveCountryFilter || filter.hasActiveDateFilter || !todayIso.isEmpty else {
            return offers
        }
        return offers.filter { matchesTopBarScope($0, filter: filter, todayIso: todayIso) }
    }

    private static func matchesTopBarScope(
        _ offer: HolidayOffer,
        filter: HolidayFilterState,
        todayIso: String
    ) -> Bool {
        guard HolidayFiltering.isDepartingOnOrAfterToday(offer, todayIso: todayIso) else {
            return false
        }
        if let window = filter.dateWindow, !window.matches(departureIso: offer.departureDate, nights: offer.nights) {
            return false
        }
        if !filter.countries.isEmpty && !filter.countries.contains(offer.country) {
            return false
        }
        return true
    }

    static func collectAvailableTripTypes(
        from offers: [HolidayOffer],
        todayIso: String? = nil,
        excluding alreadyFound: Set<HolidayTripTypeFilter> = []
    ) -> Set<HolidayTripTypeFilter> {
        var found = alreadyFound
        for type in HolidayTripTypeFilter.allCases
        where !found.contains(type)
            && offers.contains(where: { HolidayFiltering.matchesTripType($0, type: type, todayIso: todayIso) })
        {
            found.insert(type)
        }
        return found
    }

    static func collectAvailableBoards(
        from offers: [HolidayOffer],
        excluding alreadyFound: Set<HolidayBoardFilter> = []
    ) -> Set<HolidayBoardFilter> {
        var found = alreadyFound
        for board in HolidayBoardFilter.allCases
        where !found.contains(board) && offers.contains(where: { board.matches($0) }) {
            found.insert(board)
        }
        return found
    }

    static func visibleTripTypes(
        available: Set<HolidayTripTypeFilter>,
        selected: Set<HolidayTripTypeFilter>,
        showsDealsChip: Bool
    ) -> [HolidayTripTypeFilter] {
        HolidayTripTypeFilter.allCases.filter { type in
            if selected.contains(type) { return true }
            if type == .deals && !showsDealsChip { return false }
            return available.contains(type)
        }
    }

    static func visibleBoards(
        available: Set<HolidayBoardFilter>,
        selected: Set<HolidayBoardFilter>
    ) -> [HolidayBoardFilter] {
        HolidayBoardFilter.allCases.filter { board in
            if selected.contains(board) { return true }
            return available.contains(board)
        }
    }

    static func footerCTA(
        matchingCount: Int,
        initial: HolidayFilterState,
        draft: HolidayFilterState,
        allowsDeferredLastMinute: Bool = false
    ) -> (title: String, isEnabled: Bool) {
        if matchingCount > 0 {
            return (HolidayFormatters.offersCountCTA(matchingCount), true)
        }
        if allowsDeferredLastMinute {
            return ("Zastosuj", true)
        }
        if draft != initial && draft.sheetFilterCount < initial.sheetFilterCount {
            let title = draft.sheetFilterCount == 0 ? "Wyczyść filtry" : "Zastosuj"
            return (title, true)
        }
        return (HolidayFormatters.offersCountCTA(0), false)
    }

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                        tripTypeSection
                        boardSection
                        starsSection
                        ratingSection
                        nightsSection
                        budgetSection
                    }
                    .padding(.vertical, Theme.Spacing.l)
                }
                .background(Color(.systemGroupedBackground))
                .safeAreaInset(edge: .bottom) {
                    stickyFooter
                }
                .navigationTitle("Filtry")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anuluj") { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        clearButton
                    }
                }
                .task(id: draft) {
                    await recomputeMatchingCount()
                }
            }
        }
    }

    private func recomputeMatchingCount() async {
        guard !Self.shouldDeferCount(
            offers: offers,
            initial: initialFilter,
            draft: draft,
            facetSourceOffers: facetSourceOffers
        ) else {
            matchingCount = nil
            return
        }
        let sourceOffers = Self.countSourceOffers(
            offers: offers,
            facetSourceOffers: facetSourceOffers,
            draft: draft
        )
        let computed = await Self.countMatchingOffMainActor(
            offers: sourceOffers,
            state: draft,
            todayIso: todayIso
        )
        guard !Task.isCancelled, let computed else { return }
        matchingCount = computed
    }

    @ViewBuilder
    private var clearButton: some View {
        if draft.sheetFilterCount > 0 {
            Button("Wyczyść") {
                Haptics.selection()
                clearSheetFilters()
            }
        }
    }

    @ViewBuilder
    private var tripTypeSection: some View {
        if !visibleTripTypes.isEmpty {
            chipStripSection(
                title: "Typ wyjazdu",
                scrollTargetId: visibleTripTypes.first(where: { draft.tripTypes.contains($0) })?.id
            ) {
                ForEach(visibleTripTypes) { type in
                    HolidayFilterChip(
                        title: type.label,
                        isSelected: draft.tripTypes.contains(type)
                    ) {
                        toggleTripType(type)
                    }
                    .id(type.id)
                }
            }
        }
    }

    @ViewBuilder
    private var boardSection: some View {
        if !visibleBoards.isEmpty {
            chipStripSection(
                title: "Wyżywienie",
                scrollTargetId: visibleBoards.first(where: { draft.boards.contains($0) })?.id
            ) {
                ForEach(visibleBoards) { board in
                    HolidayFilterChip(
                        title: board.label,
                        isSelected: draft.boards.contains(board)
                    ) {
                        toggleBoard(board)
                    }
                    .id(board.id)
                }
            }
        }
    }

    private var starsSection: some View {
        chipStripSection(
            title: "Standard hotelu",
            scrollTargetId: draft.minStars.map { String($0.id) }
        ) {
            ForEach(HolidayStarsFilter.allCases) { stars in
                HolidayFilterChip(
                    title: stars.label,
                    isSelected: draft.minStars == stars
                ) {
                    draft.minStars = draft.minStars == stars ? nil : stars
                }
                .id(String(stars.id))
            }
        }
    }

    private var ratingSection: some View {
        chipStripSection(
            title: "Ocena gości",
            scrollTargetId: draft.minRating?.id
        ) {
            ForEach(HolidayRatingTier.allCases) { tier in
                HolidayFilterChip(
                    title: tier.label(for: region),
                    isSelected: draft.minRating == tier
                ) {
                    draft.minRating = draft.minRating == tier ? nil : tier
                }
                .id(tier.id)
            }
        }
    }

    private var nightsSection: some View {
        chipStripSection(
            title: "Długość pobytu",
            scrollTargetId: HolidayNightsBucket.allCases.first(where: { draft.nightsBuckets.contains($0) })?.id
        ) {
            ForEach(HolidayNightsBucket.allCases) { bucket in
                HolidayFilterChip(
                    title: bucket.label,
                    isSelected: draft.nightsBuckets.contains(bucket)
                ) {
                    toggleNights(bucket)
                }
                .id(bucket.id)
            }
        }
    }

    private var budgetSection: some View {
        chipStripSection(
            title: "Budżet za osobę",
            scrollTargetId: draft.maxPricePLN.map { "budget-\($0)" }
        ) {
            ForEach(HolidayCatalog.budgetStepsPLN, id: \.self) { amount in
                HolidayFilterChip(
                    title: "do \(region.localPrice(amount))",
                    isSelected: draft.maxPricePLN == amount
                ) {
                    draft.maxPricePLN = draft.maxPricePLN == amount ? nil : amount
                }
                .id("budget-\(amount)")
            }
        }
    }

    private func chipStripSection<Content: View>(
        title: String,
        scrollTargetId: String?,
        @ViewBuilder content: () -> Content
    ) -> some View {
        let stripContent = content()
        return VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            Text(title)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.primary)
                .padding(.horizontal, Theme.Spacing.l)
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Theme.Spacing.s) {
                        stripContent
                    }
                    .padding(.horizontal, Theme.Spacing.l)
                }
                .onAppear {
                    guard let scrollTargetId else { return }
                    proxy.scrollTo(scrollTargetId, anchor: .center)
                }
            }
        }
    }

    private var stickyFooter: some View {
        let cta = resolvedFooterCTA
        return VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: cta.title,
                fullWidth: true,
                isEnabled: cta.isEnabled,
                cornerRadius: 12
            ) {
                Haptics.selection()
                onApply(draft)
                dismiss()
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.vertical, Theme.Spacing.m)
        }
        .background(.regularMaterial)
    }

    private var resolvedFooterCTA: (title: String, isEnabled: Bool) {
        if Self.shouldDeferCount(
            offers: offers,
            initial: initialFilter,
            draft: draft,
            facetSourceOffers: facetSourceOffers
        ) {
            return ("Zastosuj", true)
        }
        guard let matchingCount else { return ("Zastosuj", true) }
        return Self.footerCTA(matchingCount: matchingCount, initial: initialFilter, draft: draft)
    }

    private func toggleTripType(_ type: HolidayTripTypeFilter) {
        if draft.tripTypes.contains(type) {
            draft.tripTypes.remove(type)
        } else {
            draft.tripTypes.insert(type)
        }
    }

    private func toggleBoard(_ board: HolidayBoardFilter) {
        if draft.boards.contains(board) {
            draft.boards.remove(board)
        } else {
            draft.boards.insert(board)
        }
    }

    private func toggleNights(_ bucket: HolidayNightsBucket) {
        if draft.nightsBuckets.contains(bucket) {
            draft.nightsBuckets.remove(bucket)
        } else {
            draft.nightsBuckets.insert(bucket)
        }
    }

    private func clearSheetFilters() {
        draft.tripTypes.removeAll()
        draft.boards.removeAll()
        draft.minStars = nil
        draft.minRating = nil
        draft.nightsBuckets.removeAll()
        draft.maxPricePLN = nil
    }
}
