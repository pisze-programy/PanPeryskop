import SwiftUI

struct HolidaysScreen: View {
    @Bindable var viewModel: HolidaysViewModel
    let resetToken: Int

    @Environment(\.region) private var region
    @FocusState private var isSearchFocused: Bool

    @State private var showAirportSheet = false
    @State private var showDateSheet = false
    @State private var showDestinationSheet = false
    @State private var showFilterSheet = false
    @State private var browserOffer: HolidayOffer? = nil
    @State private var shareOffer: HolidayOffer? = nil
    @State private var browserDetent: PresentationDetent = .medium

    private static let topAnchorID = "holidays-top"
    private static let bottomContentInset: CGFloat = 140

    private var searchQueryBinding: Binding<String> {
        Binding(
            get: { viewModel.filter.searchQuery },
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
        VStack(spacing: 0) {
            filterBar
            feedScrollView
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .task {
            await viewModel.loadCurrentOriginIfNeeded()
        }
        .sheet(isPresented: $showAirportSheet) {
            HolidayAirportPickerSheet(
                options: viewModel.airportOptions,
                selectedCode: viewModel.selectedOriginCode,
                onSelect: { viewModel.selectOrigin($0) }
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
        .sheet(item: $browserOffer) { offer in
            InAppBrowserView(
                url: offer.offerURL,
                showsShareButton: true,
                onClose: { browserOffer = nil }
            )
            .presentationDetents([.medium, .large], selection: $browserDetent)
            .presentationDragIndicator(.visible)
            .presentationContentInteraction(.scrolls)
        }
        .sheet(item: $shareOffer) { offer in
            ActivityViewController(items: [offer.offerURL])
        }
    }

    private var filterBar: some View {
        HolidayFilterBar(
            originCityLabel: viewModel.selectedOriginCityLabel,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            filter: viewModel.filter,
            showsDealsChip: viewModel.showsDealsChip,
            isSearchPresented: viewModel.isSearchPresented,
            searchQuery: searchQueryBinding,
            isSearchFocused: $isSearchFocused,
            onAirportTap: { showAirportSheet = true },
            onDateTap: { showDateSheet = true },
            onDestinationTap: { showDestinationSheet = true },
            onFilterSheetTap: { showFilterSheet = true },
            onOpenSearch: { viewModel.openSearch() },
            onCancelSearch: { viewModel.dismissSearch() },
            onSelectSort: { viewModel.updateSort($0) },
            onToggleTripType: { viewModel.toggleTripType($0) },
            onToggleQuickAllInclusive: { viewModel.toggleQuickAllInclusive() },
            onToggleQuickFourStars: { viewModel.toggleQuickFourStars() },
            onToggleQuickWeekStay: { viewModel.toggleQuickWeekStay() },
            onClearDate: { viewModel.clearDateRange() },
            onClearCountries: { viewModel.clearCountries() },
            onRemoveBoard: { viewModel.removeBoard($0) },
            onRemoveNights: { viewModel.removeNightsBucket($0) },
            onClearStars: { viewModel.clearMinStars() },
            onClearRating: { viewModel.clearMinRating() },
            onClearMaxPrice: { viewModel.clearMaxPrice() }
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
            .onChange(of: resetToken) { _, _ in
                withAnimation(AppConstants.springStandard) {
                    proxy.scrollTo(Self.topAnchorID, anchor: .top)
                }
            }
        }
    }

    private var shouldShowSkeleton: Bool {
        if viewModel.isInitialLoading {
            return true
        }
        return viewModel.isPlanning
            && viewModel.feedPlan.filteredOffers.isEmpty
            && !viewModel.currentOriginOffers.isEmpty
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
                filter: viewModel.filter,
                todayIso: viewModel.todayIso,
                referenceYear: viewModel.referenceYear,
                onSelectOffer: openOfferInBrowser
            )
        } else {
            populatedFeed
        }
    }

    @ViewBuilder
    private var populatedFeed: some View {
        searchResultsHeader
        ForEach(viewModel.feedPlan.topModules) { module in
            discoveryModuleView(module)
        }
        verticalEntriesList
        HolidayPaginationFooter(hasMore: viewModel.hasMoreRows) {
            viewModel.loadNextPage()
        }
    }

    @ViewBuilder
    private var searchResultsHeader: some View {
        if viewModel.filter.hasActiveSearch {
            Text(PolishFuzzyMatcher.resultsCountLabel(viewModel.feedPlan.totalMatchingCount))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.xs)
        }
    }

    private var verticalEntriesList: some View {
        let prefetchIDs = viewModel.prefetchOfferIDs
        let showsOriginTag = viewModel.selectedOriginCode == HolidayCatalog.allOriginCode
        return ForEach(viewModel.visibleVerticalEntries) { entry in
            verticalEntryView(entry, prefetchIDs: prefetchIDs, showsOriginTag: showsOriginTag)
        }
    }

    @ViewBuilder
    private func verticalEntryView(
        _ entry: HolidayFeedEntry,
        prefetchIDs: Set<String>,
        showsOriginTag: Bool
    ) -> some View {
        switch entry {
        case .offer(let offer, let isHighlighted):
            HolidayOfferRow(
                offer: offer,
                cornerBadge: HolidayFiltering.resolveCornerBadge(
                    for: offer,
                    filter: viewModel.filter,
                    todayIso: viewModel.todayIso
                ),
                referenceYear: viewModel.referenceYear,
                isHighlighted: isHighlighted,
                showsOriginTag: showsOriginTag,
                onSelect: openOfferInBrowser,
                onOpenInSafari: openOfferInSafari,
                onShare: { shareOffer = $0 }
            )
            .equatable()
            .padding(.horizontal, Theme.Spacing.l)
            .onAppear {
                prefetchNextPageIfNeeded(offerID: offer.id, prefetchIDs: prefetchIDs)
            }
        case .module(let module):
            discoveryModuleView(module)
                .padding(.top, Theme.Spacing.m)
        }
    }

    @ViewBuilder
    private func discoveryModuleView(_ module: HolidayDiscoveryModule) -> some View {
        switch module {
        case .offerShelf(let shelf):
            HolidayShelfView(
                shelf: shelf,
                filter: viewModel.filter,
                todayIso: viewModel.todayIso,
                referenceYear: viewModel.referenceYear,
                onSelect: openOfferInBrowser
            )
            .equatable()
        case .countryTiles(_, let title, let countries):
            HolidayCountryTilesShelf(title: title, countries: countries) { country in
                viewModel.selectSingleCountry(country)
            }
            .equatable()
        case .heroBanner(let banner):
            HolidayHeroBannerView(banner: banner) {
                openOfferInBrowser(banner.offer)
            }
            .equatable()
        }
    }

    private func prefetchNextPageIfNeeded(offerID: String, prefetchIDs: Set<String>) {
        guard prefetchIDs.contains(offerID) else { return }
        viewModel.loadNextPage()
    }

    private func openOfferInBrowser(_ offer: HolidayOffer) {
        isSearchFocused = false
        browserDetent = .medium
        browserOffer = offer
    }

    private func openOfferInSafari(_ offer: HolidayOffer) {
        MetaSignals.outbound(url: offer.offerURL)
        ProductAnalytics.outbound(url: offer.offerURL)
        UIApplication.shared.open(offer.offerURL)
    }
}
