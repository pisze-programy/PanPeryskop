import AppTrackingTransparency
import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var authManager: AuthManager
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.region) private var region
    @Binding var pendingStoryId: String?

    @StateObject private var mapViewModel = MapViewModel()
    @StateObject private var tripsViewModel = TripsViewModel()
    @State private var holidaysViewModel = HolidaysViewModel()
    @State private var router = AppRouter()
    @State private var isRequestingConsent = false
    @State private var wasBackgrounded = false
    @ObservedObject private var catalogueStore = CatalogueStore.shared

    var body: some View {
        ZStack(alignment: .bottom) {
            mapTab
                .ignoresSafeArea(.keyboard)
            listTab
            holidaysTab
            profileTab
            bottomOverlay
                .ignoresSafeArea(.keyboard)
            storyViewerOverlay
        }
        .task {
            await handleInitialTask()
        }
        .task {
            await requestTrackingConsent()
        }
        .onChange(of: pendingStoryId) { _, newId in
            handlePendingStoryChange(newId)
        }
        .onChange(of: router.category) { _, newCategory in
            handleCategoryChange(newCategory)
        }
        .onChange(of: catalogueStore.catalogue.version) { _, _ in
            mapViewModel.reloadCities()
            tripsViewModel.reloadCatalogue()
        }
        .onChange(of: catalogueStore.updateSuggested) { _, suggested in
            guard suggested else { return }
            ToastManager.shared.show("Dostępna aktualizacja aplikacji", seconds: 3)
        }
        .onChange(of: scenePhase) { _, phase in
            handleScenePhaseChange(phase)
        }
        .onChange(of: holidaysViewModel.isHolidaysTabEnabled) { _, enabled in
            handleHolidaysEnabledChange(enabled)
        }
        .onChange(of: region.id, initial: true) { _, _ in
            holidaysViewModel.updateRegion(region)
        }
        .sheet(item: $tripsViewModel.selectedEventGroup, onDismiss: {
            tripsViewModel.clearSelectionPublic()
        }) { _ in
            ClusterSheet(viewModel: tripsViewModel)
        }
        .onChange(of: tripsViewModel.selectedEventGroup?.contentId) { _, _ in
            handleSelectedEventGroupChange()
        }
    }

    private var mapTab: some View {
        @Bindable var bindableRouter = router
        return MapScreen(
            mapViewModel: mapViewModel,
            tripsViewModel: tripsViewModel,
            category: router.category,
            isActiveTab: router.activeTab == .map,
            onSelectCity: selectSharedCity,
            showStoryViewer: $bindableRouter.showStoryViewer,
            selectedStoryIndex: $bindableRouter.selectedStoryIndex,
            storyPosts: $bindableRouter.storyPosts
        )
        .environmentObject(authManager)
        .opacity(router.activeTab == .map ? 1 : 0)
        .allowsHitTesting(router.activeTab == .map)
        .trackScreen(mapScreenName, isActive: isMapScreenActive)
    }

    @ViewBuilder
    private var listTab: some View {
        @Bindable var bindableRouter = router
        if router.activeTab == .list {
            EventsListScreen(
                mapViewModel: mapViewModel,
                tripsViewModel: tripsViewModel,
                category: router.category,
                onSelectCity: selectSharedCity,
                isShowingSublist: $bindableRouter.isShowingCityBreakSublist,
                popToRootToken: router.listNavigationResetToken
            )
            .trackScreen(eventsListScreenName, isActive: isListScreenActive)
        }
    }

    private var isHolidaysTabVisible: Bool {
        holidaysViewModel.isHolidaysTabEnabled && region.id == Region.europePoland.id
    }

    @ViewBuilder
    private var holidaysTab: some View {
        if router.activeTab == .holidays && isHolidaysTabVisible {
            HolidaysScreen(
                viewModel: holidaysViewModel,
                resetToken: router.holidaysResetToken
            )
            .trackScreen("holidays", isActive: isHolidaysScreenActive)
        }
    }

    @ViewBuilder
    private var profileTab: some View {
        if router.activeTab == .profile {
            ProfileView()
                .environmentObject(authManager)
                .trackScreen("profile", isActive: isProfileScreenActive)
        }
    }

    @ViewBuilder
    private var bottomOverlay: some View {
        if !router.showStoryViewer {
            ZStack(alignment: .bottom) {
                bottomFadeBar
                bottomControls
            }
        }
    }

    @ViewBuilder
    private var bottomFadeBar: some View {
        if router.activeTab != .map {
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                LinearGradient(
                    colors: [
                        Color(.systemGroupedBackground).opacity(0),
                        Color(.systemGroupedBackground).opacity(0.96),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: 150)
            }
            .ignoresSafeArea(edges: .bottom)
            .allowsHitTesting(false)
        }
    }

    private var bottomControls: some View {
        VStack(spacing: 12) {
            ToastView()
            categoryPill
            AppTabBar(
                activeTab: router.activeTab,
                isHolidaysEnabled: isHolidaysTabVisible,
                onSelect: { router.selectTab($0) }
            )
            .padding(.bottom, 32)
        }
    }

    @ViewBuilder
    private var categoryPill: some View {
        if showsCategoryPill {
            CategoryPill(
                selection: router.category,
                eventsLoading: mapViewModel.isLoading,
                tripsLoading: tripsViewModel.isLoading,
                onSelect: selectCategory
            )
        }
    }

    @ViewBuilder
    private var storyViewerOverlay: some View {
        @Bindable var bindableRouter = router
        if router.showStoryViewer {
            StoryFullScreenView(
                posts: router.storyPosts,
                startIndex: router.selectedStoryIndex,
                isPresented: $bindableRouter.showStoryViewer,
                actions: mapViewModel
            )
            .zIndex(999)
            .transition(.opacity)
            .trackScreen("story")
        }
    }

    private var showsCategoryPill: Bool {
        router.activeTab == .map || (router.activeTab == .list && !router.isShowingCityBreakSublist)
    }

    private func selectCategory(_ category: MapCategory) {
        if category == .trips {
            tripsViewModel.syncCity(mapViewModel.selectedCity)
        }
        router.category = category
    }

    private func selectSharedCity(_ city: City) {
        MetaSignals.content(kind: .city, id: city.id, name: city.name)
        ProductAnalytics.contentOpened(kind: .city, id: city.id, name: city.name)
        mapViewModel.selectCity(city)
        syncTripsCity(city)
        holidaysViewModel.syncCity(city)
    }

    private func syncTripsCity(_ city: City) {
        if router.activeTab == .map, router.category == .trips {
            tripsViewModel.selectCity(city)
            return
        }
        tripsViewModel.syncCity(city)
        guard router.category == .trips else { return }
        tripsViewModel.loadCities()
    }

    private func handleInitialTask() async {
        if tripsViewModel.selectedCity.id != mapViewModel.selectedCity.id {
            tripsViewModel.syncCity(mapViewModel.selectedCity)
            tripsViewModel.loadCities()
        }
        await catalogueStore.refresh()
        await holidaysViewModel.refreshManifestIfNeeded(
            region: region,
            preferredCityId: mapViewModel.selectedCity.id
        )
        await authManager.refreshMe()
        guard let storyId = pendingStoryId else { return }
        pendingStoryId = nil
        await router.openStory(id: storyId, map: mapViewModel)
    }

    private func handleScenePhaseChange(_ phase: ScenePhase) {
        if phase == .background {
            wasBackgrounded = true
            return
        }
        guard phase == .active else { return }
        resumeForegroundScreenIfNeeded()
        holidaysViewModel.refreshTodayCache()
        Task { await catalogueStore.refresh() }
        Task {
            await holidaysViewModel.refreshManifestIfNeeded(
                region: region,
                preferredCityId: mapViewModel.selectedCity.id
            )
        }
        Task { await retryConsentIfNeeded() }
    }

    private func resumeForegroundScreenIfNeeded() {
        guard wasBackgrounded else { return }
        wasBackgrounded = false
        ProductAnalytics.resumeScreen()
    }

    private func handleHolidaysEnabledChange(_ enabled: Bool) {
        guard !enabled, router.activeTab == .holidays else { return }
        router.selectTab(.list)
    }

    private func retryConsentIfNeeded() async {
        guard TrackingConsent.status == .notDetermined else { return }
        await requestTrackingConsent()
    }

    private func requestTrackingConsent() async {
        guard !isRequestingConsent else { return }
        isRequestingConsent = true
        defer { isRequestingConsent = false }
        await MetaSignals.beganAfterConsent()
        ProductAnalytics.trackingAnswered()
    }

    private func handlePendingStoryChange(_ newId: String?) {
        guard let newId else { return }
        pendingStoryId = nil
        Task { await router.openStory(id: newId, map: mapViewModel) }
    }

    private var isRootScreenObscured: Bool {
        router.showStoryViewer || tripsViewModel.selectedEventGroup != nil
    }

    private var isMapScreenActive: Bool {
        router.activeTab == .map && !isRootScreenObscured
    }

    private var isListScreenActive: Bool {
        router.activeTab == .list && !router.isShowingCityBreakSublist && !isRootScreenObscured
    }

    private var isHolidaysScreenActive: Bool {
        router.activeTab == .holidays && isHolidaysTabVisible && !isRootScreenObscured
    }

    private var isProfileScreenActive: Bool {
        router.activeTab == .profile && !isRootScreenObscured
    }

    private var categoryScreenSuffix: String {
        router.category == .trips ? "europe" : "local"
    }

    private var mapScreenName: String {
        "map_\(categoryScreenSuffix)"
    }

    private var eventsListScreenName: String {
        "events_list_\(categoryScreenSuffix)"
    }

    private func handleCategoryChange(_ newCategory: MapCategory) {
        tripsViewModel.clearSelectionPublic()
        guard newCategory == .trips else { return }
        tripsViewModel.syncCity(mapViewModel.selectedCity)
        tripsViewModel.loadCitiesIfNeeded()
    }

    private func handleSelectedEventGroupChange() {
        guard let group = tripsViewModel.selectedEventGroup else {
            tripsViewModel.clearSelectionPublic()
            return
        }
        let kind: ContentKind = group.events.isEmpty ? .city : .event
        let name = group.events.first?.title ?? group.cities.first?.displayName ?? group.contentId
        MetaSignals.content(kind: kind, id: group.contentId, name: name)
        ProductAnalytics.contentOpened(kind: kind, id: group.contentId, name: name)
    }
}
