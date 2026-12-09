import SwiftUI

struct HolidayPaginationFooter: View {
    let hasMore: Bool
    let onLoadMore: () -> Void

    var body: some View {
        if hasMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Theme.Spacing.l)
                .onAppear(perform: onLoadMore)
        }
    }
}
