import SwiftUI

struct DiscoveryVenueCardView: View, Equatable {
    let venue: DiscoveryHubVenue
    let imageURL: URL?
    let onTap: () -> Void

    static let cardWidth: CGFloat = 144
    static let cardHeight: CGFloat = 112
    private static let artworkMaxPixelSize = 450
    private static let innerPadding: CGFloat = 10
    private static let badgePadding: CGFloat = 8
    private static let borderOpacity: Double = 0.08
    private static let borderWidth: CGFloat = 0.5

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.venue == rhs.venue && lhs.imageURL == rhs.imageURL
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
        .accessibilityLabel("\(venue.name), \(DiscoveryHubBuilder.datesCountLabel(venue.eventCount))")
        .accessibilityAddTraits(.isButton)
    }

    private var cardContent: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            backgroundArtwork
            bottomScrim
            venueLabel
        }
        .overlay(alignment: .topTrailing) {
            countCapsule
                .padding(Self.badgePadding)
        }
        .frame(width: Self.cardWidth, height: Self.cardHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: Self.borderWidth))
        .contentShape(shape)
    }

    private var backgroundArtwork: some View {
        RemoteImage(
            url: imageURL,
            alignment: .top,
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
        Text("\(venue.eventCount)")
            .font(.caption2.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Color.black.opacity(0.55), in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 0.5))
            .accessibilityHidden(true)
    }

    private var venueLabel: some View {
        Text(venue.name)
            .font(.caption.weight(.bold))
            .foregroundStyle(.white)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
            .padding(Self.innerPadding)
    }
}
