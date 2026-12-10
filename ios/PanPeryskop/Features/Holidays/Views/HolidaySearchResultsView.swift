import SwiftUI

struct HolidaySearchResultsView: View {
    let trimmedQuery: String
    let results: [HolidaySearchResultRow]
    let discoveryHub: HolidaySearchDiscoveryHubData
    let filter: HolidayFilterState
    let datePillTitle: String
    let destinationPillTitle: String
    let inFilterCount: Int
    let outsideFilterCount: Int
    let ignoreFiltersInSearch: Bool
    let isSearchDebouncing: Bool
    let bottomContentInset: CGFloat
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void
    let onSelectQuery: (String) -> Void
    let onSelectInspiration: (HolidayInspirationPreset) -> Void
    let onShowAll: () -> Void
    let onRestoreFilter: () -> Void
    let onClearSearch: () -> Void

    var body: some View {
        if trimmedQuery.count < HolidayFuzzyMatcher.minimumQueryLength {
            shortQueryContent
        } else {
            resultsScrollView
        }
    }

    @ViewBuilder
    private var shortQueryContent: some View {
        if !discoveryHub.isEmpty {
            HolidaySearchDiscoveryHubView(
                hub: discoveryHub,
                bottomContentInset: bottomContentInset,
                onSelectOffer: onSelectOffer,
                onSelectQuery: onSelectQuery,
                onSelectInspiration: onSelectInspiration
            )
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

    private var resultsScrollView: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.m) {
                conflictBanner
                resultsSection
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var conflictBanner: some View {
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
        .padding(.horizontal, Theme.Spacing.l)
    }

    @ViewBuilder
    private var resultsSection: some View {
        if !results.isEmpty {
            countHeaderRow
            rowsList
        } else if shouldShowEmptyState {
            noResultsView
        }
    }

    private var shouldShowEmptyState: Bool {
        inFilterCount == 0 && outsideFilterCount == 0 && !isSearchDebouncing
    }

    private var totalMatchingCount: Int {
        let counted = ignoreFiltersInSearch ? (inFilterCount + outsideFilterCount) : inFilterCount
        return max(results.count, counted)
    }

    private var countHeaderRow: some View {
        HStack {
            Text(PolishFuzzyMatcher.resultsCountLabel(totalMatchingCount))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .monospacedDigit()
            Spacer(minLength: Theme.Spacing.s)
            Text("Wg trafności")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, Theme.Spacing.l)
    }

    private var rowsList: some View {
        LazyVStack(spacing: Theme.Spacing.s) {
            ForEach(results) { row in
                HolidayOfferRow(
                    offer: row.offer,
                    presentation: row.presentation,
                    isHighlighted: false,
                    onSelect: onSelectOffer,
                    onOpenInSafari: onOpenInSafari,
                    onShare: onShare
                )
                .equatable()
                .padding(.horizontal, Theme.Spacing.l)
            }
        }
    }

    private var noResultsView: some View {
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
            .buttonStyle(.plain)
            .padding(.top, -Theme.Spacing.s)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.top, Theme.Spacing.l)
    }
}
