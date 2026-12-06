import SwiftUI

struct LocalEventsListView: View {
    @ObservedObject var mapViewModel: MapViewModel
    @ObservedObject var listViewModel: LocalEventsListViewModel
    var dayRange: DayRange = .defaultOpen
    let onCityTap: () -> Void
    let onDayTap: () -> Void
    let onSelectPost: (Post, String?) -> Void

    @FocusState private var isSearchFocused: Bool

    private static let bottomContentInset: CGFloat = 170
    private static let prefetchThreshold = 3

    private var rawVisibleTags: [TagPill] {
        mapViewModel.tags.filter { $0.id != LocalEventsListViewModel.restaurantTagId }
    }

    private var visibleTags: [TagPill] {
        TagSorting.sorted(rawVisibleTags, counts: listViewModel.tagCounts)
    }

    private var effectiveFilterTagIds: Set<String>? {
        LocalEventsListViewModel.effectiveFilterTagIds(
            mapViewModel.selectedTagsParam,
            visibleTags: rawVisibleTags
        )
    }

    private var scopeKey: String {
        let endKey = dayRange.endOffset.map(String.init) ?? "open"
        return "\(mapViewModel.selectedCity.id)|\(dayRange.startOffset)|\(endKey)"
    }

    private var tagSelectionKey: String {
        let visibleIds = rawVisibleTags.map(\.id).sorted().joined(separator: ",")
        return "\(mapViewModel.selectedTagsParam ?? "all")|\(visibleIds)"
    }

    private var lastSectionId: String? {
        listViewModel.sections.last?.id
    }

    private var prefetchPostIds: Set<String> {
        let allIds = listViewModel.sections.flatMap { $0.posts.map(\.id) }
        return Set(allIds.suffix(Self.prefetchThreshold))
    }

