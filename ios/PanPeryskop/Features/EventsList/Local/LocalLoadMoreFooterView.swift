import SwiftUI

struct LocalLoadMoreFooterView: View {
    @ObservedObject var state: LocalLoadMoreState
    let onLoadMore: () -> Void
    let onRetry: () -> Void

    var body: some View {
        if state.isLoadingMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Theme.Spacing.l)
        } else if state.hasLoadMoreFailed {
            ErrorState(message: "Nie udało się pobrać kolejnych wydarzeń", onRetry: onRetry)
                .padding(.horizontal, Theme.Spacing.l)
        } else if state.hasMore {
            Color.clear
                .frame(height: 1)
                .onAppear(perform: onLoadMore)
        }
    }
}
