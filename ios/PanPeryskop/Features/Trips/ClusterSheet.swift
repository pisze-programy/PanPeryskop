import SwiftUI
import CoreLocation
enum BrowserAccess {
    case restricted
    case open
}

struct BrowserItem: Identifiable {
    let id = UUID()
    let url: URL
    let access: BrowserAccess
}

private struct MapPickerRequest: Identifiable {
    let id = UUID()
    let coordinate: CLLocationCoordinate2D
    let title: String
}

struct ClusterSheet: View {
    @ObservedObject var viewModel: TripsViewModel
    @State private var activeIndex: Int? = 0
    @State private var detent: PresentationDetent = .medium
    @State private var expanded: PlacesExpansion?
    @State private var browserItem: BrowserItem?
    @State private var mapPicker: MapPickerRequest?
    @State private var pageWidth: CGFloat = defaultPageWidth
    @State private var scrollTopToken = 0
    @State private var lastTrackedContentId: String?

    private static let defaultPageWidth: CGFloat = 400
    private static let warmupDelayMilliseconds = 600

    private var events: [TravelEvent] { viewModel.selectedEventGroup?.events ?? [] }

    private enum ClusterPage: Identifiable {
        case event(TravelEvent)
        case city(TravelCity)

        var id: String {
            switch self {
            case .event(let event): return "event:\(event.id)"
            case .city(let city): return "city:\(city.id)"
            }
        }

        var screenName: String {
            switch self {
            case .event: return "event"
            case .city: return "city"
            }
        }

        var contentKind: ContentKind {
            switch self {
            case .event: return .event
            case .city: return .city
            }
        }

        var contentId: String {
            switch self {
            case .event(let event): return event.id
            case .city(let city): return city.id
            }
        }

        var contentName: String {
            switch self {
            case .event(let event): return event.title
            case .city(let city): return city.displayName
            }
        }
    }

    private var pages: [ClusterPage] {
        let group = viewModel.selectedEventGroup
        return (group?.events ?? []).map(ClusterPage.event) + (group?.cities ?? []).map(ClusterPage.city)
    }

    private var currentEvent: TravelEvent? {
        let index = activeIndex ?? 0
        return events.indices.contains(index) ? events[index] : events.first
    }

    var body: some View {
        SheetShell(detent: $detent) {
            pager
        }
        .task {
            try? await Task.sleep(for: .milliseconds(Self.warmupDelayMilliseconds))
            WebKitWarmup.warm()
        }
        .sheet(item: $expanded) { expansion in
            PlacesListSheet(
                kind: expansion.kind,
                eventCoordinate: currentCoordinate,
                eventDay: currentEvent?.isoDay ?? "",
                seed: expansion.seed,
                onClose: { expanded = nil }
            )
            .trackScreen("places")
        }
        .sheet(item: $browserItem) { item in
            InAppBrowserView(
                url: item.url,
                allowAnyHost: item.access == .open,
                onClose: { browserItem = nil }
            )
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $mapPicker) { request in
            MapAppPickerSheet(coordinate: request.coordinate, title: request.title)
        }
        .onAppear {
            trackActivePage(includeContent: false)
        }
        .onChange(of: viewModel.selectedEventGroup?.contentId) { _, _ in
            activeIndex = 0
            expanded = nil
            detent = .medium
            trackActivePage(includeContent: false)
        }
        .onChange(of: activeIndex) { _, _ in
            trackActivePage(includeContent: true)
        }
    }

    private var currentPage: ClusterPage? {
        let index = activeIndex ?? 0
        return pages.indices.contains(index) ? pages[index] : pages.first
    }

    private func trackActivePage(includeContent: Bool) {
        guard let page = currentPage else { return }
        guard page.contentId != lastTrackedContentId else { return }
        lastTrackedContentId = page.contentId
        ProductAnalytics.screen(page.screenName)
        guard includeContent else { return }
        MetaSignals.content(kind: page.contentKind, id: page.contentId, name: page.contentName)
        ProductAnalytics.contentOpened(
            kind: page.contentKind,
            id: page.contentId,
            name: page.contentName,
            extra: ["surface": "cluster_sheet"]
        )
    }

    private var currentCoordinate: CLLocationCoordinate2D {
        guard let event = currentEvent else { return CLLocationCoordinate2D(latitude: 0, longitude: 0) }
        return CLLocationCoordinate2D(latitude: event.lat, longitude: event.lng)
    }

    private var pager: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                ForEach(Array(pages.enumerated()), id: \.element.id) { index, page in
                    pageView(page, index: index)
                        .frame(width: pageWidth)
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $activeIndex)
        .scrollDisabled(pages.count <= 1)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { _, width in
            guard width > 0 else { return }
            pageWidth = width
        }
    }

    @ViewBuilder
    private func pageView(_ page: ClusterPage, index: Int) -> some View {
        switch page {
        case .event(let event):
            ClusterEventPage(
                event: event,
                origins: viewModel.originAirports,
                viewModel: viewModel,
                isActive: (activeIndex ?? 0) == index,
                dotsCount: pages.count,
                dotsIndex: index,
                scrollTopToken: scrollTopToken,
                onTapHeader: { scrollTopToken += 1 },
                onOpenURL: openBrowser,
                onOpenMap: { coordinate, title in
                    mapPicker = MapPickerRequest(coordinate: coordinate, title: title)
                },
                onExpand: expandPlaces
            )
        case .city(let city):
            CityBreakPage(
                viewModel: viewModel,
                city: city,
                dotsCount: pages.count,
                dotsIndex: index,
                scrollTopToken: scrollTopToken,
                onTapHeader: { scrollTopToken += 1 }
            )
        }
    }

    private func expandPlaces(_ expansion: PlacesExpansion) {
        expanded = expansion
    }

    private func openBrowser(_ url: URL, access: BrowserAccess) {
        guard isAllowedInApp(url, access: access) else {
            openExternally(url)
            return
        }
        browserItem = BrowserItem(url: url, access: access)
        detent = .large
    }

    private func isAllowedInApp(_ url: URL, access: BrowserAccess) -> Bool {
        let scheme = url.scheme?.lowercased()
        guard scheme == "http" || scheme == "https" else { return false }
        if access == .open { return true }
        guard let host = url.host else { return false }
        return AllowedWebDomains.isAllowed(host)
    }

    private func openExternally(_ url: URL) {
        MetaSignals.outbound(url: url)
        ProductAnalytics.outbound(
            url: url,
            name: currentPage?.contentName,
            id: currentPage?.contentId,
            kind: currentPage?.contentKind,
            extra: ["surface": "cluster_sheet"]
        )
        UIApplication.shared.open(url)
    }
}

