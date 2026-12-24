import SwiftUI

struct HolidaysScreen: View {
    @Bindable var viewModel: HolidaysViewModel
    let resetToken: Int

    @Environment(\.region) private var region
    @FocusState private var isSearchFocused: Bool

    @State private var showAirportSheet = false
    @State private var showDateSheet = false
    @State private var showDestinationSheet = false
    @State private var showTravelersSheet = false
    @State private var showFilterSheet = false
    private enum PendingTermsAction {
        case openBrowser(HolidayOffer)
        case share(HolidayOffer)
    }

    @State private var scrollRootToTopToken = 0
    @State private var browserOffer: HolidayOffer? = nil
    @State private var shareOffer: HolidayOffer? = nil
    @State private var termsSheetGroup: HolidayHotelGroup? = nil
    @State private var pendingTermsAction: PendingTermsAction? = nil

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
        rootContent
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .task {
                await viewModel.refreshManifestIfNeeded(region: region)
                guard !Task.isCancelled, viewModel.originFetchTask == nil else { return }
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
                    subtitle: "Zakres dat wyjazdu (wylot i powrót)",
                    showsClearButton: true,
                    showsYearWhenDifferent: true,
                    offsets: Array(0...HolidayCatalog.maxHorizonOffset),
                    selectedRange: viewModel.currentDayRangeForCalendar,
                    availableDayCounts: viewModel.calendarDayCounts,
                    dayMinPrices: viewModel.calendarDayMinPrices,
                    countUnit: .offers,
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
            .sheet(isPresented: $showTravelersSheet) {
                HolidayTravelersSheet(
                    initialTravelers: viewModel.filter.travelers,
                    onApply: { viewModel.updateTravelers($0) }
                )
            }
            .sheet(isPresented: $showFilterSheet) {
                HolidayFilterSheet(
                    offers: viewModel.currentOriginOffers,
                    facetSourceOffers: viewModel.currentV2OriginFallbackOffers(),
                    initialFilter: viewModel.filter,
                    todayIso: viewModel.todayIso,
                    showsDealsChip: viewModel.showsDealsChip,
                    onApply: { viewModel.applyFilterSheet($0) }
                )
            }
            .sheet(item: $browserOffer) { offer in
                InAppBrowserView(
                    url: launchURL(for: offer),
                    showsShareButton: true,
                    trackOutboundOnAppear: false,
                    onClose: { browserOffer = nil }
                )
                .presentationDetents([.medium, .large])
            }
            .sheet(item: $shareOffer) { offer in
                ActivityViewController(items: [launchURL(for: offer)])
            }
            .sheet(item: $termsSheetGroup, onDismiss: performPendingTermsAction) { group in
                HolidayHotelTermsSheet(
                    group: group,
                    originCityByCode: viewModel.originCityByCode,
                    referenceYear: viewModel.referenceYear,
                    loadAdditionalTerms: group.needsLazyTermsFetch && viewModel.isV2Active
                        ? { await viewModel.loadHotelTerms(for: group) }
                        : nil,
                    onSelectOffer: { pendingTermsAction = .openBrowser($0) },
                    onOpenInSafari: openOfferInSafari,
                    onShare: { pendingTermsAction = .share($0) }
                )
            }
    }

