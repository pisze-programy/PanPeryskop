import SwiftUI

struct HolidayOfferThumbnail: View, Equatable {
    let url: URL
    var size: CGFloat = HolidayOfferThumbnail.defaultSize

    static let defaultSize: CGFloat = 84
    private static let cornerRadius: CGFloat = 10
    private static let maxPixelSize = 280

    @State private var didFail = false

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.url == rhs.url && lhs.size == rhs.size
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        RemoteImage(
            url: url,
            alignment: .center,
            maxPixelSize: Self.maxPixelSize,
            onFailure: { didFail = true }
        ) {
            placeholderView
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(0.06), lineWidth: 0.5))
        .onChange(of: url) { _, _ in
            didFail = false
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var placeholderView: some View {
        if didFail {
            failedPlaceholder
        } else {
            loadingPlaceholder
        }
    }

    private var loadingPlaceholder: some View {
        Color(.tertiarySystemFill)
            .skeletonPulse()
    }

    private var failedPlaceholder: some View {
        ZStack {
            Color(.tertiarySystemFill)
            Image(systemName: "photo")
                .font(.body.weight(.medium))
                .foregroundStyle(.secondary)
        }
    }
}
