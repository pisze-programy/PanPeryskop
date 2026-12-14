import SwiftUI
import CoreLocation
struct CityFlightSheet: View {
    @ObservedObject var viewModel: TripsViewModel
    let city: TravelCity
    @Binding var outbound: FlightWindowCell?
    @Binding var returning: FlightWindowCell?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.region) private var region
    @State private var detent: PresentationDetent = .large
    @State private var selectedOptionId: String?
    @State private var outboundMonth: Date
    @State private var returningMonth: Date
    @State private var outboundWindow: FlightWindowResponse?
    @State private var returningWindow: FlightWindowResponse?
    @State private var outboundFailed = false
    @State private var returningFailed = false
    @State private var outboundLoading = true
    @State private var returningLoading = true

    private static let windowMonths = AppConstants.flightScheduleWindowMonths
    private static let returningAnchor = "returning-calendar"

    init(
        viewModel: TripsViewModel,
        city: TravelCity,
        outbound: Binding<FlightWindowCell?>,
        returning: Binding<FlightWindowCell?>
    ) {
        self.viewModel = viewModel
        self.city = city
        self._outbound = outbound
        self._returning = returning
        let anchor = max(Date(), viewModel.anchorDate)
        let start = min(FlightPickerRules.openingMonth(now: anchor), Self.maxMonthDate)
        self._outboundMonth = State(initialValue: start)
        self._returningMonth = State(initialValue: start)
    }

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                ScrollViewReader { proxy in
                    ScrollView(showsIndicators: false) {
                        VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                            railSection
                            outboundCalendar
                            returningCalendar
                                .id(Self.returningAnchor)
                        }
                        .padding(.top, Theme.Spacing.m)
                        .padding(.bottom, Theme.Spacing.xl)
                    }
                    .onChange(of: outbound?.date) { _, date in
                        guard date != nil else { return }
                        withAnimation(AppConstants.springStandard) {
                            proxy.scrollTo(Self.returningAnchor, anchor: .top)
                        }
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { buyBar }
                .navigationTitle("Wybierz terminy")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anuluj") { dismiss() }
                    }
                }
            }
        }
        .task(id: outboundLoadKey) { await loadOutbound() }
        .task(id: returningLoadKey) { await loadReturning() }
        .trackScreen("city_flights")
    }
    private var options: [FlightOption] {
        let wanted = Set(city.airports)
        return viewModel.destinations
            .filter { wanted.contains($0.iata) }
            .sorted { distanceKm($0) < distanceKm($1) }
            .flatMap { destination in
                destination.providers
                    .sorted { $0.rawValue < $1.rawValue }
                    .map { FlightOption(destination: destination, carrier: $0) }
            }
    }

    private func distanceKm(_ destination: Destination) -> Double {
        CLLocation(latitude: destination.lat, longitude: destination.lng)
            .distance(from: CLLocation(latitude: city.lat, longitude: city.lng))
    }

    private var selectedOption: FlightOption? {
        options.first { $0.id == selectedOptionId } ?? options.first
    }

    private func origin(for option: FlightOption) -> Airport {
        let catalogue = CatalogueStore.shared.catalogue
        return viewModel.originAirports.first { airport in
            catalogue.destinations[airport.iata]?.contains {
                $0.iata == option.destination.iata && $0.providers.contains(option.carrier)
            } ?? false
        } ?? TripsViewModel.origin(for: option.destination, among: viewModel.originAirports, catalogue: catalogue)
    }
    private var outboundStation: FlightStation? {
        outboundWindow?.outboundStation ?? returningWindow?.outboundStation
    }

    private var returningStation: FlightStation? {
        returningWindow?.returningStation ?? outboundWindow?.returningStation
    }

    private var realOrigin: Airport? {
        guard let option = selectedOption else { return nil }
        let resolved = origin(for: option)
        guard let iata = outboundStation?.from else { return resolved }
        return viewModel.originAirports.first { $0.iata == iata } ?? resolved
    }

    private func legTitle(_ from: String, _ to: String) -> String {
        "\(from) → \(to)"
    }

    private var maxMonth: Date { Self.maxMonthDate }

    private static var maxMonthDate: Date {
        let calendar = AppConstants.warsawCalendar
        return calendar.date(byAdding: .month, value: windowMonths, to: FlightPickerRules.monthStart(Date())) ?? Date()
    }

    private var outboundLoadKey: String {
        "\(selectedOption?.id ?? "")|out|\(FlightPricesService.monthKey(outboundMonth))"
    }

    private var returningLoadKey: String {
        "\(selectedOption?.id ?? "")|ret|\(FlightPricesService.monthKey(returningMonth))"
    }

    private func loadOutbound() async {
        guard let option = selectedOption else { return }
        outboundFailed = false
        outboundLoading = true
        async let loaded = FlightPricesService.shared.month(
            airline: option.carrier,
            origin: origin(for: option).iata,
            destination: option.destination.iata,
            month: outboundMonth
        )
        await holdSkeleton()
        let result = await loaded
        guard !Task.isCancelled else { return }
        outboundLoading = false
        guard let result else {
            outboundFailed = true
            return
        }
        outboundWindow = result
    }

    private func loadReturning() async {
        guard let option = selectedOption else { return }
        returningFailed = false
        returningLoading = true
        async let loaded = FlightPricesService.shared.month(
            airline: option.carrier,
            origin: origin(for: option).iata,
            destination: option.destination.iata,
            month: returningMonth
        )
        await holdSkeleton()
        let result = await loaded
        guard !Task.isCancelled else { return }
        returningLoading = false
        guard let result else {
            returningFailed = true
            return
        }
        returningWindow = result
    }

    /// A cached month answers at once, and the skeleton would flash for a few
    /// frames. Hold it for a fixed beat so every month change reads the same.
    private func holdSkeleton() async {
        try? await Task.sleep(for: .seconds(Self.skeletonHold))
    }

    private static let skeletonHold: Double = 1.0


    private var railSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            TripsSectionHeader(title: "Lotnisko")
                .padding(.horizontal, Theme.Spacing.l)
            if let selected = selectedOption, let origin = realOrigin {
                railContent(selected: selected, origin: origin)
            }
        }
    }

    @ViewBuilder
    private func railContent(selected: FlightOption, origin: Airport) -> some View {
        DestinationMapRail(
            origin: origin,
            options: options,
            selected: selected,
            onSelect: selectOption
        )
        .padding(.horizontal, Theme.Spacing.l)
        airportCaption(selected)
        if options.count > 1 {
            PageDots(count: options.count, index: selectedIndex)
                .padding(.horizontal, Theme.Spacing.l)
        }
    }

    private func selectOption(_ option: FlightOption) {
        guard selectedOption?.id != option.id else { return }
        ProductAnalytics.filterChanged(surface: "city_flights", filter: "flight_option", value: option.id)
        selectedOptionId = option.id
        outbound = nil
        returning = nil
        outboundWindow = nil
        returningWindow = nil
        outboundFailed = false
        returningFailed = false
    }

    private var selectedIndex: Int {
        options.firstIndex { $0.id == selectedOption?.id } ?? 0
    }

    private func airportCaption(_ option: FlightOption) -> some View {
        AirportAccessRow(
            airportName: option.destination.city,
            airport: CLLocationCoordinate2D(latitude: option.destination.lat, longitude: option.destination.lng),
            centre: CLLocationCoordinate2D(latitude: city.lat, longitude: city.lng)
        )
        .padding(.horizontal, Theme.Spacing.l)
    }

    @ViewBuilder
    private var outboundCalendar: some View {
        if let option = selectedOption {
            calendar(
                title: "Wylot",
                route: legTitle(outboundStation?.from ?? origin(for: option).iata, outboundStation?.to ?? option.destination.iata),
                cells: outboundWindow?.outbound ?? [],
                month: $outboundMonth,
                selected: Binding(
                    get: { outbound },
                    set: { picked in
                        outbound = picked
                        clearInvalidReturn()
                        moveReturningMonthIfNeeded()
                    }
                ),
                disabledThrough: nil,
                failed: outboundFailed,
                isLoading: outboundLoading,
                onRetry: { await loadOutbound() }
            )
        }
    }

    @ViewBuilder
    private var returningCalendar: some View {
        if outbound == nil {
            noOutboundHint
        } else if let option = selectedOption {
            calendar(
                title: "Powrót",
                route: legTitle(returningStation?.from ?? option.destination.iata, returningStation?.to ?? origin(for: option).iata),
                cells: returningWindow?.returning ?? [],
                month: $returningMonth,
                selected: $returning,
                disabledThrough: outbound?.date,
                disabledAfter: latestReturn,
                failed: returningFailed,
                isLoading: returningLoading,
                onRetry: { await loadReturning() }
            )
        }
    }

    private var noOutboundHint: some View {
        Text("Najpierw wybierz dzień wylotu")
            .font(.footnote)
            .foregroundColor(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Theme.Spacing.l)
    }

    private var latestReturn: String? {
        guard let outbound = outbound?.date else { return nil }
        return FlightPickerRules.latestReturn(after: outbound, maxNights: AppConstants.cityBreakMaxNights)
    }

    private func calendar(
        title: String,
        route: String,
        cells: [FlightWindowCell],
        month: Binding<Date>,
        selected: Binding<FlightWindowCell?>,
        disabledThrough: String?,
        disabledAfter: String? = nil,
        failed: Bool,
        isLoading: Bool,
        onRetry: @escaping () async -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            if failed {
                ErrorState(message: "Nie udało się pobrać lotów") {
                    Task { await onRetry() }
                }
                .padding(.horizontal, Theme.Spacing.l)
            } else {
                FlightMonthCalendar(
                    title: title,
                    route: route,
                    cells: cells,
                    month: month.wrappedValue,
                    minMonth: Date(),
                    maxMonth: maxMonth,
                    selected: selected,
                    disabledThrough: disabledThrough,
                    disabledAfter: disabledAfter,
                    isLoading: isLoading,
                    onMonthChange: { month.wrappedValue = $0 }
                )
                unpublishedNotice(month: month.wrappedValue, cells: cells, isLoading: isLoading)
            }
        }
    }

    @ViewBuilder
    private func unpublishedNotice(month: Date, cells: [FlightWindowCell], isLoading: Bool) -> some View {
        if !isLoading, !cells.contains(where: { $0.price != nil }), isUnreleasedMonth(month) {
            FlightSchedulePendingView()
                .padding(.horizontal, Theme.Spacing.l)
        }
    }

    private func isUnreleasedMonth(_ month: Date) -> Bool {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: Date())
        let monthStart = FlightPickerRules.monthStart(month)
        let days = calendar.dateComponents([.day], from: today, to: monthStart).day ?? 0
        if days > AppConstants.unpublishedScheduleHintDays { return true }
        return city.scheduleConfirmed == false && monthStart >= FlightPickerRules.monthStart(viewModel.anchorDate)
    }

    private var isBrowsingUnpublishedMonth: Bool {
        let outboundPending = !outboundLoading && !outboundFailed && !hasOutboundFare && isUnreleasedMonth(outboundMonth)
        let returningPending = outbound != nil && !returningLoading && !returningFailed && !hasReturningFare && isUnreleasedMonth(returningMonth)
        return outboundPending || returningPending
    }

    private var hasOutboundFare: Bool {
        outboundWindow?.outbound.contains { $0.price != nil } ?? false
    }

    private var hasReturningFare: Bool {
        returningWindow?.returning.contains { $0.price != nil } ?? false
    }

    private var buyTrailing: String? {
        guard hasSelection else { return nil }
        if let nights = nightsLabel { return "\(nights) · \(total) \(region.currencySymbol)" }
        return "\(total) \(region.currencySymbol)"
    }

    private var nightsLabel: String? {
        guard let out = outbound?.date, let back = returning?.date,
              let nights = FlightPickerRules.nights(from: out, to: back) else { return nil }
        return "\(nights) \(StayRange.nightsWord(nights))"
    }

    private var buyBar: some View {
        VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: buyTitle,
                trailingText: buyTrailing,
                tint: selectedOption?.carrier.color ?? .accentColor,
                fullWidth: true,
                isEnabled: hasSelection,
                cornerRadius: Theme.Radius.card,
                action: openBooking
            )
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, Theme.Spacing.s)
        }
        .background(.bar)
    }

    private var total: Int {
        Int((outbound?.price ?? 0) + (returning?.price ?? 0))
    }

    private var hasSelection: Bool { outbound != nil }

    private var hasAnyFare: Bool {
        hasOutboundFare || hasReturningFare
    }

    private var buyTitle: String {
        if hasSelection { return "Kup w \(selectedOption?.carrier.displayName ?? "")" }
        if isLoadingFares { return "Ładowanie…" }
        if hasAnyFare { return "Wybierz terminy aby kupić bilet" }
        return isBrowsingUnpublishedMonth ? "Rozkład lotów nie jest jeszcze w sprzedaży" : "Bilety wyprzedane"
    }

    private var isLoadingFares: Bool {
        outboundWindow == nil && returningWindow == nil && !outboundFailed && !returningFailed
    }

    private func clearInvalidReturn() {
        let maxNights = AppConstants.cityBreakMaxNights
        guard FlightPickerRules.shouldClearReturn(
            outbound: outbound?.date,
            returning: returning?.date,
            maxNights: maxNights
        ) else { return }
        returning = nil
    }

    /// The return calendar follows the departure: its own month, or the next one
    /// when the departure is near the month end. It only moves when no return is
    /// picked yet, so a chosen return keeps its month.
    private func moveReturningMonthIfNeeded() {
        guard returning == nil, let outbound = outbound,
              let target = FlightPickerRules.returnMonth(after: outbound.date) else { return }
        returningMonth = min(target, maxMonth)
    }

    private func openBooking() {
        guard let option = selectedOption else { return }
        let from = outboundStation?.from ?? origin(for: option).iata
        let to = outboundStation?.to ?? option.destination.iata
        guard let url = option.carrier.bookingURL(
            origin: from,
            destination: to,
            outbound: outbound?.date,
            returning: returning?.date
        ) else { return }
        MetaSignals.checkout(kind: .flight, id: "\(from)-\(to)", name: option.carrier.displayName)
        ProductAnalytics.bookingTapped(
            kind: .flight,
            id: "\(from)-\(to)",
            name: "\(city.displayName) · \(option.carrier.displayName)",
            extra: [
                "carrier": option.carrier.rawValue,
                "city_id": city.id,
                "surface": "city_flights"
            ]
        )
        UIApplication.shared.open(url)
    }
}
