import SwiftUI

struct HolidayPaginationFooter: View {
    @ObservedObject var state: HolidayLoadMoreState
    let onLoadMore: () -> Void

    private static let placeholderCount = 2
    private static let rowInsets = EdgeInsets(
        top: Theme.Spacing.xs,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.xs,
        trailing: Theme.Spacing.l
    )

    @ViewBuilder
    var body: some View {
        if state.isLoadingMore || state.hasMore {
            ForEach(0..<Self.placeholderCount, id: \.self) { index in
                skeletonRow(index: index)
            }
        }
    }

    private func skeletonRow(index: Int) -> some View {
        HolidaySkeletonCardView(showsPills: true)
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
