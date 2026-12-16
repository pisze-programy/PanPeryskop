import SwiftUI
import CoreLocation

struct PlacesListView: View {
    let kind: PlaceKind
    let eventCoordinate: CLLocationCoordinate2D
    let eventDay: String
    let seed: PlacesSeed?
    let onBack: () -> Void
    let onOpenURL: (URL) -> Void

    @StateObject private var model: PlacesListModel

    @MainActor
    init(
        kind: PlaceKind,
        eventCoordinate: CLLocationCoordinate2D,
        eventDay: String,
        seed: PlacesSeed? = nil,
        onBack: @escaping () -> Void,
        onOpenURL: @escaping (URL) -> Void
    ) {
        self.kind = kind
        self.eventCoordinate = eventCoordinate
        self.eventDay = eventDay
        self.seed = seed
        self.onBack = onBack
        self.onOpenURL = onOpenURL
        _model = StateObject(wrappedValue: PlacesListModel(
            kind: kind,
            lat: eventCoordinate.latitude,
            lng: eventCoordinate.longitude,
            day: eventDay,
            seed: seed
        ))
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                content
                    .padding(Theme.Spacing.l)
            }
            .navigationTitle(kind.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Anuluj") {
                        onBack()
                    }
                }
            }
        }
        .task {
            guard !model.isReady else { return }
            await model.start(
                kind: kind,
                lat: eventCoordinate.latitude,
                lng: eventCoordinate.longitude,
                day: eventDay,
                seed: seed
            )
        }
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .failed:
            ErrorState(message: "Nie udało się pobrać: \(kind.label)") {
                retry()
            }
        case .loading:
            PlaceRowsSkeleton()
        case .empty:
            emptyView
        case .loaded:
            PlaceRowsList(model: model, onOpenURL: onOpenURL)
        }
    }

    private var emptyView: some View {
        VStack(spacing: Theme.Spacing.m) {
            EmptyState(
                icon: "sparkles",
                title: kind.emptyTitle,
                message: "Nie znaleźliśmy ofert dla tego terminu."
            )
            Button("Spróbuj ponownie", action: retry)
                .font(.caption.weight(.semibold))
        }
        .frame(maxWidth: .infinity)
    }

    private var state: PlacesListState {
        if !model.places.isEmpty { return .loaded }
        if model.failed { return .failed }
        return model.isReady ? .empty : .loading
    }

    private func retry() {
        Task {
            await model.start(
                kind: kind,
                lat: eventCoordinate.latitude,
                lng: eventCoordinate.longitude,
                day: eventDay
            )
        }
    }
}

private enum PlacesListState {
    case loading
    case failed
    case empty
    case loaded
}
