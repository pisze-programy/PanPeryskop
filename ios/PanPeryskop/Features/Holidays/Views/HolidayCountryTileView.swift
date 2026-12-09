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
            backgroundArtwork
            bottomScrim
            countryLabel
        }
        .overlay(alignment: .topTrailing) {
            countCapsule
                .padding(Self.badgePadding)
        }
        .frame(width: Self.cardWidth, height: Self.cardHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
        .contentShape(shape)
    }

    private var backgroundArtwork: some View {
        RemoteImage(
            url: facet.coverImageURL,
            alignment: .center,
            maxPixelSize: Self.artworkMaxPixelSize,
            clipsToBounds: false
        ) {
            Color(.tertiarySystemFill)
        }
        .accessibilityHidden(true)
    }

    private var bottomScrim: some View {
        LinearGradient(
            stops: [
                .init(color: .black.opacity(0.05), location: 0.0),
                .init(color: .black.opacity(0.28), location: 0.45),
                .init(color: .black.opacity(0.84), location: 1.0),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .accessibilityHidden(true)
    }

    private var countCapsule: some View {
        Text("\(facet.offerCount)")
            .font(.caption2.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Color.black.opacity(0.55), in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 0.5))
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
                .foregroundStyle(Color.white.opacity(0.82))
                .lineLimit(1)
        }
        .padding(Self.innerPadding)
    }
}