struct ClusterEventPage: View {
    let event: TravelEvent
    let origins: [Airport]
    @ObservedObject var viewModel: TripsViewModel
    let isActive: Bool
    let dotsCount: Int
    let dotsIndex: Int
    let scrollTopToken: Int
    let onTapHeader: () -> Void
    let onOpenURL: (URL, BrowserAccess) -> Void
    let onOpenMap: (CLLocationCoordinate2D, String) -> Void
    let onExpand: (PlacesExpansion) -> Void
    @StateObject private var planner = TripsEventPlanner()

    private static let topId = "trips-page-top"

    private var destinations: [Destination] { viewModel.nearbyDestinations(for: event) }
    private var reachableAirports: Set<String>? { event.reachableAirports.map(Set.init) }

    private func isReachable(_ iata: String) -> Bool { reachableAirports?.contains(iata) ?? true }

    private var destination: Destination? {
        if let selected = planner.destination, destinations.contains(where: { $0.iata == selected.iata }) { return selected }
        return destinations.first(where: { isReachable($0.iata) }) ?? destinations.first
    }

    private var airportCoordinate: CLLocationCoordinate2D? {
        destination.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                LazyVStack(spacing: 0) {
                    Color.clear
                        .frame(height: 0)
                        .id(Self.topId)
                    ForEach(TripsSheetSection.sections(for: event)) { section in
                        sectionView(section)
                    }
                    PartnerBannerSection(
                        banners: PartnerBanner.travel,
                        carRental: CarRentalContext(
                            iata: destination?.iata ?? "",
                            from: planner.outbound?.date,
                            to: planner.returning?.date
                        ),
                        luggage: LuggageContext(
                            city: event.city,
                            iata: destination?.iata,
                            preferAirport: true,
                            from: planner.outbound?.date,
                            to: planner.returning?.date
                        )
                    ) { url in
                        onOpenURL(url, .open)
                    }
                    priceFooter
                }
                .padding(.bottom, Theme.Spacing.xl)
            }
            .scrollBounceBehavior(.basedOnSize)
            .safeAreaInset(edge: .top, spacing: 0) {
                TripsGamestrip(
                    event: event,
                    dotsCount: dotsCount,
                    dotsIndex: dotsIndex,
                    onTap: { onTapHeader() }
                )
            }
            .onChange(of: scrollTopToken) { _, _ in
                guard isActive else { return }
                withAnimation(AppConstants.springStandard) {
                    proxy.scrollTo(Self.topId, anchor: .top)
                }
            }
        }
    }

    @ViewBuilder
    private func sectionView(_ section: TripsSheetSection) -> some View {
        switch section {
        case .hero:
            heroDetails
        case .flights:
            flightsSection
        case .nearby:
            CityNearbySection(
                cities: viewModel.nearbyCities(for: event),
                from: CLLocationCoordinate2D(latitude: event.lat, longitude: event.lng)
            ) { other in
                viewModel.selectGroup(posts: [], cities: [other])
            }
            .padding(.top, Theme.Spacing.section)
        case .stays:
            StaysSection(
                event: event,
                airportCoordinate: airportCoordinate,
                checkin: planner.outbound?.date,
                checkout: planner.returning?.date
            )
        case .attractions:
            PlacesSection(
                kind: .attraction,
                event: event,
                onOpenURL: { onOpenURL($0, .restricted) },
                onExpand: onExpand
            )
        }
    }

    private var priceFooter: some View {
        TripsSectionFooter(text: "Ceny są orientacyjne i mogą się zmienić u dostawcy", showsPriceInfo: true)
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.section)
    }

    @ViewBuilder
    private var flightsSection: some View {
        if destinations.isEmpty {
            noAirportHint
        } else {
            EventFlightSection(
                event: event,
                origins: origins,
                destinations: destinations,
                reachableAirports: reachableAirports,
                reachableCarriers: event.reachableCarriers,
                onSelectDestination: { planner.destination = $0 },
                planner: planner,
                viewModel: viewModel,
                isActive: isActive
            )
        }
    }

    private var heroDetails: some View {
        TripsEventDetail(event: event, onOpenURL: onOpenURL, onOpenMap: onOpenMap)
    }

    private var noAirportHint: some View {
        HStack(spacing: Self.emptyHintSpacing) {
            Image(systemName: "airplane.slash")
            Text("Brak lotniska w zasięgu \(Self.nearbyRadiusKilometers) km")
                .font(.caption)
                .foregroundColor(.secondary)
        }
        .padding(.vertical, Theme.Spacing.xl)
    }

    private static let emptyHintSpacing: CGFloat = 6
    private static let metersPerKilometer = 1000.0
    private static let nearbyRadiusKilometers = Int(AppConstants.nearbyAirportRadiusMeters / metersPerKilometer)
}
