import SwiftUI

struct HolidaySearchResultsView: View {
    let trimmedQuery: String
    let results: [HolidaySearchResultRow]
    let totalResultsCount: Int
    let hasMoreResults: Bool
    let discoveryHub: HolidaySearchDiscoveryHubData
    let isLoadingHub: Bool
    let filter: HolidayFilterState
    let datePillTitle: String
    let destinationPillTitle: String
    let inFilterCount: Int
    let outsideFilterCount: Int
    let ignoreFiltersInSearch: Bool
    let isSearching: Bool
    let bottomContentInset: CGFloat
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void
    let onShowAllTerms: (HolidayHotelGroup) -> Void
    let onLoadMore: () -> Void
    let onSelectQuery: (String) -> Void
    let onShowAll: () -> Void
    let onRestoreFilter: () -> Void
    let onClearSearch: () -> Void

    private static let footerSkeletonCount = 2
    private static let prefetchThreshold = 6
    private static let offerRowInsets = EdgeInsets(
        top: Theme.Spacing.xs,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.xs,
        trailing: Theme.Spacing.l
    )
    private static let bannerRowInsets = EdgeInsets(
        top: 0,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.s,
        trailing: Theme.Spacing.l
    )
    private static let countHeaderRowInsets = EdgeInsets(
        top: Theme.Spacing.xs,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.xs,
        trailing: Theme.Spacing.l
    )

    private struct SkeletonFooterItem: Identifiable {
        let id: String
        let index: Int
    }

    var body: some View {
        if trimmedQuery.count < HolidayFuzzyMatcher.minimumQueryLength {
            shortQueryContent
        } else {
            resultsListView
        }
    }

    @ViewBuilder
    private var shortQueryContent: some View {
        if !discoveryHub.isEmpty {
            HolidaySearchDiscoveryHubView(
                hub: discoveryHub,
                bottomContentInset: bottomContentInset,
                onSelectOffer: onSelectOffer,
                onSelectQuery: onSelectQuery
            )
        } else if isLoadingHub {
            HolidaySearchHubSkeletonView(bottomContentInset: bottomContentInset)
        } else {
            placeholderScrollView
        }
    }

    private var placeholderScrollView: some View {
        ScrollView {
            Text("Wpisz min. 2 znaki — hotel, kraj, region, biuro lub wyżywienie")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, Theme.Spacing.xl)
                .padding(.top, Theme.Spacing.xxl)
                .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var resultsListView: some View {
        List {
            resultsListContent
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 1)
        .contentMargins(.top, Theme.Spacing.m, for: .scrollContent)
        .contentMargins(.bottom, bottomContentInset, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var resultsListContent: some View {
        if results.isEmpty && isSearching {
            HolidaySkeletonFeedView()
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
        } else if !results.isEmpty {
            if shouldShowConflictBanner {
                conflictBannerRow
            }
            countHeaderRow
            resultRows
            paginationFooterRows
        } else if shouldShowEmptyState {
            noResultsRow
        } else if shouldShowConflictBanner {
            conflictBannerRow
        }
    }

    private var shouldShowEmptyState: Bool {
        !isSearching && inFilterCount == 0 && outsideFilterCount == 0
    }

    private var shouldShowConflictBanner: Bool {
        (ignoreFiltersInSearch && filter.isNarrowedBeyondTopBars)
            || outsideFilterCount > 0
    }

    private var conflictBannerRow: some View {
        HolidaySearchConflictBannerView(
            filter: filter,
            datePillTitle: datePillTitle,
            destinationPillTitle: destinationPillTitle,
            inFilterCount: inFilterCount,
            outsideFilterCount: outsideFilterCount,
            ignoreFiltersInSearch: ignoreFiltersInSearch,
            onShowAll: onShowAll,
            onRestoreFilter: onRestoreFilter
        )
        .buttonStyle(.borderless)
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .listRowInsets(Self.bannerRowInsets)
    }

    private var countHeaderRow: some View {
        HStack {
            Text(PolishFuzzyMatcher.resultsCountLabel(totalResultsCount))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .monospacedDigit()
            Spacer(minLength: Theme.Spacing.s)
            Text("Wg trafności")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .listRowInsets(Self.countHeaderRowInsets)
    }

    private var prefetchTriggerID: String? {
        guard hasMoreResults, !results.isEmpty else { return nil }
        let triggerIndex = max(0, results.count - Self.prefetchThreshold)
        return results[triggerIndex].id
    }

    private var resultRows: some View {
        let triggerID = prefetchTriggerID
        return ForEach(results) { row in
            HolidayOfferRow(
                offer: row.offer,
                presentation: row.presentation,
                isHighlighted: false,
                onSelect: onSelectOffer,
                onOpenInSafari: onOpenInSafari,
                onShare: onShare,
                onShowAllTerms: onShowAllTerms
            )
            .equatable()
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(Self.offerRowInsets)
            .onAppear {
                guard row.id == triggerID else { return }
                onLoadMore()
            }
        }
    }

    @ViewBuilder
    private var paginationFooterRows: some View {
        if hasMoreResults {
            let items = (0..<Self.footerSkeletonCount).map { index in
                SkeletonFooterItem(id: "\(results.count)-\(index)", index: index)
            }
            ForEach(items) { item in
                HolidaySkeletonCardView(showsPills: false)
                    .skeletonPulse()
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(Self.offerRowInsets)
                    .accessibilityHidden(true)
                    .onAppear {
                        guard item.index == 0 else { return }
                        onLoadMore()
                    }
            }
        }
    }

    private var noResultsRow: some View {
        VStack(spacing: 0) {
            EmptyState(
                icon: "magnifyingglass",
                title: "Brak wyników dla „\(trimmedQuery)”",
                message: "Sprawdź pisownię lub wpisz nazwę hotelu, kraju, regionu albo biura."
            )
            Button("Wyczyść wyszukiwanie") {
                Haptics.selection()
                onClearSearch()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.accentColor)
            .buttonStyle(.borderless)
            .padding(.top, -Theme.Spacing.s)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.top, Theme.Spacing.l)
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
    }
}
