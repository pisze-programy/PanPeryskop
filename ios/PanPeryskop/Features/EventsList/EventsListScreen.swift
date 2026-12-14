import SwiftUI

struct EventsListScreen: View {
    @ObservedObject var mapViewModel: MapViewModel
    @ObservedObject var tripsViewModel: TripsViewModel
    let category: MapCategory
    let onSelectCity: (City) -> Void
    @Binding var isShowingSublist: Bool
    let popToRootToken: Int

    private static let localRangePrefsKey = "events_list_local_range"
    private static let europaRangePrefsKey = "events_list_europa_range"

    @StateObject private var localListViewModel = LocalEventsListViewModel()
    @StateObject private var europaListViewModel = EuropaEventsListViewModel()
    @State private var localDayRange = StoredDayRange.load(
        key: EventsListScreen.localRangePrefsKey,
        maxOffset: LocalEventsListViewModel.maxDayOffset
    )
    @State private var europaDayRange = StoredDayRange.load(
        key: EventsListScreen.europaRangePrefsKey,
        maxOffset: TripsViewModel.maxDayOffset
    )
    @State private var path: [ListRoute] = []
    @State private var showCityList = false
    @State private var showLocalDayList = false
    @State private var showTripsDayList = false
    @State private var showCityBreakDayList = false
    @State private var browserTarget: BrowserTarget?
    @State private var resolvePostTask: Task<Void, Never>?
    @State private var resolvingPostId: String?

    private enum ListRoute: Hashable {
        case cityBreak
    }

    private struct BrowserTarget: Identifiable {
        let id = UUID()
        let url: URL
        let allowAnyHost: Bool
        let postId: String
        let postName: String
    }

