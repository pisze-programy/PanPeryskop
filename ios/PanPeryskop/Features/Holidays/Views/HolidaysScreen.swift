import SwiftUI

struct HolidaysScreen: View {
    @Bindable var viewModel: HolidaysViewModel
    let resetToken: Int

    @FocusState private var isSearchFocused: Bool

    @State private var showAirportSheet = false
    @State private var showDateSheet = false
    @State private var showDestinationSheet = false
    @State private var showFilterSheet = false
    @State private var showInspirationsSheet = false
    @State private var activeCollection: HolidayInspiration? = nil
    @State private var pendingCollection: HolidayInspiration? = nil
    @State private var scrollRootToTopToken = 0
    @State private var browserOffer: HolidayOffer? = nil
    @State private var shareOffer: HolidayOffer? = nil

    private static let topAnchorID = "holidays-top"
    private static let bottomContentInset: CGFloat = 140

    private var searchQueryBinding: Binding<String> {
        Binding(
            get: { viewModel.searchQuery },
            set: { viewModel.updateSearchQuery($0) }
        )
    }

    private var datePillTitle: String {
        HolidayFormatters.dateRangePill(viewModel.filter.dateWindow, referenceYear: viewModel.referenceYear)
    }

    private var destinationPillTitle: String {
        HolidayFormatters.destinationPillTitle(for: viewModel.filter.countries)
    }