    private var rootContent: some View {
        VStack(spacing: 0) {
            filterBar
                .zIndex(1)
            activeFeedContent
                .clipped()
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
    }

    private var filterBar: some View {
        HolidayFilterBar(
            originCityLabel: viewModel.selectedOriginCityLabel,
            isAirportActive: viewModel.isAirportFilterActive,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            travelersPillTitle: viewModel.travelersPillTitle,
            isTravelersActive: viewModel.hasActiveTravelersFilter,
            filter: viewModel.filter,
            showsDealsChip: viewModel.showsDealsChip,
            isSearchPresented: viewModel.isSearchPresented,
            searchQuery: searchQueryBinding,
            isSearchFocused: $isSearchFocused,
            onAirportTap: { showAirportSheet = true },
            onDateTap: { showDateSheet = true },
            onDestinationTap: { showDestinationSheet = true },
            onTravelersTap: { showTravelersSheet = true },
            onFilterSheetTap: { showFilterSheet = true },
            onOpenSearch: { viewModel.openSearch() },
            onCancelSearch: { viewModel.dismissSearch() },
            onSubmitSearch: { viewModel.submitSearch() },
            onSelectSort: { viewModel.updateSort($0) }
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
            totalResultsCount: viewModel.totalSearchResultCount,
            hasMoreResults: viewModel.hasMoreSearchResults,
            discoveryHub: viewModel.searchDiscoveryHub,
            isLoadingHub: viewModel.isSearchHubLoading,
            filter: viewModel.filter,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            inFilterCount: viewModel.inFilterSearchCount,
            outsideFilterCount: viewModel.outsideFilterSearchCount,
            ignoreFiltersInSearch: viewModel.ignoreFiltersInSearch,
            isSearching: viewModel.isSearching,
            bottomContentInset: Self.bottomContentInset,
            onSelectOffer: openOfferInBrowser,
            onOpenInSafari: openOfferInSafari,
            onShare: { presentShareOffer($0, surface: "holidays_search") },
            onShowAllTerms: { termsSheetGroup = $0 },
            onLoadMore: { viewModel.loadMoreSearchResults() },
            onSelectQuery: selectSearchHubQuery,
            onShowAll: { viewModel.setIgnoreFiltersInSearch(true) },
            onRestoreFilter: { viewModel.setIgnoreFiltersInSearch(false) },
            onClearSearch: clearSearchAndFocus
        )
    }

    private var feedScrollView: some View {
        ScrollViewReader { proxy in
            List {
                feedContent
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 1)
            .contentMargins(.top, Theme.Spacing.xs, for: .scrollContent)
            .contentMargins(.bottom, Self.bottomContentInset, for: .scrollContent)
            .refreshable {
                await viewModel.refreshByPull()
            }
            .onChange(of: scrollRootToTopToken) { _, _ in
                scrollToFirstEntry(using: proxy, animated: true)
            }
            .onChange(of: viewModel.feedScrollResetToken) { _, _ in
                scrollToFirstEntry(using: proxy, animated: false)
            }
        }
    }

    private func scrollToFirstEntry(using proxy: ScrollViewProxy, animated: Bool) {
        guard let firstEntryID = viewModel.loadMoreState.entries.first?.id else { return }
        if animated {
            withAnimation(AppConstants.springStandard) {
                proxy.scrollTo(firstEntryID, anchor: .top)
            }
            return
        }
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            proxy.scrollTo(firstEntryID, anchor: .top)
        }
    }

    private var shouldShowSkeleton: Bool {
        viewModel.shouldShowSkeleton
    }

    @ViewBuilder
    private var feedContent: some View {
        if shouldShowSkeleton {
            HolidaySkeletonFeedView()
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
        } else if let error = viewModel.errorMessage, viewModel.currentOriginOffers.isEmpty {
            ErrorState(message: error) {
                viewModel.retryLoad()
            }
            .buttonStyle(.borderless)
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xl)
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        } else if viewModel.feedPlan.filteredOffers.isEmpty {
            HolidayEmptyStateView(
                fallbackShelves: viewModel.feedPlan.emptyFallbackShelves,
                canClearFilters: viewModel.filter.isNarrowedBeyondTopBars,
                onClearFilters: { viewModel.clearAllFilters() },
                onSelectOffer: openOfferInBrowser
            )
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        } else {
            populatedFeed
        }
    }

    @ViewBuilder
    private var populatedFeed: some View {
        HolidayFeedEntriesView(
            loadMoreState: viewModel.loadMoreState,
            onLoadNextPage: { viewModel.loadNextPage() },
            onSelectOffer: openOfferInBrowser,
            onOpenInSafari: openOfferInSafari,
            onShare: { presentShareOffer($0, surface: "holidays") },
            onShowAllTerms: { termsSheetGroup = $0 },
            onSelectCountry: { viewModel.selectSingleCountry($0) }
        )
        HolidayPaginationFooter(state: viewModel.loadMoreState) {
            viewModel.loadNextPage()
        }
    }

    private func selectSearchHubQuery(_ query: String) {
        isSearchFocused = false
        viewModel.selectHubQuery(query)
    }

    private func handleTabReset() {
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

    private func launchURL(for offer: HolidayOffer) -> URL {
        HolidayURLValidator.launchURL(
            for: offer,
            travelers: viewModel.filter.travelers,
            todayIso: viewModel.todayIso
        )
    }

    private func openOfferInBrowser(_ offer: HolidayOffer) {
        isSearchFocused = false
        let resolvedURL = launchURL(for: offer)
        viewModel.recordOfferOpened(offer, launchURL: resolvedURL)
        MetaSignals.outbound(url: resolvedURL)
        browserOffer = offer
    }

    private func openOfferInSafari(_ offer: HolidayOffer) {
        let resolvedURL = launchURL(for: offer)
        viewModel.recordOfferOpened(offer, launchURL: resolvedURL)
        MetaSignals.outbound(url: resolvedURL)
        UIApplication.shared.open(resolvedURL)
    }

    private func performPendingTermsAction() {
        guard let action = pendingTermsAction else { return }
        pendingTermsAction = nil
        switch action {
        case .openBrowser(let offer):
            openOfferInBrowser(offer)
        case .share(let offer):
            presentShareOffer(offer, surface: "holidays_terms")
        }
    }

    private func presentShareOffer(_ offer: HolidayOffer, surface: String) {
        viewModel.recordOfferShared(offer, surface: surface)
        shareOffer = offer
    }
}
