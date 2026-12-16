import SwiftUI
import CoreLocation

struct PlacesListSheet: View {
    let kind: PlaceKind
    let eventCoordinate: CLLocationCoordinate2D
    let eventDay: String
    var seed: PlacesSeed? = nil
    let onClose: () -> Void

    @State private var detent: PresentationDetent = .large
    @State private var browserItem: BrowserItem?

    var body: some View {
        SheetShell(detent: $detent) {
            PlacesListView(
                kind: kind,
                eventCoordinate: eventCoordinate,
                eventDay: eventDay,
                seed: seed,
                onBack: onClose,
                onOpenURL: { url in browserItem = BrowserItem(url: url, access: .restricted) }
            )
        }
        .sheet(item: $browserItem) { item in
            InAppBrowserView(
                url: item.url,
                allowAnyHost: item.access == .open,
                onClose: { browserItem = nil }
            )
            .presentationDetents([.medium, .large])
        }
        .task { trackOpened() }
    }

    private func trackOpened() {
        let id = eventDay.isEmpty ? kind.rawValue : "\(kind.rawValue):\(eventDay)"
        MetaSignals.content(kind: .place, id: id, name: kind.label)
        ProductAnalytics.placesOpened(kind: kind.rawValue, day: eventDay)
    }
}