    var body: some View {
        NavigationStack {
            rootContent
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(item: $activeCollection) { inspiration in
                    HolidayCollectionScreen(
                        inspiration: inspiration,
                        holidaysViewModel: viewModel
                    )
                }
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .task {
            await viewModel.loadCurrentOriginIfNeeded()
        }
        .onChange(of: resetToken) { _, _ in
            handleTabReset()
        }
        .sheet(isPresented: $showAirportSheet) {
            HolidayAirportPickerSheet(
                options: viewModel.airportOptions,
                selectedCodes: viewModel.selectedOriginCodes,
                onApply: { viewModel.selectOrigins($0) }
            )
        }
        .sheet(isPresented: $showDateSheet) {
            DayListSheet(
                title: "Wybierz daty",
                subtitle: "Zakres dat wylotu",
                showsClearButton: true,
                showsYearWhenDifferent: true,
                offsets: Array(0...HolidayCatalog.maxHorizonOffset),
                selectedRange: viewModel.currentDayRangeForCalendar,
                availableDayCounts: nil,
                onSelectRange: { viewModel.updateDateRange($0) }
            )
        }
        .sheet(isPresented: $showDestinationSheet) {
            HolidayDestinationPickerSheet(
                facets: viewModel.feedPlan.countryFacets,
                selectedCountries: viewModel.filter.countries,
                onApply: { viewModel.updateCountries($0) }
            )
        }
        .sheet(isPresented: $showFilterSheet) {
            HolidayFilterSheet(
                offers: viewModel.currentOriginOffers,
                initialFilter: viewModel.filter,
                todayIso: viewModel.todayIso,
                showsDealsChip: viewModel.showsDealsChip,
                onApply: { viewModel.applyFilterSheet($0) }
            )
        }
        .sheet(isPresented: $showInspirationsSheet, onDismiss: pushPendingCollection) {
            HolidayInspirationsSheet(
                sections: viewModel.inspirationSections,
                onSelect: { pendingCollection = $0 }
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

    private var rootContent: some View {
        VStack(spacing: 0) {
            filterBar
            activeFeedContent
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
    }

    private var filterBar: some View {
        HolidayFilterBar(
            originCityLabel: viewModel.selectedOriginCityLabel,
            isAirportActive: viewModel.isAirportFilterActive,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            filter: viewModel.filter,
            availableQuickChips: viewModel.feedPlan.availableQuickChips,
            showsDealsChip: viewModel.showsDealsChip,
            showsInspirationsPill: !viewModel.inspirationSections.isEmpty,
            isSearchPresented: viewModel.isSearchPresented,
            searchQuery: searchQueryBinding,
            isSearchFocused: $isSearchFocused,
            onAirportTap: { showAirportSheet = true },
            onDateTap: { showDateSheet = true },
            onDestinationTap: { showDestinationSheet = true },
            onFilterSheetTap: { showFilterSheet = true },
            onInspirationsTap: { showInspirationsSheet = true },
            onOpenSearch: { viewModel.openSearch() },
            onCancelSearch: { viewModel.dismissSearch() },
            onSelectSort: { viewModel.updateSort($0) },
            onToggleTripType: { viewModel.toggleTripType($0) },
            onToggleQuickChip: { viewModel.toggleQuickChip($0) },
            onClearDate: { viewModel.clearDateRange() },
            onClearCountries: { viewModel.clearCountries() },
            onRemoveBoard: { viewModel.removeBoard($0) },
            onRemoveNights: { viewModel.removeNightsBucket($0) },
            onClearStars: { viewModel.clearMinStars() },
            onClearRating: { viewModel.clearMinRating() },
            onClearMaxPrice: { viewModel.clearMaxPrice() }
        )
    }

    @ViewBuilder
    private var activeFeedContent: some View {
        if viewModel.isSearchPresented {
            searchResultsContent
        } else {
            feedScrollView
        }
    }

    private var searchResultsContent: some View {
        HolidaySearchResultsView(
            trimmedQuery: viewModel.trimmedSearchQuery,
            results: viewModel.searchResultRows,
            discoveryHub: viewModel.searchDiscoveryHub,
            filter: viewModel.filter,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            inFilterCount: viewModel.inFilterSearchCount,
            outsideFilterCount: viewModel.outsideFilterSearchCount,
            ignoreFiltersInSearch: viewModel.ignoreFiltersInSearch,
            isSearchDebouncing: viewModel.isSearchDebouncing,
            bottomContentInset: Self.bottomContentInset,
            onSelectOffer: openOfferInBrowser,
            onOpenInSafari: openOfferInSafari,
            onShare: { shareOffer = $0 },
            onSelectQuery: selectSearchHubQuery,
            onSelectInspiration: openInspirationCollection,
            onShowAll: { viewModel.setIgnoreFiltersInSearch(true) },
            onRestoreFilter: { viewModel.setIgnoreFiltersInSearch(false) },
            onClearSearch: clearSearchAndFocus
        )
    }

    private var feedScrollView: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: true) {
                LazyVStack(alignment: .leading, spacing: Theme.Spacing.s) {
                    Color.clear
                        .frame(height: 0)
                        .id(Self.topAnchorID)
                    feedContent
                }
                .padding(.top, Theme.Spacing.xs)
                .padding(.bottom, Self.bottomContentInset)
            }
            .refreshable {
                await viewModel.refreshByPull()
            }
            .onChange(of: scrollRootToTopToken) { _, _ in
                withAnimation(AppConstants.springStandard) {
                    proxy.scrollTo(Self.topAnchorID, anchor: .top)
                }
            }
        }
    }

    private var shouldShowSkeleton: Bool {
        viewModel.shouldShowSkeleton
    }

    @ViewBuilder
    private var feedContent: some View {
        if shouldShowSkeleton {
            HolidaySkeletonFeedView()
        } else if let error = viewModel.errorMessage, viewModel.currentOriginOffers.isEmpty {
            ErrorState(message: error) {
                viewModel.retryLoad()
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xl)
        } else if viewModel.feedPlan.filteredOffers.isEmpty {
            HolidayEmptyStateView(
                fallbackShelves: viewModel.feedPlan.emptyFallbackShelves,
                onSelectOffer: openOfferInBrowser
            )
        } else {
            populatedFeed
        }
    }

    @ViewBuilder
    private var populatedFeed: some View {
        HolidayFeedEntriesView(
            feedPlan: viewModel.feedPlan,
            loadMoreState: viewModel.loadMoreState,
            onLoadNextPage: { viewModel.loadNextPage() },
            onSelectOffer: openOfferInBrowser,
            onOpenInSafari: openOfferInSafari,
            onShare: { shareOffer = $0 },
            onSelectCountry: { viewModel.selectSingleCountry($0) },
            onSelectInspiration: openInspirationCollection
        )
        HolidayPaginationFooter(state: viewModel.loadMoreState) {
            viewModel.loadNextPage()
        }
    }

    private func selectSearchHubQuery(_ query: String) {
        isSearchFocused = false
        viewModel.selectHubQuery(query)
    }

    private func openInspirationCollection(_ inspiration: HolidayInspiration) {
        isSearchFocused = false
        viewModel.dismissSearch()
        activeCollection = inspiration
    }

    private func pushPendingCollection() {
        guard let pending = pendingCollection else { return }
        pendingCollection = nil
        activeCollection = pending
    }

    private func handleTabReset() {
        if activeCollection != nil {
            activeCollection = nil
            return
        }
        if viewModel.isSearchPresented {
            isSearchFocused = false
            viewModel.dismissSearch()
            return
        }
        scrollRootToTopToken += 1
    }

    private func clearSearchAndFocus() {
        viewModel.updateSearchQuery("")
        isSearchFocused = true
    }

    private func openOfferInBrowser(_ offer: HolidayOffer) {
        isSearchFocused = false
        browserOffer = offer
    }

    private func openOfferInSafari(_ offer: HolidayOffer) {
        let launchURL = HolidayURLValidator.launchURL(for: offer)
        MetaSignals.outbound(url: launchURL)
        ProductAnalytics.outbound(url: launchURL)
        UIApplication.shared.open(launchURL)
    }
}
