import Foundation

@MainActor
final class PlacesListModel: ObservableObject {
    typealias FetchPlaces = @Sendable (PlaceKind, Double, Double, Int, Int, String) async throws -> TravelPlacesResponse

    @Published var places: [TravelPlace] = []
    @Published var isLoading = false
    @Published var isReady = false
    @Published var hasMore = true
    @Published var failed = false

    private let fetchPlaces: FetchPlaces
    private let initialDelayNanoseconds: UInt64
    private var kind: PlaceKind?
    private var lat = 0.0
    private var lng = 0.0
    private var day = ""
    private var offset = 0
    private let batch = 15

    init(
        kind: PlaceKind? = nil,
        lat: Double = 0,
        lng: Double = 0,
        day: String = "",
        seed: PlacesSeed? = nil,
        fetchPlaces: @escaping FetchPlaces = PlacesListModel.defaultFetch,
        initialDelayNanoseconds: UInt64 = 180_000_000
    ) {
        self.fetchPlaces = fetchPlaces
        self.initialDelayNanoseconds = initialDelayNanoseconds
        if let kind, let seed, !seed.places.isEmpty {
            applySeed(kind: kind, lat: lat, lng: lng, day: day, seed: seed)
        }
    }

    func start(
        kind: PlaceKind,
        lat: Double,
        lng: Double,
        day: String,
        seed: PlacesSeed? = nil
    ) async {
        if let seed, !seed.places.isEmpty {
            applySeed(kind: kind, lat: lat, lng: lng, day: day, seed: seed)
            return
        }
        configureQuery(kind: kind, lat: lat, lng: lng, day: day)
        places = []
        offset = 0
        hasMore = true
        failed = false
        isReady = false
        guard await waitInitialDelay() else { return }
        guard await loadNextBatch() else { return }
        isReady = true
    }

    func loadMore() async {
        _ = await loadNextBatch()
    }

    private func loadNextBatch() async -> Bool {
        guard let kind, hasMore, !isLoading else { return false }
        isLoading = true
        defer { isLoading = false }
        do {
            let resp = try await fetchPlaces(kind, lat, lng, batch, offset, day)
            guard !Task.isCancelled else { return false }
            appendUnique(resp.places)
            offset += resp.places.count
            hasMore = resp.hasMore
            return true
        } catch {
            guard !Self.isCancellation(error) else { return false }
            failed = true
            hasMore = false
            return true
        }
    }

    static func isCancellation(_ error: Error) -> Bool {
        if Task.isCancelled || error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }

    private func applySeed(kind: PlaceKind, lat: Double, lng: Double, day: String, seed: PlacesSeed) {
        configureQuery(kind: kind, lat: lat, lng: lng, day: day)
        places = seed.places
        offset = seed.places.count
        hasMore = seed.hasMore
        failed = false
        isReady = true
    }

    private func configureQuery(kind: PlaceKind, lat: Double, lng: Double, day: String) {
        self.kind = kind
        self.lat = lat
        self.lng = lng
        self.day = day
    }

    private func appendUnique(_ incoming: [TravelPlace]) {
        let existing = Set(places.map(\.id))
        let fresh = incoming.filter { !existing.contains($0.id) }
        places.append(contentsOf: fresh)
    }

    private func waitInitialDelay() async -> Bool {
        guard initialDelayNanoseconds > 0 else { return !Task.isCancelled }
        do {
            try await Task.sleep(nanoseconds: initialDelayNanoseconds)
            return !Task.isCancelled
        } catch {
            return false
        }
    }

    private static let defaultFetch: FetchPlaces = { kind, lat, lng, limit, offset, day in
        try await APIClient.getTravelPlaces(kind: kind, lat: lat, lng: lng, limit: limit, offset: offset, day: day)
    }
}
