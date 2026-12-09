import SwiftUI

struct HolidayShelfCardView: View, Equatable {
    let offer: HolidayOffer
    let cornerBadge: HolidayResolvedCornerBadge?
    let referenceYear: Int
    let showsOriginTag: Bool
    let onTap: () -> Void

    static let cardWidth: CGFloat = 150
    static let cardHeight: CGFloat = 188
    static let artworkHeight: CGFloat = 104
    static let textStackHeight: CGFloat = 84

    private static let artworkMaxPixelSize = 450
    private static let textHorizontalPadding: CGFloat = 10
    private static let textVerticalPadding: CGFloat = 7
    private static let borderOpacity: Double = 0.06

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @State private var imageFailed = false

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.offer == rhs.offer
            && lhs.cornerBadge == rhs.cornerBadge
            && lhs.referenceYear == rhs.referenceYear
            && lhs.showsOriginTag == rhs.showsOriginTag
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
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(.isButton)
    }

    private var cardContent: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return VStack(spacing: 0) {
            artworkView
            textStack
        }
        .frame(width: Self.cardWidth, height: Self.cardHeight, alignment: .top)
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
        .contentShape(shape)
    }

    private var artworkView: some View {
        RemoteImage(
            url: offer.imageURL,
            alignment: .center,
            maxPixelSize: Self.artworkMaxPixelSize,
            onFailure: { imageFailed = true }
        ) {
            artworkPlaceholder
        }
        .frame(width: Self.cardWidth, height: Self.artworkHeight)
        .onChange(of: offer.imageURL) { _, _ in
            imageFailed = false
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var artworkPlaceholder: some View {
        if imageFailed {
            ZStack {
                Color(.tertiarySystemFill)
                Image(systemName: "photo")
                    .font(.title3.weight(.medium))
                    .foregroundStyle(.secondary)
            }
        } else {
            Color(.tertiarySystemFill)
                .skeletonPulse()
        }
    }

    @ViewBuilder
    private var cornerBadgeSlot: some View {
        if let cornerBadge {
            HolidayCornerBadgeView(badge: cornerBadge, onInvertedSurface: false, isCompact: true)
                .equatable()
        }
    }

    private var topMetaRow: some View {
        HStack(alignment: .center, spacing: 4) {
            Text(topMetaText)
                .font(.caption2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(Theme.Palette.neutral(colorScheme))
                .lineLimit(1)
            Spacer(minLength: 2)
            cornerBadgeSlot
        }
    }

    private var textStack: some View {
        VStack(alignment: .leading, spacing: 2) {
            topMetaRow
            Text(offer.hotelName)
                .font(.caption.weight(.bold))
                .foregroundStyle(.primary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            priceRow
        }
        .padding(.horizontal, Self.textHorizontalPadding)
        .padding(.vertical, Self.textVerticalPadding)
        .frame(width: Self.cardWidth, height: Self.textStackHeight, alignment: .topLeading)
    }

    private var priceRow: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(region.localPrice(offer.pricePerPerson))
                .font(.caption.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(priceColor)
            Text("· \(HolidayFormatters.nightsLabel(offer.nights))")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private var priceColor: Color {
        offer.hasVerifiedDiscount ? Theme.Palette.priceLow(colorScheme) : .primary
    }

    private var topMetaText: String {
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        if showsOriginTag {
            return "\(offer.originCode) · \(offer.country)"
        }
        return "\(offer.country) · \(dateText)"
    }

    private var accessibilityText: String {
        "\(offer.hotelName), \(offer.country), \(region.localPrice(offer.pricePerPerson)), \(HolidayFormatters.nightsLabel(offer.nights))"
    }
}
