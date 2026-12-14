import SwiftUI

struct LocalSearchResultsView: View {
    let trimmedQuery: String
    let results: [Post]
    let discoveryHub: ResolvedDiscoveryHub?
    let allTags: [TagPill]
    let visibleTags: [TagPill]
    var tagLabelById: [String: String]? = nil
    var visibleTagIdSet: Set<String>? = nil
    var compactDateByPostId: [String: String] = [:]
    let filterTagIds: Set<String>?
    let dayRange: DayRange
    let inFilterCount: Int
    let outsideFilterCount: Int
    let ignoreFiltersInSearch: Bool
    let isLoadingSearchIndex: Bool
    let isSearchDebouncing: Bool
    let searchError: String?
    let bottomContentInset: CGFloat
    let onSelectPost: (Post, String?) -> Void
    let onSelectQuery: (String) -> Void
    let onShowAll: () -> Void
    let onRestoreFilter: () -> Void
    let onClearSearch: () -> Void
    let onRetryIndex: () -> Void
    var onSelectHubPost: ((Post, String) -> Void)? = nil

    var body: some View {
        if trimmedQuery.count < PolishFuzzyMatcher.minimumQueryLength {
            shortQueryContent
        } else {
            resultsScrollView
        }
    }

    @ViewBuilder
    private var shortQueryContent: some View {
        if let discoveryHub, !discoveryHub.isEmpty {
            SearchDiscoveryHubView(
                hub: discoveryHub,
                bottomContentInset: bottomContentInset,
                onSelectPost: { post in onSelectPost(post, nil) },
                onSelectQuery: onSelectQuery,
                onSelectShelfPost: onSelectHubPost
            )
        } else {
            placeholderScrollView
        }
    }

    private var placeholderScrollView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.m) {
                shortQueryFallbackBody
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var shortQueryFallbackBody: some View {
        if isLoadingSearchIndex {
            loadingView
        } else if let searchError {
            ErrorState(message: searchError, onRetry: onRetryIndex)
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.xl)
        } else {
            shortQueryHint
        }
    }

    private var resultsScrollView: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.m) {
                contentBody
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var contentBody: some View {
        if isLoadingSearchIndex && results.isEmpty {
            loadingView
        } else if let searchError, hasNoMatches {
            ErrorState(message: searchError, onRetry: onRetryIndex)
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.xl)
        } else {
            activeSearchBody
        }
    }

    private var hasNoMatches: Bool {
        results.isEmpty && inFilterCount == 0 && outsideFilterCount == 0
    }

    private var shortQueryHint: some View {
        Text("Wpisz min. 2 znaki — artystę, tytuł, miejsce lub kategorię")
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Theme.Spacing.xl)
            .padding(.top, Theme.Spacing.xxl)
    }

    private var loadingView: some View {
        ProgressView()
            .frame(maxWidth: .infinity)
            .padding(.top, Theme.Spacing.xxl)
    }

    @ViewBuilder
    private var activeSearchBody: some View {
        conflictBanner
        resultsSection
    }

    private var conflictBanner: some View {
        LocalSearchConflictBannerView(
            filterTagIds: filterTagIds,
            visibleTags: visibleTags,
            dayRange: dayRange,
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
        inFilterCount == 0 && outsideFilterCount == 0 && !isLoadingSearchIndex && !isSearchDebouncing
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
        let now = Date()
        return LazyVStack(spacing: Theme.Spacing.s) {
            ForEach(results) { post in
                EventRowCard(
                    post: post,
                    tags: allTags,
                    isHighlighted: false,
                    compactDateText: compactDateByPostId[post.id] ?? DiscoveryDateLabel.format(post: post, now: now),
                    tagLabelById: tagLabelById,
                    visibleTagIdSet: visibleTagIdSet,
                    onSelect: onSelectPost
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
                message: "Sprawdź pisownię lub wpisz nazwę artysty, miejsca albo kategorii."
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