    var body: some View {
        VStack(spacing: 0) {
            filterSearchBar
            activeFeedContent
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .onAppear {
            listViewModel.loadIfNeeded(
                city: mapViewModel.selectedCity,
                tags: mapViewModel.selectedTagsParam,
                dayRange: dayRange,
                visibleTags: rawVisibleTags
            )
        }
        .onChange(of: scopeKey) { _, _ in
            listViewModel.loadIfNeeded(
                city: mapViewModel.selectedCity,
                tags: mapViewModel.selectedTagsParam,
                dayRange: dayRange,
                visibleTags: rawVisibleTags
            )
        }
        .onChange(of: tagSelectionKey) { _, _ in
            listViewModel.syncTags(effectiveFilterTagIds, visibleTags: rawVisibleTags)
        }
    }

    private var filterSearchBar: some View {
        LocalFilterSearchBar(
            dayRange: dayRange,
            cityName: mapViewModel.selectedCity.name,
            visibleTags: visibleTags,
            tagCounts: listViewModel.tagCounts,
            isTagSelected: isVisibleTagSelected,
            isSearchPresented: listViewModel.isSearchPresented,
            query: $listViewModel.searchQuery,
            isSearchFocused: $isSearchFocused,
            onDayTap: onDayTap,
            onCityTap: onCityTap,
            onToggleTag: toggleVisibleTag,
            onOpenSearch: listViewModel.openSearch,
            onCancelSearch: listViewModel.dismissSearch
        )
    }

    @ViewBuilder
    private var activeFeedContent: some View {
        if listViewModel.isSearchPresented {
            searchResultsContent
        } else {
            scrollContent
        }
    }

    private var searchResultsContent: some View {
        LocalSearchResultsView(
            trimmedQuery: listViewModel.collapsedSearchQuery,
            results: listViewModel.searchResultPosts,
            discoveryHub: listViewModel.discoveryHub,
            allTags: mapViewModel.tags,
            visibleTags: rawVisibleTags,
            filterTagIds: effectiveFilterTagIds,
            dayRange: dayRange,
            inFilterCount: listViewModel.inFilterSearchCount,
            outsideFilterCount: listViewModel.outsideFilterSearchCount,
            ignoreFiltersInSearch: listViewModel.ignoreFiltersInSearch,
            isLoadingSearchIndex: listViewModel.isLoadingSearchIndex,
            isSearchDebouncing: listViewModel.isSearchDebouncing,
            searchError: listViewModel.searchError,
            bottomContentInset: Self.bottomContentInset,
            onSelectPost: onSelectPost,
            onSelectQuery: selectSearchQuery,
            onShowAll: { listViewModel.setIgnoreFiltersInSearch(true) },
            onRestoreFilter: { listViewModel.setIgnoreFiltersInSearch(false) },
            onClearSearch: clearSearchAndFocus,
            onRetryIndex: listViewModel.retrySearchIndex
        )
    }

    private var scrollContent: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.s, pinnedViews: [.sectionHeaders]) {
                contentBody
            }
            .padding(.top, Theme.Spacing.xs)
            .padding(.bottom, Self.bottomContentInset)
        }
        .refreshable {
            await listViewModel.refresh(
                city: mapViewModel.selectedCity,
                tags: mapViewModel.selectedTagsParam,
                dayRange: dayRange,
                visibleTags: rawVisibleTags
            )
        }
    }

    @ViewBuilder
    private var contentBody: some View {
        if listViewModel.isInitialLoading && listViewModel.sections.isEmpty {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.top, Theme.Spacing.xxl)
        } else if let error = listViewModel.errorMessage, listViewModel.sections.isEmpty {
            ErrorState(message: error) {
                listViewModel.loadInitial(
                    city: mapViewModel.selectedCity,
                    tags: mapViewModel.selectedTagsParam,
                    dayRange: dayRange,
                    visibleTags: rawVisibleTags
                )
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xl)
        } else if listViewModel.sections.isEmpty && !listViewModel.hasMore && !listViewModel.isLoadingMore {
            EmptyState(
                icon: "calendar",
                title: "Brak nadchodzących wydarzeń",
                message: "Spróbuj zmienić filtry lub wybierz inne miasto."
            )
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xl)
        } else {
            sectionsList
        }
    }

    @ViewBuilder
    private var sectionsList: some View {
        ForEach(Array(listViewModel.sections.enumerated()), id: \.element.id) { sectionIndex, section in
            let trailing = listViewModel.trailingDiscoveryModules(afterSectionIndex: sectionIndex)
            daySectionView(
                section,
                sectionIndex: sectionIndex,
                hasTrailingModules: !trailing.isEmpty,
                highlightedIDs: listViewModel.highlightedIDs
            )
            discoveryModulesBlock(trailing, isInline: false)
        }
        loadMoreFooter
    }

    private func daySectionView(
        _ section: LocalDaySection,
        sectionIndex: Int,
        hasTrailingModules: Bool,
        highlightedIDs: Set<String>
    ) -> some View {
        let lastRowIndex = section.posts.count - 1
        return Section {
            ForEach(Array(section.posts.enumerated()), id: \.element.id) { rowIndex, post in
                eventRow(for: post, isHighlighted: highlightedIDs.contains(post.id))
                    .padding(.bottom, interSectionBottomPadding(
                        rowIndex: rowIndex,
                        lastRowIndex: lastRowIndex,
                        sectionId: section.id,
                        hasTrailingModules: hasTrailingModules
                    ))
                discoveryModulesBlock(
                    listViewModel.inlineDiscoveryModules(sectionIndex: sectionIndex, rowIndex: rowIndex),
                    isInline: true
                )
            }
        } header: {
            StickyDayHeaderView(title: section.title)
        }
    }

    @ViewBuilder
    private func discoveryModulesBlock(_ modules: [ResolvedDiscoveryModule], isInline: Bool) -> some View {
        ForEach(modules) { module in
            discoveryModuleView(module, isInline: isInline)
        }
    }

    @ViewBuilder
    private func discoveryModuleView(_ module: ResolvedDiscoveryModule, isInline: Bool) -> some View {
        switch module {
        case .shelf(_, let title, let posts):
            DiscoveryShelfView(title: title, posts: posts) { post in
                onSelectPost(post, nil)
            }
            .padding(.top, isInline ? Theme.Spacing.m : Theme.Spacing.xs)
        case .banner(_, let post, let badgeLabel, let badgeSymbol, let badgeKind):
            DiscoveryBannerView(
                post: post,
                badgeLabel: badgeLabel,
                badgeSymbol: badgeSymbol,
                badgeKind: badgeKind
            ) {
                onSelectPost(post, nil)
            }
            .padding(.bottom, isInline ? 0 : Theme.Spacing.s)
        }
    }

    private func interSectionBottomPadding(
        rowIndex: Int,
        lastRowIndex: Int,
        sectionId: String,
        hasTrailingModules: Bool
    ) -> CGFloat {
        guard rowIndex == lastRowIndex, sectionId != lastSectionId else { return 0 }
        return hasTrailingModules ? Theme.Spacing.s : Theme.Spacing.l
    }

    private func eventRow(for post: Post, isHighlighted: Bool) -> some View {
        EventRowCard(
            post: post,
            tags: mapViewModel.tags,
            isHighlighted: isHighlighted,
            onSelect: onSelectPost
        )
        .padding(.horizontal, Theme.Spacing.l)
        .onAppear {
            prefetchIfNeeded(postId: post.id)
        }
    }

    private func selectSearchQuery(_ query: String) {
        isSearchFocused = false
        listViewModel.selectHubQuery(query)
    }

    private func clearSearchAndFocus() {
        listViewModel.searchQuery = ""
        isSearchFocused = true
    }

    private func prefetchIfNeeded(postId: String) {
        guard prefetchPostIds.contains(postId) else { return }
        listViewModel.loadMore(
            city: mapViewModel.selectedCity,
            tags: mapViewModel.selectedTagsParam,
            dayRange: dayRange
        )
    }

    @ViewBuilder
    private var loadMoreFooter: some View {
        if listViewModel.isLoadingMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Theme.Spacing.l)
        } else if listViewModel.hasLoadMoreFailed {
            ErrorState(message: "Nie udało się pobrać kolejnych wydarzeń") {
                listViewModel.retryLoadMore(
                    city: mapViewModel.selectedCity,
                    tags: mapViewModel.selectedTagsParam,
                    dayRange: dayRange
                )
            }
            .padding(.horizontal, Theme.Spacing.l)
        } else if listViewModel.hasMore {
            Color.clear
                .frame(height: 1)
                .onAppear {
                    listViewModel.loadMore(
                        city: mapViewModel.selectedCity,
                        tags: mapViewModel.selectedTagsParam,
                        dayRange: dayRange
                    )
                }
        }
    }

    private func isVisibleTagSelected(_ id: String) -> Bool {
        guard let filterIds = effectiveFilterTagIds else { return true }
        return filterIds.contains(id)
    }

    private func toggleVisibleTag(_ id: String) {
        let explicitSelected = rawVisibleTags.map(\.id).filter { mapViewModel.isTagSelected($0) }
        if explicitSelected.isEmpty {
            selectComplementVisibleTags(excluding: id)
            return
        }
        if explicitSelected.contains(id), explicitSelected.count <= 1 { return }
        mapViewModel.toggleTag(id)
    }

    private func selectComplementVisibleTags(excluding excludedId: String) {
        let remaining = rawVisibleTags.map(\.id).filter { $0 != excludedId }
        for tagId in remaining {
            mapViewModel.toggleTag(tagId)
        }
    }
}
