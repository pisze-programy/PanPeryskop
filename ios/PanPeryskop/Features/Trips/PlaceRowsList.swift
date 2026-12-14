import SwiftUI

struct PlaceRowsList: View {
    @ObservedObject var model: PlacesListModel
    let onOpenURL: (URL) -> Void

    var body: some View {
        LazyVStack(spacing: Theme.Spacing.l) {
            ForEach(model.places) { place in
                PlaceRowView(place: place) {
                    openPlace(place)
                }
                .onAppear { loadMoreIfLast(place) }
            }
            if model.isLoading {
                ProgressView()
                    .padding(.vertical, Theme.Spacing.l)
            }
        }
    }

    private func openPlace(_ place: TravelPlace) {
        guard let url = place.url else { return }
        let extra = ["surface": "places_list"]
        ProductAnalytics.contentOpened(kind: .place, id: place.id, name: place.name, extra: extra)
        ProductAnalytics.outbound(url: url, name: place.name, id: place.id, kind: .place, extra: extra)
        onOpenURL(url)
    }

    private func loadMoreIfLast(_ place: TravelPlace) {
        guard place.id == model.places.last?.id else { return }
        Task { await model.loadMore() }
    }
}
