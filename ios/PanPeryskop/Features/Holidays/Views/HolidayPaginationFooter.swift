import SwiftUI

struct HolidayPaginationFooter: View {
    let state: HolidayLoadMoreState
    let onLoadMore: () -> Void

    private static let placeholderCount = 2
    private static let rowInsets = EdgeInsets(
        top: Theme.Spacing.xs,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.xs,
        trailing: Theme.Spacing.l
    )

    private struct PlaceholderRow: Identifiable {
        let id: String
        let index: Int
    }

    @ViewBuilder
    var body: some View {
        if state.isLoadingMore || state.hasMore {
            let rows = placeholderRows(visibleRowCount: state.visibleRowCount)
            let showsPills = state.placeholderShowsPills
            ForEach(rows) { row in
                skeletonRow(index: row.index, showsPills: showsPills)
            }
        }
    }

    private func placeholderRows(visibleRowCount: Int) -> [PlaceholderRow] {
        (0..<Self.placeholderCount).map { index in
            PlaceholderRow(id: "\(visibleRowCount)-\(index)", index: index)
        }
    }

    private func skeletonRow(index: Int, showsPills: Bool) -> some View {
        HolidaySkeletonCardView(showsPills: showsPills)
            .skeletonPulse()
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(Self.rowInsets)
            .accessibilityHidden(true)
            .onAppear {
                guard index == 0 else { return }
                onLoadMore()
            }
    }
}
