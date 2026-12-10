import SwiftUI

struct HolidayCountryTileView: View, Equatable {
    let facet: HolidayCountryFacet
    let onTap: () -> Void

    static let cardWidth: CGFloat = 144
    static let cardHeight: CGFloat = 112
    private static let artworkMaxPixelSize = 450
    private static let innerPadding: CGFloat = 10
    private static let badgePadding: CGFloat = 8
    private static let borderOpacity: Double = 0.08

    @Environment(\.region) private var region

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.facet == rhs.facet
    }

    var body: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            cardContent
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(facet.country), \(HolidayFormatters.offersCountText(facet.offerCount)), od \(region.localPrice(facet.minPricePLN))")
        .accessibilityAddTraits(.isButton)
    }

    private var cardContent: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            HolidayCoverImageView(
                candidates: facet.coverCandidates,
                bundledAssetName: HolidayArtworkCatalog.countryAssetName(for: facet.country),
                maxPixelSize: Self.artworkMaxPixelSize
            )
            .equatable()
            bottomScrim
            countryLabel
        }
        .overlay(alignment: .topTrailing) {
            HolidayCountryFlagView(country: facet.country, style: .circle)
                .equatable()
                .padding(Self.badgePadding)
        }
        .frame(width: Self.cardWidth, height: Self.cardHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
        .contentShape(shape)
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

    private var countryLabel: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(facet.country)
                .font(.caption.weight(.bold))
                .foregroundStyle(.white)
                .lineLimit(1)
            Text("od \(region.localPrice(facet.minPricePLN))")
                .font(.caption2.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Color.white.opacity(0.90))
                .lineLimit(1)
        }
        .shadow(color: .black.opacity(0.55), radius: 2, x: 0, y: 1)
        .padding(Self.innerPadding)
    }
}
