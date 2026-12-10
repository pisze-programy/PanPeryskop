import SwiftUI

struct HolidayInspirationTileView: View, Equatable {
    enum Style: Equatable, Sendable {
        case grid
        case shelf
    }

    let tile: HolidayInspirationTile
    let style: Style
    let onTap: () -> Void

    static let shelfWidth: CGFloat = 132
    static let shelfHeight: CGFloat = 104
    static let gridHeight: CGFloat = 104
    private static let artworkMaxPixelSize = 450
    private static let contentPadding: CGFloat = 10
    private static let badgePadding: CGFloat = 8
    private static let borderOpacity: Double = 0.08

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.tile == rhs.tile && lhs.style == rhs.style
    }

    private var cornerRadius: CGFloat {
        style == .grid ? 14 : Theme.Radius.card
    }

    var body: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            sizedCard
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(tile.title), \(tile.subtitle)")
        .accessibilityAddTraits(.isButton)
    }

    @ViewBuilder
    private var sizedCard: some View {
        switch style {
        case .grid:
            cardSurface
                .frame(maxWidth: .infinity)
                .frame(height: Self.gridHeight)
        case .shelf:
            cardSurface
                .frame(width: Self.shelfWidth, height: Self.shelfHeight)
        }
    }

    private var cardSurface: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            HolidayCoverImageView(
                candidates: tile.coverCandidates,
                bundledAssetName: HolidayArtworkCatalog.assetName(for: tile),
                maxPixelSize: Self.artworkMaxPixelSize
            )
            .equatable()
            bottomScrim
            textOverlay
        }
        .overlay(alignment: .topTrailing) {
            flagOverlay
        }
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
        .contentShape(shape)
    }

    @ViewBuilder
    private var flagOverlay: some View {
        if let country = tile.flagCountry {
            HolidayCountryFlagView(country: country, style: .circle)
                .equatable()
                .padding(Self.badgePadding)
        }
    }

    private var bottomScrim: some View {
        LinearGradient(
            stops: [
                .init(color: .black.opacity(0.0), location: 0.0),
                .init(color: .black.opacity(0.0), location: 0.35),
                .init(color: .black.opacity(0.38), location: 0.58),
                .init(color: .black.opacity(0.78), location: 0.82),
                .init(color: .black.opacity(0.90), location: 1.0),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .accessibilityHidden(true)
    }

    private var textOverlay: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(tile.title)
                .font(style == .grid ? .subheadline.weight(.bold) : .caption.weight(.bold))
                .foregroundStyle(.white)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            Text(tile.subtitle)
                .font(.caption2.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Color.white.opacity(0.90))
                .lineLimit(1)
        }
        .shadow(color: .black.opacity(0.55), radius: 2, x: 0, y: 1)
        .padding(Self.contentPadding)
    }
}
