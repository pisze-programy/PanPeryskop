import Foundation
import Observation

@Observable
@MainActor
final class HolidayLoadMoreState {
    var entries: [HolidayFeedEntry] = [] {
        didSet {
            updatePlaceholderShowsPills()
        }
    }
    var visibleRowCount: Int = HolidaysViewModel.pageSize
    var hasMore: Bool = false
    var isLoadingMore: Bool = false
    private(set) var placeholderShowsPills: Bool = false
    @ObservationIgnored var prefetchIDs: Set<String> = []

    private func updatePlaceholderShowsPills() {
        let nextShowsPills = Self.resolvePlaceholderShowsPills(in: entries)
        guard placeholderShowsPills != nextShowsPills else { return }
        placeholderShowsPills = nextShowsPills
    }

    private static func resolvePlaceholderShowsPills(in entries: [HolidayFeedEntry]) -> Bool {
        entries.reversed().lazy.compactMap(offerPresentation).first?.showsTermPills ?? false
    }

    private static func offerPresentation(from entry: HolidayFeedEntry) -> HolidayRowPresentation? {
        guard case .offer(_, let presentation, _) = entry else { return nil }
        return presentation
    }
}
