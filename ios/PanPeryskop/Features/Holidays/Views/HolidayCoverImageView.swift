import SwiftUI

struct HolidayCoverImageView: View, Equatable {
    let candidates: [URL]
    var bundledAssetName: String? = nil
    var maxPixelSize: Int = 450
    var cornerRadius: CGFloat = 0

    @State private var candidateIndex = 0
    @State private var allFailed = false

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.candidates == rhs.candidates
            && lhs.bundledAssetName == rhs.bundledAssetName
            && lhs.maxPixelSize == rhs.maxPixelSize
            && lhs.cornerRadius == rhs.cornerRadius
    }

    private var bundledImage: UIImage? {
        HolidayArtworkCatalog.bundledImage(forAssetName: bundledAssetName)
    }

    private var currentURL: URL? {
        guard !allFailed, candidateIndex < candidates.count else { return nil }
        return candidates[candidateIndex]
    }

    var body: some View {
        clippedContent
            .onChange(of: candidates) { _, _ in
                candidateIndex = 0
                allFailed = false
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var clippedContent: some View {
        if cornerRadius > 0 {
            imageLayer
                .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        } else {
            imageLayer
        }
    }

    @ViewBuilder
    private var imageLayer: some View {
        if let bundledImage {
            bundledImageLayer(bundledImage)
        } else {
            remoteImageLayer
        }
    }

    private func bundledImageLayer(_ image: UIImage) -> some View {
        Rectangle()
            .fill(.clear)
            .overlay(alignment: .center) {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            }
    }

    private var remoteImageLayer: some View {
        RemoteImage(
            url: currentURL,
            alignment: .center,
            maxPixelSize: maxPixelSize,
            clipsToBounds: false,
            onFailure: advanceCandidate
        ) {
            placeholderView
        }
    }

    @ViewBuilder
    private var placeholderView: some View {
        if allFailed || currentURL == nil {
            fallbackGradient
        } else {
            Color(.tertiarySystemFill)
                .skeletonPulse()
        }
    }

    private var fallbackGradient: some View {
        LinearGradient(
            colors: [
                Color(red: 0.16, green: 0.24, blue: 0.34),
                Color(red: 0.10, green: 0.14, blue: 0.22),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    private func advanceCandidate() {
        let nextIndex = candidateIndex + 1
        if nextIndex < candidates.count {
            candidateIndex = nextIndex
        } else {
            allFailed = true
        }
    }
}
