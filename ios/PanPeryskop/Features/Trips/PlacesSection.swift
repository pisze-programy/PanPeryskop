import SwiftUI

struct PlacesSection: View {
    let kind: PlaceKind
    let event: TravelEvent
    var info: String? = nil
    let onOpenURL: (URL) -> Void
    let onExpand: (PlacesExpansion) -> Void

    @StateObject private var loader = PlacePreviewLoader()

    private struct TaskKey: Equatable {
        let kind: PlaceKind
        let lat: Int
        let lng: Int
        let day: String
    }

    private var taskKey: TaskKey {
        TaskKey(
            kind: kind,
            lat: PlacePreviewLoader.coordBucket(event.lat),
            lng: PlacePreviewLoader.coordBucket(event.lng),
            day: event.isoDay
        )
    }

    var body: some View {
        if isLoadingEmpty {
            EmptyView()
        } else {
            sectionBody
        }
    }

    private var sectionBody: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            TripsSectionHeader(title: kind.label, info: info)
                .padding(.horizontal, Theme.Spacing.l)
            content
        }
        .padding(.top, Theme.Spacing.section)
        .task(id: taskKey) {
            await loader.load(kind: kind, lat: event.lat, lng: event.lng, day: event.isoDay)
        }
    }

    private var isLoadingEmpty: Bool {
        if case .empty = state { return true }
        return false
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .failed:
            ErrorState(message: "Nie udało się pobrać: \(kind.label)") {
                Task { await loader.load(kind: kind, lat: event.lat, lng: event.lng, day: event.isoDay) }
            }
            .padding(.horizontal, Theme.Spacing.l)
        case .loaded:
            PlaceSlider(
                places: loader.places,
                total: loader.total,
                onOpen: openPlace,
                onSeeMore: { onExpand(PlacesExpansion(kind: kind, seed: loader.seed)) }
            )
        case .empty:
            EmptyView()
        case .loading:
            PlacesCardSkeleton()
        }
    }

    private var state: PlacesContentState {
        if loader.failed { return .failed }
        if !loader.places.isEmpty { return .loaded }
        return loader.didLoad ? .empty : .loading
    }

    private func openPlace(_ place: TravelPlace) {
        guard let url = place.url else { return }
        let extra = ["surface": "places_preview"]
        ProductAnalytics.contentOpened(kind: .place, id: place.id, name: place.name, extra: extra)
        ProductAnalytics.outbound(url: url, name: place.name, id: place.id, kind: .place, extra: extra)
        onOpenURL(url)
    }
}

private enum PlacesContentState {
    case loading
    case failed
    case empty
    case loaded
}
