import Foundation

@MainActor
final class HolidayLoadMoreState: ObservableObject {
    @Published var entries: [HolidayFeedEntry] = []
    @Published var visibleRowCount: Int = HolidaysViewModel.pageSize
    @Published var hasMore: Bool = false
    @Published var isLoadingMore: Bool = false
    var prefetchIDs: Set<String> = []
}
