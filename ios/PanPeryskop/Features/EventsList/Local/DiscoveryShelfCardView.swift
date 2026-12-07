import SwiftUI

struct DiscoveryShelfCardView: View, Equatable {
    let post: Post
    let onTap: () -> Void

    static let cardWidth: CGFloat = 150
    static let cardHeight: CGFloat = 188
    static let artworkHeight: CGFloat = 104
    static let textStackHeight: CGFloat = 84

    private static let artworkMaxPixelSize = 450
    private static let textVerticalPadding: CGFloat = 8
    private static let textHorizontalPadding: CGFloat = 10
    private static let textSpacing: CGFloat = 2
    private static let metadataLineHeight: CGFloat = 14
    private static let borderOpacity: Double = 0.06
    private static let borderWidth: CGFloat = 0.5

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.post == rhs.post
    }

    var body: some View {
        let referenceDate = Date()
        let dateText = DiscoveryDateLabel.format(post: post, now: referenceDate)
        let isNearTerm = DiscoveryDateLabel.isTodayOrTomorrow(post: post, now: referenceDate)
        Button {
            Haptics.selection()
            onTap()
        } label: {
            cardContent(dateText: dateText, isNearTerm: isNearTerm)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText(dateText: dateText))
        .accessibilityAddTraits(.isButton)
    }

    private func cardContent(dateText: String, isNearTerm: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return VStack(spacing: 0) {
            artworkView
            textStack(dateText: dateText, isNearTerm: isNearTerm)
        }
        .frame(width: Self.cardWidth, height: Self.cardHeight, alignment: .top)
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: Self.borderWidth))
        .contentShape(shape)
    }

    private var artworkView: some View {
        RemoteImage(
            url: post.resolvedThumbURL,
            alignment: .top,
            maxPixelSize: Self.artworkMaxPixelSize
        ) {
            fallbackBackground
        }
        .frame(width: Self.cardWidth, height: Self.artworkHeight)
        .accessibilityHidden(true)
    }

    private var fallbackBackground: some View {
        ZStack {
            Color(.tertiarySystemFill)
            Image(systemName: fallbackIcon)
                .font(.title3.weight(.medium))
                .foregroundStyle(.secondary)
        }
    }

    private func textStack(dateText: String, isNearTerm: Bool) -> some View {
        VStack(alignment: .leading, spacing: Self.textSpacing) {
            dateLine(dateText, isNearTerm: isNearTerm)
            titleLine
            venueLine
        }
        .padding(.vertical, Self.textVerticalPadding)
        .padding(.horizontal, Self.textHorizontalPadding)
        .frame(width: Self.cardWidth, height: Self.textStackHeight, alignment: .topLeading)
    }

    private func dateLine(_ text: String, isNearTerm: Bool) -> some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(isNearTerm ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.secondary))
            .lineLimit(1)
            .frame(maxWidth: .infinity, minHeight: Self.metadataLineHeight, maxHeight: Self.metadataLineHeight, alignment: .leading)
    }

    private var titleLine: some View {
        Text(post.eventInfo.title)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    @ViewBuilder
    private var venueLine: some View {
        if let venue = resolvedVenue {
            Text(venue)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .frame(maxWidth: .infinity, minHeight: Self.metadataLineHeight, maxHeight: Self.metadataLineHeight, alignment: .leading)
        } else {
            Color.clear
                .frame(height: Self.metadataLineHeight)
                .accessibilityHidden(true)
        }
    }

    private var resolvedVenue: String? {
        let candidate = post.clubNight?.venue ?? (post.isRun ? post.runCity : post.eventInfo.venue)
        guard let trimmed = candidate?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    private var fallbackIcon: String {
        if post.isRun { return "figure.run" }
        if post.clubNight != nil { return "music.note" }
        if EventSignalBadge.isCinemaSource(post.source) { return "film" }
        return tagFallbackIcon ?? "calendar"
    }

    private var tagFallbackIcon: String? {
        let tags = post.tags ?? []
        if tags.contains("filmy") { return "film" }
        if tags.contains("teatr") { return "theatermasks" }
        if tags.contains("komedia") { return "face.smiling" }
        if tags.contains("muzyka") || tags.contains("koncerty") { return "music.mic" }
        if tags.contains("meetup") { return "person.3" }
        if tags.contains("biegi") { return "figure.run" }
        if tags.contains("sport") { return "sportscourt" }
        if tags.contains("wystawy") { return "photo.artframe" }
        if tags.contains("rodzina") { return "figure.2.and.child.holdinghands" }
        return nil
    }

    private func accessibilityText(dateText: String) -> String {
        [post.eventInfo.title, dateText, resolvedVenue]
            .compactMap { $0 }
            .joined(separator: ", ")
    }
}
