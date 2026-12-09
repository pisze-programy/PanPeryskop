import SwiftUI

struct HolidayPaginationFooter: View {
    @ObservedObject var state: HolidayLoadMoreState
    let onLoadMore: () -> Void

    var body: some View {
        if state.hasMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Theme.Spacing.l)
                .onAppear(perform: onLoadMore)
        }
    }
}
