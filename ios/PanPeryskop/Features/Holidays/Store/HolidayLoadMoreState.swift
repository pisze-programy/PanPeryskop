import Foundation

@MainActor
final class HolidayLoadMoreState: ObservableObject {
    @Published var visibleRowCount: Int = HolidaysViewModel.pageSize
    @Published var hasMore: Bool = false
}
