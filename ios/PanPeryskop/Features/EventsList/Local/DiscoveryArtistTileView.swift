import SwiftUI

struct DiscoveryArtistTileView: View, Equatable {
    let artist: DiscoveryHubArtist
    let imageURL: URL?
    let onTap: () -> Void

    static let tileWidth: CGFloat = 84
    static let avatarSize: CGFloat = 74
    private static let avatarMaxPixelSize = 256
    private static let verticalSpacing: CGFloat = 6
    private static let textSpacing: CGFloat = 2
    private static let borderOpacity: Double = 0.10
    private static let borderWidth: CGFloat = 0.75

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.artist == rhs.artist && lhs.imageURL == rhs.imageURL
    }

    var body: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            tileContent
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(.isButton)
    }

    private var tileContent: some View {
        VStack(spacing: Self.verticalSpacing) {
            avatarView
            labelStack
        }
        .frame(width: Self.tileWidth, alignment: .top)
        .contentShape(Rectangle())
    }

    private var avatarView: some View {
        RemoteImage(
            url: imageURL,
            alignment: .top,
            maxPixelSize: Self.avatarMaxPixelSize,
            clipsToBounds: false
        ) {
            monogramPlaceholder
        }
        .frame(width: Self.avatarSize, height: Self.avatarSize)
        .clipShape(Circle())
        .overlay(Circle().stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: Self.borderWidth))
        .accessibilityHidden(true)
    }

    private var monogramPlaceholder: some View {
        ZStack {
            Color(.tertiarySystemFill)
            Text(initials)
                .font(.headline.weight(.semibold))
                .foregroundStyle(.secondary)
        }
    }

    private var labelStack: some View {
        VStack(spacing: Self.textSpacing) {
            Text(artist.name)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.primary)
                .lineLimit(2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            countLabel
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var countLabel: some View {
        if artist.eventCount >= 2 {
            Text(DiscoveryHubBuilder.datesCountLabel(artist.eventCount))
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private var initials: String {
        let words = artist.name.split(whereSeparator: \.isWhitespace)
        let letters = words.prefix(2).compactMap { $0.first(where: \.isLetter) }
        return String(letters).uppercased()
    }

    private var accessibilityText: String {
        guard artist.eventCount >= 2 else { return artist.name }
        return "\(artist.name), \(DiscoveryHubBuilder.datesCountLabel(artist.eventCount))"
    }
}
