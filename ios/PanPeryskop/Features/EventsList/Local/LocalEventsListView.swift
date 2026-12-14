import SwiftUI

struct LocalEventsListView: View {
    @ObservedObject var mapViewModel: MapViewModel
    @ObservedObject var listViewModel: LocalEventsListViewModel
    var dayRange: DayRange = .defaultOpen
    let onCityTap: () -> Void
    let onDayTap: () -> Void
    let onSelectPost: (Post, String?) -> Void
    var onSelectPostWithSource: ((Post, String?, String, String?) -> Void)? = nil

    @FocusState private var isSearchFocused: Bool

    private static let bottomContentInset: CGFloat = 170

    private var effectiveFilterTagIds: Set<String>? {
        LocalEventsListViewModel.effectiveFilterTagIds(
            mapViewModel.selectedTagsParam,
            visibleTagIds: listViewModel.visibleTagIdSet
        )
    }

    private var scopeKey: String {
        let endKey = dayRange.endOffset.map(String.init) ?? "open"
        return "\(mapViewModel.selectedCity.id)|\(dayRange.startOffset)|\(endKey)"
    }

    private var lastSectionId: String? {
        listViewModel.sections.last?.id
    }

    var body: some View {
        VStack(spacing: 0) {
            filterSearchBar
            activeFeedContent
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .onAppear {
            listViewModel.syncTagCatalog(mapViewModel.tags)
            listViewModel.loadIfNeeded(
                city: mapViewModel.selectedCity,
                tags: mapViewModel.selectedTagsParam,
                dayRange: dayRange,
                visibleTags: listViewModel.rawVisibleTags
            )
        }
        .onChange(of: scopeKey) { _, _ in
            listViewModel.loadIfNeeded(
                city: mapViewModel.selectedCity,
                tags: mapViewModel.selectedTagsParam,
                dayRange: dayRange,
                visibleTags: listViewModel.rawVisibleTags
            )
        }
        .onChange(of: mapViewModel.tags) { _, newTags in
            listViewModel.syncTagCatalog(newTags)
            listViewModel.syncTags(effectiveFilterTagIds, visibleTags: listViewModel.rawVisibleTags)
        }
        .onChange(of: mapViewModel.selectedTagsParam) { _, _ in
            listViewModel.syncTags(effectiveFilterTagIds, visibleTags: listViewModel.rawVisibleTags)
        }
    }

    private var filterSearchBar: some View {
        LocalFilterSearchBar(
            dayRange: dayRange,
            cityName: mapViewModel.selectedCity.name,
            visibleTags: listViewModel.visibleTags,
            tagCounts: listViewModel.tagCounts,
            isTagSelected: isVisibleTagSelected,
            isSearchPresented: listViewModel.isSearchPresented,
            query: $listViewModel.searchQuery,
            isSearchFocused: $isSearchFocused,
            onDayTap: onDayTap,
            onCityTap: onCityTap,
            onToggleTag: toggleVisibleTag,
            onOpenSearch: openSearchMode,
            onCancelSearch: dismissSearchMode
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
            visibleTags: listViewModel.rawVisibleTags,
            tagLabelById: listViewModel.tagLabelById,
            visibleTagIdSet: listViewModel.visibleTagIdSet,
            compactDateByPostId: listViewModel.searchResultDateLabels,
            filterTagIds: effectiveFilterTagIds,
            dayRange: dayRange,
            inFilterCount: listViewModel.inFilterSearchCount,
            outsideFilterCount: listViewModel.outsideFilterSearchCount,
            ignoreFiltersInSearch: listViewModel.ignoreFiltersInSearch,
            isLoadingSearchIndex: listViewModel.isLoadingSearchIndex,
            isSearchDebouncing: listViewModel.isSearchDebouncing,
            searchError: listViewModel.searchError,
            bottomContentInset: Self.bottomContentInset,
            onSelectPost: { post, showtime in
                selectPost(post, showtime: showtime, source: "search_result", shelfTitle: nil)
            },
            onSelectQuery: selectSearchQuery,
            onShowAll: enableSearchFilterOverride,
            onRestoreFilter: disableSearchFilterOverride,
            onClearSearch: clearSearchAndFocus,
            onRetryIndex: listViewModel.retrySearchIndex,
            onSelectHubPost: { post, shelfTitle in
                selectPost(post, showtime: nil, source: "search_hub", shelfTitle: shelfTitle)
            }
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
                visibleTags: listViewModel.rawVisibleTags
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
                    visibleTags: listViewModel.rawVisibleTags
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
        let finalSectionId = lastSectionId
        let highlightedIDs = listViewModel.highlightedIDs
        let tagLabelById = listViewModel.tagLabelById
        let visibleTagIdSet = listViewModel.visibleTagIdSet
        ForEach(listViewModel.sections) { section in
            daySectionView(
                section,
                isLastSection: section.id == finalSectionId,
                highlightedIDs: highlightedIDs,
                tagLabelById: tagLabelById,
                visibleTagIdSet: visibleTagIdSet
            )
            trailingModulesBlock(section.trailingModules)
        }
        loadMoreFooter
    }

    private func daySectionView(
        _ section: LocalDaySection,
        isLastSection: Bool,
        highlightedIDs: Set<String>,
        tagLabelById: [String: String],
        visibleTagIdSet: Set<String>
    ) -> some View {
        let lastPostId = section.posts.last?.id
        let hasTrailingModules = !section.trailingModules.isEmpty
        return Section {
            ForEach(section.items) { item in
                sectionItemView(
                    item,
                    lastPostId: lastPostId,
                    isLastSection: isLastSection,
                    hasTrailingModules: hasTrailingModules,
                    highlightedIDs: highlightedIDs,
                    tagLabelById: tagLabelById,
                    visibleTagIdSet: visibleTagIdSet
                )
            }
        } header: {
            StickyDayHeaderView(title: section.title)
        }
    }

    @ViewBuilder
    private func sectionItemView(
        _ item: LocalSectionItem,
        lastPostId: String?,
        isLastSection: Bool,
        hasTrailingModules: Bool,
        highlightedIDs: Set<String>,
        tagLabelById: [String: String],
        visibleTagIdSet: Set<String>
    ) -> some View {
        switch item {
        case .event(let post):
            eventRow(
                for: post,
                isHighlighted: highlightedIDs.contains(post.id),
                tagLabelById: tagLabelById,
                visibleTagIdSet: visibleTagIdSet
            )
            .padding(.bottom, interSectionBottomPadding(
                postId: post.id,
                lastPostId: lastPostId,
                isLastSection: isLastSection,
                hasTrailingModules: hasTrailingModules
            ))
        case .module(let module):
            discoveryModuleView(module, isInline: true)
        }
    }

    @ViewBuilder
    private func trailingModulesBlock(_ modules: [ResolvedDiscoveryModule]) -> some View {
        if !modules.isEmpty {
            ForEach(modules) { module in
                discoveryModuleView(module, isInline: false)
            }
        }
    }

    @ViewBuilder
    private func discoveryModuleView(_ module: ResolvedDiscoveryModule, isInline: Bool) -> some View {
        switch module {
        case .shelf(_, let title, let posts):
            DiscoveryShelfView(title: title, posts: posts) { post in
                selectPost(post, showtime: nil, source: "shelf", shelfTitle: title)
            }
            .equatable()
            .padding(.top, isInline ? Theme.Spacing.m : Theme.Spacing.xs)
        case .banner(_, let post, let badgeLabel, let badgeSymbol, let badgeKind):
            DiscoveryBannerView(
                post: post,
                badgeLabel: badgeLabel,
                badgeSymbol: badgeSymbol,
                badgeKind: badgeKind
            ) {
                selectPost(post, showtime: nil, source: "banner", shelfTitle: badgeLabel)
            }
            .equatable()
            .padding(.bottom, isInline ? 0 : Theme.Spacing.s)
        }
    }

    private func interSectionBottomPadding(
        postId: String,
        lastPostId: String?,
        isLastSection: Bool,
        hasTrailingModules: Bool
    ) -> CGFloat {
        guard !isLastSection, postId == lastPostId else { return 0 }
        return hasTrailingModules ? Theme.Spacing.s : Theme.Spacing.l
    }

    private func eventRow(
        for post: Post,
        isHighlighted: Bool,
        tagLabelById: [String: String],
        visibleTagIdSet: Set<String>
    ) -> some View {
        EventRowCard(
            post: post,
            tags: mapViewModel.tags,
            isHighlighted: isHighlighted,
            tagLabelById: tagLabelById,
            visibleTagIdSet: visibleTagIdSet,
            onSelect: { post, showtime in
                selectPost(post, showtime: showtime, source: "list", shelfTitle: nil)
            }
        )
        .equatable()
        .padding(.horizontal, Theme.Spacing.l)
        .onAppear {
            prefetchIfNeeded(postId: post.id)
        }
    }

    private func selectPost(_ post: Post, showtime: String?, source: String, shelfTitle: String?) {
        if let onSelectPostWithSource {
            onSelectPostWithSource(post, showtime, source, shelfTitle)
            return
        }
        onSelectPost(post, showtime)
    }

    private func openSearchMode() {
        guard !listViewModel.isSearchPresented else { return }
        listViewModel.openSearch()
        ProductAnalytics.filterChanged(surface: "events_list_local", filter: "search_mode", value: "open")
        ProductAnalytics.screen("events_list_local_search")
    }

    private func dismissSearchMode() {
        guard listViewModel.isSearchPresented else { return }
        listViewModel.dismissSearch()
        ProductAnalytics.filterChanged(surface: "events_list_local", filter: "search_mode", value: "close")
        ProductAnalytics.screen("events_list_local")
    }

    private func enableSearchFilterOverride() {
        guard !listViewModel.ignoreFiltersInSearch else { return }
        listViewModel.setIgnoreFiltersInSearch(true)
        ProductAnalytics.filterChanged(surface: "events_list_local_search", filter: "ignore_filters", value: "true")
    }

    private func disableSearchFilterOverride() {
        guard listViewModel.ignoreFiltersInSearch else { return }
        listViewModel.setIgnoreFiltersInSearch(false)
        ProductAnalytics.filterChanged(surface: "events_list_local_search", filter: "ignore_filters", value: "false")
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
        guard listViewModel.prefetchPostIds.contains(postId) else { return }
        requestLoadMore()
    }

    private func requestLoadMore() {
        listViewModel.loadMore(
            city: mapViewModel.selectedCity,
            tags: mapViewModel.selectedTagsParam,
            dayRange: dayRange
        )
    }

    private var loadMoreFooter: some View {
        LocalLoadMoreFooterView(
            state: listViewModel.loadMoreState,
            onLoadMore: requestLoadMore,
            onRetry: {
                listViewModel.retryLoadMore(
                    city: mapViewModel.selectedCity,
                    tags: mapViewModel.selectedTagsParam,
                    dayRange: dayRange
                )
            }
        )
    }

    private func isVisibleTagSelected(_ id: String) -> Bool {
        guard let filterIds = effectiveFilterTagIds else { return true }
        return filterIds.contains(id)
    }

    private func toggleVisibleTag(_ id: String) {
        let explicitSelected = listViewModel.rawVisibleTags.map(\.id).filter { mapViewModel.isTagSelected($0) }
        if explicitSelected.isEmpty {
            ProductAnalytics.filterChanged(surface: "events_list_local", filter: "tag", value: id)
            selectComplementVisibleTags(excluding: id)
            return
        }
        if explicitSelected.contains(id), explicitSelected.count <= 1 { return }
        ProductAnalytics.filterChanged(surface: "events_list_local", filter: "tag", value: id)
        mapViewModel.toggleTag(id)
    }

    private func selectComplementVisibleTags(excluding excludedId: String) {
        var next = Set(listViewModel.rawVisibleTags.map(\.id).filter { $0 != excludedId })
        if mapViewModel.isTagSelected(LocalEventsListViewModel.restaurantTagId) {
            next.insert(LocalEventsListViewModel.restaurantTagId)
        }
        mapViewModel.setSelectedTags(next)
    }
}
