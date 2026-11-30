import SwiftUI
import CoreLocation

struct EventFlightSection: View {
    let event: TravelEvent
    let origins: [Airport]
    let destinations: [Destination]
    var reachableAirports: Set<String>? = nil
    /// Per destination IATA: carriers with flights around the event day. nil = show all.
    var reachableCarriers: [String: [String]]? = nil
    let onSelectDestination: (Destination) -> Void
    @ObservedObject var planner: TripsEventPlanner
    @ObservedObject var viewModel: TripsViewModel
    let isActive: Bool

    @State private var windows: [String: FlightWindowResponse] = [:]
    @State private var failed: Set<String> = []
    @State private var hidden: Set<String> = []
    @State private var selectedId: String?
    @State private var mode: TransportMode = .flight
    @State private var showsModeSheet = false

    private var allOptions: [FlightOption] {
        let options = reachableDestinations.flatMap { destination -> [FlightOption] in
            let allowed = reachableCarriers?[destination.iata]
            return destination.providers
                .filter { allowed?.contains($0.rawValue) ?? true }
                .sorted { $0.rawValue < $1.rawValue }
                .map { FlightOption(destination: destination, carrier: $0) }
        }
        return options
    }

    private var options: [FlightOption] {
        allOptions.filter { !hidden.contains($0.id) }
    }

    private var selectedOption: FlightOption? {
        guard let selectedId else { return options.first }
        return options.first { $0.id == selectedId } ?? options.first
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            TripsSectionHeader(
                title: mode == .flight ? "Wybierz lot" : "Transport publiczny",
                filterLabel: mode.label,
                onFilter: { showsModeSheet = true }
            )
            .padding(.horizontal, Theme.Spacing.l)
            switch mode {
            case .flight:
                mapRail
                board
            case .bus:
                busSections
            }
        }
        .padding(.top, Theme.Spacing.section)
        .sheet(isPresented: $showsModeSheet) {
            TransportModeSheet(mode: $mode)
        }
        .task(id: loadTrigger) {
            guard isActive else { return }
            guard mode == .flight else { return }
            await loadSelected()
        }
    }

    private var loadTrigger: String { "\(event.id)|\(selectedOption?.id ?? "")|\(isActive)" }

    /// The event day: the latest an outbound bus can leave and the first a
    /// return bus can go.
    private var eventBusDay: Date {
        let day = Date(timeIntervalSince1970: TimeInterval(event.start_ms) / 1000)
        return AppConstants.warsawCalendar.startOfDay(for: day)
    }

    private var busEventIcon: String { event.isRun ? "figure.run" : "sportscourt.fill" }

    /// Outbound: a week back from the event day (event day last).
    private var outboundBusDays: [Date] {
        let calendar = AppConstants.warsawCalendar
        return (0...7).reversed().map { calendar.date(byAdding: .day, value: -$0, to: eventBusDay) ?? eventBusDay }
    }

    /// Return: the event day plus a week (event day first).
    private var returnBusDays: [Date] {
        let calendar = AppConstants.warsawCalendar
        return (0...7).map { calendar.date(byAdding: .day, value: $0, to: eventBusDay) ?? eventBusDay }
    }

    @ViewBuilder
    private var mapRail: some View {
        if let selected = selectedOption {
            VStack(spacing: Theme.Spacing.s) {
                rail(selected: selected)
                AirportAccessRow(
                    airportName: selected.destination.city,
                    airport: CLLocationCoordinate2D(latitude: selected.destination.lat, longitude: selected.destination.lng),
                    centre: CLLocationCoordinate2D(latitude: event.lat, longitude: event.lng)
                )
                .padding(.horizontal, Theme.Spacing.l)
                if options.count > 1 {
                    PageDots(count: options.count, index: railIndex)
                        .padding(.horizontal, Theme.Spacing.l)
                }
            }
        }
    }

    private func rail(selected: FlightOption) -> some View {
        DestinationMapRail(
            origin: origin(for: selected.destination),
            options: options,
            selected: selected,
            onSelect: { option in
                selectedId = option.id
                onSelectDestination(option.destination)
            }
        )
        .padding(.horizontal, Theme.Spacing.l)
    }

    private var railIndex: Int {
        options.firstIndex { $0.id == selectedOption?.id } ?? 0
    }

    @ViewBuilder
    private var board: some View {
        if let option = selectedOption {
            CarrierFlightCard(
                carrier: option.carrier,
                event: event,
                originIata: origin(for: option.destination).iata,
                destinationIata: option.destination.iata,
                window: windows[option.id],
                isFailed: failed.contains(option.id),
                selectedOutbound: $planner.outbound,
                selectedReturn: $planner.returning,
                onRetry: { retry(option) }
            )
        }
    }

    private var busSections: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
            BusDirectionSection(
                fromCity: viewModel.selectedCity.name,
                toCity: event.city,
                days: outboundBusDays,
                eventDay: eventBusDay,
                eventIcon: busEventIcon,
                scrollAnchor: .trailing,
                defaultOffset: -2,
                isActive: isActive
            )
            BusDirectionSection(
                fromCity: event.city,
                toCity: viewModel.selectedCity.name,
                days: returnBusDays,
                eventDay: eventBusDay,
                eventIcon: busEventIcon,
                scrollAnchor: .leading,
                defaultOffset: 1,
                isActive: isActive
            )
        }
    }

    private var reachableDestinations: [Destination] {
        destinations.filter { reachableAirports?.contains($0.iata) ?? true }
    }

    private func origin(for destination: Destination) -> Airport {
        TripsViewModel.origin(for: destination, among: origins)
    }

    private func retry(_ option: FlightOption) {
        Task { await load(option) }
    }

    private func loadSelected() async {
        guard let option = selectedOption else { return }
        await load(option)
    }

    private var isUnpublishedScheduleCandidate: Bool {
        event.scheduleConfirmed == false || event.isBeyondFlightScheduleHint()
    }

    private func load(_ option: FlightOption) async {
        failed.remove(option.id)
        let day = Date(timeIntervalSince1970: TimeInterval(event.start_ms) / 1000)
        let window = await FlightPricesService.shared.flights(
            airline: option.carrier,
            origin: origin(for: option.destination).iata,
            destination: option.destination.iata,
            eventDay: day
        )
        guard !Task.isCancelled else { return }
        guard let window else {
            failed.insert(option.id)
            return
        }
        let hasCells = !window.outbound.isEmpty || !window.returning.isEmpty
        guard hasCells || isUnpublishedScheduleCandidate else {
            hide(option)
            return
        }
        windows[option.id] = window
        applyBestSelection(window)
    }

    private func hide(_ option: FlightOption) {
        hidden.insert(option.id)
        guard selectedId == option.id else { return }
        selectedId = options.first?.id
    }

    private func applyBestSelection(_ window: FlightWindowResponse) {
        guard let best = bestPair(window) else {
            planner.clearFlightSelection()
            return
        }
        planner.outbound = window.outbound.first { $0.date == Self.dayKey(best.outbound.date) }
        planner.returning = window.returning.first { $0.date == Self.dayKey(best.returning.date) }
    }

    private func bestPair(_ window: FlightWindowResponse) -> FlightPair? {
        FlightScoring.findBestFlight(
            outbound: window.outbound.compactMap { $0.cell },
            returning: window.returning.compactMap { $0.cell },
            eventDate: Date(timeIntervalSince1970: TimeInterval(event.start_ms) / 1000)
        )
    }

    private static func dayKey(_ date: Date) -> String {
        AppConstants.isoDayFormatter.string(from: date)
    }
}
