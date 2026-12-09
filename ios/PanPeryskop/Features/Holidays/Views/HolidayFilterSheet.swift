import SwiftUI

struct HolidayFilterSheet: View {
    let offers: [HolidayOffer]
    let initialFilter: HolidayFilterState
    let todayIso: String
    let showsDealsChip: Bool
    let onApply: (HolidayFilterState) -> Void

    @Environment(\.region) private var region
    @Environment(\.dismiss) private var dismiss
    @State private var draft: HolidayFilterState
    @State private var detent: PresentationDetent = .large

    init(
        offers: [HolidayOffer],
        initialFilter: HolidayFilterState,
        todayIso: String,
        showsDealsChip: Bool,
        onApply: @escaping (HolidayFilterState) -> Void
    ) {
        self.offers = offers
        self.initialFilter = initialFilter
        self.todayIso = todayIso
        self.showsDealsChip = showsDealsChip
        self.onApply = onApply
        _draft = State(initialValue: initialFilter)
    }

    private var matchingCount: Int {
        HolidayFiltering.filterAndSort(offers, state: draft, todayIso: todayIso).count
    }

    private var visibleTripTypes: [HolidayTripTypeFilter] {
        HolidayTripTypeFilter.allCases.filter { type in
            type != .deals || showsDealsChip || draft.tripTypes.contains(.deals)
        }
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
                        Button("Zamknij") { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        clearButton
                    }
                }
            }
        }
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

    private var tripTypeSection: some View {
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

    private var boardSection: some View {
        chipStripSection(
            title: "Wyżywienie",
            scrollTargetId: HolidayBoardFilter.allCases.first(where: { draft.boards.contains($0) })?.id
        ) {
            ForEach(HolidayBoardFilter.allCases) { board in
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
        VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: HolidayFormatters.offersCountCTA(matchingCount),
                fullWidth: true,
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
