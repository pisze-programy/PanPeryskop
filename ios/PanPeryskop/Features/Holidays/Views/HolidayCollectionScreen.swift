import SwiftUI

struct HolidayCollectionScreen: View {
    let inspiration: HolidayInspiration
    @Bindable var holidaysViewModel: HolidaysViewModel

    @Environment(\.region) private var region
    @State private var collectionViewModel: HolidayCollectionViewModel
    @State private var showAirportSheet = false
    @State private var showFilterSheet = false
    @State private var browserOffer: HolidayOffer? = nil
    @State private var shareOffer: HolidayOffer? = nil

    private static let bottomContentInset: CGFloat = 140

    init(inspiration: HolidayInspiration, holidaysViewModel: HolidaysViewModel) {
        self.inspiration = inspiration
        self.holidaysViewModel = holidaysViewModel
        _collectionViewModel = State(
            initialValue: HolidayCollectionViewModel(
                inspiration: inspiration,
                todayIso: holidaysViewModel.todayIso
            )
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            filterBar
            feedScrollView
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .navigationTitle(inspiration.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                filterToolbarButton
            }
        }
        .onAppear {
            syncCollectionSource()
        }
        .onChange(of: holidaysViewModel.offersVersion) { _, _ in
            syncCollectionSource()
        }
        .onChange(of: holidaysViewModel.isInitialLoading) { _, _ in
            syncCollectionSource()
        }
        .onChange(of: region.id) { _, _ in
            syncCollectionSource()
        }
        .sheet(isPresented: $showAirportSheet) {
            HolidayAirportPickerSheet(
                options: holidaysViewModel.airportOptions,
                selectedCodes: holidaysViewModel.selectedOriginCodes,
                onApply: { holidaysViewModel.selectOrigins($0) }
            )
        }
        .sheet(isPresented: $showFilterSheet) {
            HolidayFilterSheet(
                offers: collectionViewModel.collectionBaseOffers,
                initialFilter: collectionViewModel.filter,
                todayIso: holidaysViewModel.todayIso,
                showsDealsChip: collectionViewModel.showsDealsChip,
                excludedTripTypes: inspiration.excludedTripTypes,
                excludedBoards: inspiration.excludedBoards,
                onApply: { collectionViewModel.applyFilterSheet($0) }
            )
        }
        .sheet(item: $browserOffer) { offer in
            InAppBrowserView(
                url: HolidayURLValidator.launchURL(for: offer),
                showsShareButton: true,
                onClose: { browserOffer = nil }
            )
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $shareOffer) { offer in
            ActivityViewController(items: [HolidayURLValidator.launchURL(for: offer)])
        }
    }

    private var filterToolbarButton: some View {
        Button {
            Haptics.selection()
            showFilterSheet = true
        } label: {
            Text(filterButtonTitle)
                .fontWeight(.semibold)
        }
        .disabled(collectionViewModel.collectionBaseOffers.isEmpty)
        .accessibilityLabel(filterButtonAccessibilityLabel)
    }

    private var filterButtonTitle: String {
        let count = collectionViewModel.filter.sheetFilterCount
        return count > 0 ? "Filtry (\(count))" : "Filtry"
    }

    private var filterButtonAccessibilityLabel: String {
        let count = collectionViewModel.filter.sheetFilterCount
        return count > 0 ? "Filtry, aktywnych: \(count)" : "Filtry"
    }

    private var filterBar: some View {
        HolidayCollectionFilterBar(
            originCityLabel: holidaysViewModel.selectedOriginCityLabel,
            isAirportActive: holidaysViewModel.isAirportFilterActive,
            filter: collectionViewModel.filter,
            availableQuickChips: collectionViewModel.availableQuickChips,
            showsDealsChip: collectionViewModel.showsDealsChip,
            onAirportTap: { showAirportSheet = true },
            onSelectSort: { collectionViewModel.updateSort($0) },
            onToggleQuickChip: { collectionViewModel.toggleQuickChip($0) },
            onToggleTripType: { collectionViewModel.toggleTripType($0) },
            onRemoveBoard: { collectionViewModel.removeBoard($0) },
            onRemoveNights: { collectionViewModel.removeNightsBucket($0) },
            onClearStars: { collectionViewModel.clearMinStars() },
            onClearRating: { collectionViewModel.clearMinRating() },
            onClearMaxPrice: { collectionViewModel.clearMaxPrice() }
        )
    }

    private var feedScrollView: some View {
        ScrollView(.vertical, showsIndicators: true) {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.s) {
                feedContent
            }
            .padding(.top, Theme.Spacing.xs)
            .padding(.bottom, Self.bottomContentInset)
        }
        .refreshable {
            await holidaysViewModel.refreshByPull()
        }
    }

    private var shouldShowSkeleton: Bool {
        holidaysViewModel.shouldShowSkeleton || collectionViewModel.shouldShowSkeleton
    }

    @ViewBuilder
    private var feedContent: some View {
        if shouldShowSkeleton {
            HolidaySkeletonFeedView()
        } else if let error = holidaysViewModel.errorMessage, holidaysViewModel.currentOriginOffers.isEmpty {
            ErrorState(message: error) {
                holidaysViewModel.retryLoad()
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xl)
        } else if collectionViewModel.rows.isEmpty {
            emptyStateView
        } else {
            populatedFeed
        }
    }

    private var emptyStateView: some View {
        VStack(spacing: Theme.Spacing.m) {
            EmptyState(
                icon: "beach.umbrella.fill",
                title: "Brak ofert w tej kolekcji",
                message: "Zmień lotnisko wylotu lub usuń część filtrów powyżej."
            )
            clearFiltersButton
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.top, Theme.Spacing.xl)
    }

    @ViewBuilder
    private var clearFiltersButton: some View {
        if collectionViewModel.filter.isNarrowedBeyondTopBars {
            Button("Wyczyść filtry") {
                Haptics.selection()
                collectionViewModel.clearUserFilters()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.accentColor)
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder
    private var populatedFeed: some View {
        HolidayCollectionRowsView(
            rows: collectionViewModel.rows,
            loadMoreState: collectionViewModel.loadMoreState,
            onLoadNextPage: { collectionViewModel.loadNextPage() },
            onSelectOffer: { browserOffer = $0 },
            onOpenInSafari: openOfferInSafari,
            onShare: { shareOffer = $0 }
        )
        HolidayPaginationFooter(state: collectionViewModel.loadMoreState) {
            collectionViewModel.loadNextPage()
        }
    }

    private func syncCollectionSource() {
        collectionViewModel.syncSource(
            offers: holidaysViewModel.currentOriginOffers,
            todayIso: holidaysViewModel.todayIso,
            referenceYear: holidaysViewModel.referenceYear,
            showsOriginTag: holidaysViewModel.showsOriginTag,
            originCityByCode: holidaysViewModel.originCityByCode,
            region: region,
            isOriginLoading: holidaysViewModel.shouldShowSkeleton
        )
    }

    private func openOfferInSafari(_ offer: HolidayOffer) {
        let launchURL = HolidayURLValidator.launchURL(for: offer)
        MetaSignals.outbound(url: launchURL)
        ProductAnalytics.outbound(url: launchURL)
        UIApplication.shared.open(launchURL)
    }
}
