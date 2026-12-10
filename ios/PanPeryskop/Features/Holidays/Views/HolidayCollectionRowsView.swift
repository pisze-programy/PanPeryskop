import SwiftUI

struct HolidayCollectionRowsView: View {
    let rows: [HolidayCollectionRow]
    @ObservedObject var loadMoreState: HolidayLoadMoreState
    let onLoadNextPage: () -> Void
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void

    var body: some View {
        let visibleCount = loadMoreState.visibleRowCount
        let visibleRows = rows.prefix(visibleCount)
        let prefetchIDs = prefetchRowIDs(visibleRows: visibleRows)
        ForEach(visibleRows) { row in
            HolidayOfferRow(
                offer: row.offer,
                presentation: row.presentation,
                isHighlighted: false,
                onSelect: onSelectOffer,
                onOpenInSafari: onOpenInSafari,
                onShare: onShare
            )
            .equatable()
            .padding(.horizontal, Theme.Spacing.l)
            .onAppear {
                prefetchNextPageIfNeeded(rowID: row.id, prefetchIDs: prefetchIDs)
            }
        }
    }

    private func prefetchRowIDs(visibleRows: ArraySlice<HolidayCollectionRow>) -> Set<String> {
        guard loadMoreState.hasMore else { return [] }
        return Set(visibleRows.suffix(HolidaysViewModel.prefetchThreshold).map(\.id))
    }

    private func prefetchNextPageIfNeeded(rowID: String, prefetchIDs: Set<String>) {
        guard prefetchIDs.contains(rowID) else { return }
        onLoadNextPage()
    }
}
