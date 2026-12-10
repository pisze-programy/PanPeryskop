import SwiftUI

struct HolidayCountryCardView: View, Equatable {
    let facet: HolidayCountryFacet
    let isSelected: Bool
    let onTap: () -> Void

    static let cardHeight: CGFloat = 108
    private static let cornerRadius: CGFloat = 14
    private static let artworkMaxPixelSize = 450
    private static let badgeSize: CGFloat = 22
    private static let contentPadding: CGFloat = 10
    private static let topRightPadding: CGFloat = 8

    @Environment(\.region) private var region

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.facet == rhs.facet && lhs.isSelected == rhs.isSelected
    }

    var body: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            cardSurface
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private var accessibilityText: String {
        "\(facet.country), \(HolidayFormatters.offersCountText(facet.offerCount)), od \(region.localPrice(facet.minPricePLN))"
    }

    private var cardSurface: some View {
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            HolidayCoverImageView(
                candidates: facet.coverCandidates,
                bundledAssetName: HolidayArtworkCatalog.countryAssetName(for: facet.country),
                maxPixelSize: Self.artworkMaxPixelSize
            )
            .equatable()
            bottomScrim
            bottomOverlay
        }
        .overlay(alignment: .topTrailing) {
            HolidayCountryFlagView(country: facet.country, style: .circle)
                .equatable()
                .padding(Self.topRightPadding)
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.cardHeight)
        .clipShape(shape)
        .overlay(shape.stroke(borderColor, lineWidth: isSelected ? 2 : 0.75))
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

    private var bottomOverlay: some View {
        HStack(alignment: .bottom, spacing: 6) {
            labelColumn
            Spacer(minLength: 4)
            selectionCheckmark
        }
        .padding(Self.contentPadding)
    }

    private var labelColumn: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(facet.country)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)
                .lineLimit(1)
            Text("\(HolidayFormatters.offersCountText(facet.offerCount)) · od \(region.localPrice(facet.minPricePLN))")
                .font(.caption2.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Color.white.opacity(0.90))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .shadow(color: .black.opacity(0.55), radius: 2, x: 0, y: 1)
    }

    @ViewBuilder
    private var selectionCheckmark: some View {
        if isSelected {
            Image(systemName: "checkmark")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: Self.badgeSize, height: Self.badgeSize)
                .background(Color.accentColor, in: Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.9), lineWidth: 1.25))
        } else {
            Circle()
                .fill(Color.black.opacity(0.28))
                .frame(width: Self.badgeSize, height: Self.badgeSize)
                .overlay(Circle().stroke(Color.white.opacity(0.72), lineWidth: 1.25))
        }
    }

    private var borderColor: Color {
        isSelected ? Color.accentColor : Color.primary.opacity(0.10)
    }
}
