import SwiftUI

struct CarrierFlightCard: View {
    let carrier: Airline
    let event: TravelEvent
    let originIata: String
    let destinationIata: String
    let window: FlightWindowResponse?
    let isFailed: Bool
    @Binding var selectedOutbound: FlightWindowCell?
    @Binding var selectedReturn: FlightWindowCell?
    let onRetry: () -> Void

    @Environment(\.region) private var region

    private static let stripHeight = FlightTimeline.cellHeight + 2 * Theme.Spacing.xs
    private static let sideFadeInset: CGFloat = 0.06
    private static let sideFadeOutset: CGFloat = 0.94

    private var isUnpublishedScheduleCandidate: Bool {
        event.scheduleConfirmed == false || event.isBeyondFlightScheduleHint()
    }

    private func hasBookableFare(in window: FlightWindowResponse) -> Bool {
        window.outbound.contains { $0.price != nil } || window.returning.contains { $0.price != nil }
    }

    private var showsSchedulePending: Bool {
        if let window {
            return !hasBookableFare(in: window) && isUnpublishedScheduleCandidate
        }
        return isFailed && event.scheduleConfirmed == false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            board
            buyBar
        }
        .padding(.vertical, Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Palette.surface)
    }

    @ViewBuilder
    private var board: some View {
        if showsSchedulePending {
            FlightSchedulePendingView()
                .padding(.horizontal, Theme.Spacing.l)
        } else if isFailed, window == nil {
            ErrorState(message: "Nie udało się pobrać lotów") {
                onRetry()
            }
            .padding(.horizontal, Theme.Spacing.l)
        } else if let window {
            FlightTimeline(
                window: window,
                eventDay: event.start_ms,
                eventHour: event.displayTime,
                markerIcon: event.isRun ? "figure.run" : "sportscourt.fill",
                markerLabel: event.isRun ? "BIEG" : "MECZ",
                selectedOutbound: $selectedOutbound,
                selectedReturn: $selectedReturn,
                best: bestPair(window)
            )
            .overlay(sideFade)
            .frame(height: Self.stripHeight)
        } else {
            FlightTimelineSkeleton()
                .frame(height: Self.stripHeight)
        }
    }

    @ViewBuilder
    private var buyBar: some View {
        if showsSchedulePending {
            EmptyView()
        } else if let window {
            loadedBuyBar(window: window)
        } else if !isFailed {
            loadingBuyBar
        }
    }

    private func loadedBuyBar(window: FlightWindowResponse) -> some View {
        let hasAny = selectedOutbound != nil || selectedReturn != nil
        let total = Int((selectedOutbound?.price ?? 0) + (selectedReturn?.price ?? 0))
        let hasBookable = hasBookableFare(in: window)
        return CapsuleButton(
            title: buyButtonTitle(hasSelection: hasAny, hasBookable: hasBookable),
            trailingText: hasAny ? "\(total) \(region.currencySymbol)" : nil,
            tint: carrier.color,
            fullWidth: true,
            isEnabled: hasAny
        ) {
            openBooking(window: window)
        }
        .padding(.horizontal, Theme.Spacing.l)
    }

    private var loadingBuyBar: some View {
        CapsuleButton(
            title: "Wybierz lot aby kupić bilet",
            trailingText: nil,
            tint: carrier.color,
            fullWidth: true,
            isEnabled: false
        ) {}
        .padding(.horizontal, Theme.Spacing.l)
    }

    private func buyButtonTitle(hasSelection: Bool, hasBookable: Bool) -> String {
        if hasSelection { return "Kup w \(carrier.displayName)" }
        return hasBookable ? "Wybierz lot aby kupić bilet" : "Bilety wyprzedane"
    }

    private func openBooking(window: FlightWindowResponse) {
        let outbound = selectedOutbound?.date
        let returning = selectedReturn?.date
        guard let url = carrier.bookingURL(
            origin: originIata,
            destination: destinationIata,
            outbound: outbound,
            returning: returning
        ) else { return }
        MetaSignals.checkout(kind: .flight, id: "\(originIata)-\(destinationIata)", name: carrier.displayName)
        ProductAnalytics.bookingTapped(
            kind: .flight,
            id: "\(originIata)-\(destinationIata)",
            name: "\(event.title) · \(carrier.displayName)",
            extra: [
                "carrier": carrier.rawValue,
                "event_id": event.id,
                "surface": "event_flights"
            ]
        )
        UIApplication.shared.open(url)
    }

    private func bestPair(_ window: FlightWindowResponse) -> FlightPair? {
        FlightScoring.findBestFlight(
            outbound: window.outbound.compactMap { $0.cell },
            returning: window.returning.compactMap { $0.cell },
            eventDate: Date(timeIntervalSince1970: TimeInterval(event.start_ms) / 1000)
        )
    }

    private var sideFade: some View {
        LinearGradient(
            stops: [
                .init(color: Theme.Palette.surface, location: 0),
                .init(color: Theme.Palette.surface.opacity(0), location: Self.sideFadeInset),
                .init(color: Theme.Palette.surface.opacity(0), location: Self.sideFadeOutset),
                .init(color: Theme.Palette.surface, location: 1),
            ],
            startPoint: .leading,
            endPoint: .trailing
        )
        .allowsHitTesting(false)
    }
}
