import Foundation

@MainActor
final class LocalLoadMoreState: ObservableObject {
    @Published var isLoadingMore = false
    @Published var hasMore = false
    @Published var hasLoadMoreFailed = false
}
