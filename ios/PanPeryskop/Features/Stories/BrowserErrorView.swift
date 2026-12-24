import SwiftUI

struct BrowserErrorView: View {
    let reason: BrowserFailureReason
    let onRetry: () -> Void
    let onOpenInSafari: () -> Void

    private static let iconSize: CGFloat = 40

    var body: some View {
        VStack(spacing: Theme.Spacing.m) {
            Image(systemName: reason.iconName)
                .font(.system(size: Self.iconSize))
                .foregroundStyle(.secondary)
            messageBlock
            actionButtons
        }
        .padding(.horizontal, Theme.Spacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }

    private var messageBlock: some View {
        VStack(spacing: Theme.Spacing.xs) {
            Text(reason.title)
                .font(.headline)
                .foregroundStyle(.primary)
                .multilineTextAlignment(.center)
            subtitleView
        }
    }

    @ViewBuilder
    private var subtitleView: some View {
        if let text = reason.subtitle {
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
    }

    private var actionButtons: some View {
        VStack(spacing: Theme.Spacing.s) {
            Button("Spróbuj ponownie", action: onRetry)
                .buttonStyle(.borderedProminent)
            safariButton
        }
        .padding(.top, Theme.Spacing.xs)
    }

    @ViewBuilder
    private var safariButton: some View {
        if reason.showsSafariCTA {
            Button("Otwórz w Safari", action: onOpenInSafari)
                .buttonStyle(.bordered)
        }
    }
}