    var body: some View {
        NavigationStack(path: $path) {
            rootList
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: ListRoute.self) { route in
                    destinationView(for: route)
                }
        }
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .overlay(alignment: .bottom) {
            resolvingIndicator
        }
        .onAppear {
            syncSublistState()
            syncTripsCityIfNeeded(for: category)
        }
        .onDisappear {
            isShowingSublist = false
            cancelPostResolution()
        }
        .onChange(of: path) { _, _ in
            syncSublistState()
        }
        .onChange(of: category) { _, newCategory in
            handleCategoryChange(newCategory)
        }
        .onChange(of: sharedCity.id) { _, _ in
            cancelPostResolution()
        }
        .onChange(of: popToRootToken) { _, _ in
            popToRoot()
        }
        .sheet(isPresented: $showCityList) {
            CityListView(selectedCity: sharedCity) { city in
                onSelectCity(city)
            }
        }
        .sheet(isPresented: $showLocalDayList) {
            DayListSheet(
                title: "Wybierz zakres",
                offsets: MapViewModel.dayOffsets,
                selectedRange: localDayRange,
                availableDayCounts: localAvailableDayCounts,
                onSelectRange: commitLocalDayRange
            )
        }
        .sheet(isPresented: $showTripsDayList) {
            DayListSheet(
                title: "Wybierz zakres",
                offsets: TripsViewModel.dayOffsets,
                selectedRange: europaDayRange,
                availableDayCounts: europaAvailableDayCounts,
                maxCountedIsoDay: europaListViewModel.maxCountedIsoDay,
                onSelectRange: commitEuropaDayRange
            )
        }
        .sheet(isPresented: $showCityBreakDayList) {
            DayListSheet(
                title: "Wybierz dzień",
                offsets: TripsViewModel.dayOffsets,
                selected: tripsViewModel.selectedDayOffset,
                onSelect: { offset in
                    ProductAnalytics.filterChanged(surface: "city_break_list", filter: "day", value: "\(offset)")
                    tripsViewModel.commitDay(offset)
                }
            )
        }
        .sheet(item: $browserTarget) { target in
            InAppBrowserView(
                url: target.url,
                allowAnyHost: target.allowAnyHost,
                outboundKind: .event,
                outboundId: target.postId,
                outboundName: target.postName,
                onClose: { browserTarget = nil }
            )
            .presentationDetents([.medium, .large])
        }
    }

    @ViewBuilder
    private var rootList: some View {
        switch category {
        case .events:
            LocalEventsListView(
                mapViewModel: mapViewModel,
                listViewModel: localListViewModel,
                dayRange: localDayRange,
                onCityTap: { showCityList = true },
                onDayTap: { showLocalDayList = true },
                onSelectPost: { post, showtime in
                    handleSelectPost(post, showtime: showtime, source: "list", shelfTitle: nil)
                },
                onSelectPostWithSource: handleSelectPost
            )
        case .trips:
            EuropaEventsListView(
                tripsViewModel: tripsViewModel,
                listViewModel: europaListViewModel,
                dayRange: europaDayRange,
                onCityTap: { showCityList = true },
                onDayTap: { showTripsDayList = true },
                onOpenAllCities: { path.append(.cityBreak) }
            )
        }
    }

    @ViewBuilder
    private func destinationView(for route: ListRoute) -> some View {
        switch route {
        case .cityBreak:
            CityBreakListView(
                tripsViewModel: tripsViewModel,
                onCityTap: { showCityList = true },
                onDayTap: { showCityBreakDayList = true },
                onBack: { popToRoot() }
            )
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    private var sharedCity: City {
        category == .trips ? tripsViewModel.selectedCity : mapViewModel.selectedCity
    }

    private var localAvailableDayCounts: [String: Int]? {
        Self.resolvedLocalAvailableDayCounts(
            currentScope: mapViewModel.currentCalendarScope,
            localCounts: localListViewModel.availableDayCounts,
            localHasLoadedScope: localListViewModel.hasLoadedCalendarScope,
            localLoadedScope: localListViewModel.loadedCalendarScope,
            mapCounts: mapViewModel.availableDayCounts,
            mapLoadedScope: mapViewModel.loadedCalendarScope
        )
    }

    static func resolvedLocalAvailableDayCounts(
        currentScope: String,
        localCounts: [String: Int],
        localHasLoadedScope: Bool,
        localLoadedScope: String?,
        mapCounts: [String: Int],
        mapLoadedScope: String?
    ) -> [String: Int]? {
        if localHasLoadedScope && localLoadedScope == currentScope {
            return localCounts
        }
        guard mapLoadedScope == currentScope else { return nil }
        return mapCounts
    }

    private var europaAvailableDayCounts: [String: Int]? {
        Self.resolvedEuropaAvailableDayCounts(
            listCounts: europaListViewModel.availableDayCounts,
            hasLoadedCounts: europaListViewModel.hasLoadedCalendarCounts
        )
    }

    static func resolvedEuropaAvailableDayCounts(
        listCounts: [String: Int],
        hasLoadedCounts: Bool
    ) -> [String: Int]? {
        guard hasLoadedCounts else { return nil }
        return listCounts
    }

    private func commitLocalDayRange(_ range: DayRange) {
        localDayRange = range
        StoredDayRange.save(range, key: Self.localRangePrefsKey)
        ProductAnalytics.filterChanged(
            surface: "events_list_local",
            filter: "day_range",
            value: Self.dayRangeFilterValue(range)
        )
    }

    private func commitEuropaDayRange(_ range: DayRange) {
        europaDayRange = range
        StoredDayRange.save(range, key: Self.europaRangePrefsKey)
        ProductAnalytics.filterChanged(
            surface: "events_list_europe",
            filter: "day_range",
            value: Self.dayRangeFilterValue(range)
        )
    }

    private static func dayRangeFilterValue(_ range: DayRange) -> String {
        if range.isDefaultOpen { return "default" }
        guard let endOffset = range.endOffset else { return "\(range.startOffset)_open" }
        return "\(range.startOffset)_\(endOffset)"
    }

    private func syncSublistState() {
        let showing = !path.isEmpty
        Task { @MainActor in
            isShowingSublist = showing
        }
    }

    private func popToRoot() {
        cancelPostResolution()
        guard !path.isEmpty else { return }
        path.removeAll()
    }

    private func handleCategoryChange(_ newCategory: MapCategory) {
        cancelPostResolution()
        popToRoot()
        isShowingSublist = false
        syncTripsCityIfNeeded(for: newCategory)
    }

    private func syncTripsCityIfNeeded(for activeCategory: MapCategory) {
        guard activeCategory == .trips else { return }
        tripsViewModel.syncCity(mapViewModel.selectedCity)
    }

    @ViewBuilder
    private var resolvingIndicator: some View {
        if resolvingPostId != nil {
            ProgressView()
                .controlSize(.small)
                .padding(.horizontal, Theme.Spacing.m)
                .padding(.vertical, Theme.Spacing.s)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(Theme.Palette.hairline, lineWidth: 0.75))
                .shadow(color: Theme.Palette.shadow, radius: 6, y: 2)
                .padding(.bottom, 108)
                .allowsHitTesting(false)
                .transition(.opacity)
        }
    }

    private func cancelPostResolution() {
        resolvePostTask?.cancel()
        resolvePostTask = nil
        resolvingPostId = nil
    }

    private func handleSelectPost(
        _ post: Post,
        showtime: String?,
        source: String,
        shelfTitle: String?
    ) {
        if resolvingPostId == post.id && resolvePostTask != nil { return }
        cancelPostResolution()
        let livePost = LocalDiscoveryStore.trimmingExpiredShowtimes(post)
        let fallbackName = Self.postDisplayName(livePost)
        if let target = livePost.externalLinkTarget(selectedShowtime: showtime) {
            openExternalTarget(
                target,
                postId: livePost.id,
                postName: fallbackName,
                source: source,
                shelfTitle: shelfTitle
            )
            return
        }
        let targetId = post.id
        resolvingPostId = targetId
        resolvePostTask = Task {
            let resolved = await localListViewModel.resolveFullPost(for: post)
            guard !Task.isCancelled else { return }
            resolvePostTask = nil
            resolvingPostId = nil
            openResolvedPost(
                resolved,
                fallbackId: targetId,
                fallbackName: fallbackName,
                showtime: showtime,
                source: source,
                shelfTitle: shelfTitle
            )
        }
    }

    private func openResolvedPost(
        _ post: Post?,
        fallbackId: String,
        fallbackName: String,
        showtime: String?,
        source: String,
        shelfTitle: String?
    ) {
        guard let post, let target = post.externalLinkTarget(selectedShowtime: showtime) else {
            ToastManager.shared.show("Nie udało się otworzyć wydarzenia", seconds: 2)
            return
        }
        let resolvedId = post.id.isEmpty ? fallbackId : post.id
        let resolvedName = Self.postDisplayName(post, fallback: fallbackName)
        openExternalTarget(
            target,
            postId: resolvedId,
            postName: resolvedName,
            source: source,
            shelfTitle: shelfTitle
        )
    }

    private func openExternalTarget(
        _ target: ExternalLinkTarget,
        postId: String,
        postName: String,
        source: String,
        shelfTitle: String?
    ) {
        let extra = Self.eventAnalyticsExtra(source: source, shelfTitle: shelfTitle)
        ProductAnalytics.contentOpened(kind: .event, id: postId, name: postName, extra: extra)
        switch target {
        case .inApp(let url, let allowAnyHost):
            ProductAnalytics.outbound(url: url, name: postName, id: postId, kind: .event, extra: extra)
            browserTarget = BrowserTarget(
                url: url,
                allowAnyHost: allowAnyHost,
                postId: postId,
                postName: postName
            )
        case .systemSafari(let url):
            MetaSignals.outbound(url: url)
            ProductAnalytics.outbound(url: url, name: postName, id: postId, kind: .event, extra: extra)
            UIApplication.shared.open(url)
        }
    }

    private static func postDisplayName(_ post: Post, fallback: String? = nil) -> String {
        let raw = post.isRestaurant ? post.restaurantInfo.name : post.eventInfo.title
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        if let fallback, !fallback.isEmpty { return fallback }
        return post.id
    }

    private static func eventAnalyticsExtra(source: String, shelfTitle: String?) -> [String: String] {
        var extra = ["surface": "events_list_local", "source": source]
        if let shelfTitle, !shelfTitle.isEmpty {
            extra["shelf"] = shelfTitle
        }
        return extra
    }
}
