import SwiftUI

struct EventRowCard: View {
    let post: Post
    let tags: [TagPill]
    var isHighlighted: Bool = false
    var compactDateText: String? = nil
    let onSelect: (Post, String?) -> Void

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @State private var selectedShowtime: String?

    private static let borderOpacity: Double = 0.06
    private static let accentWashRadius: CGFloat = 220
    private static let badgeLineSpacing: CGFloat = 6

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            thumbnailView
            detailsButton
        }
        // Keep child tags and thumbnail fallback legible on the inverted dark card in Light mode.
        .environment(\.colorScheme, contentColorScheme)
        .padding(Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(cardBackground)
        .overlay(cardBorder)
        .shadow(
            color: showsHighlight ? Theme.Palette.Highlight.shadow(colorScheme) : .clear,
            radius: showsHighlight ? Theme.Palette.Highlight.shadowRadius : 0,
            x: 0,
            y: showsHighlight ? Theme.Palette.Highlight.shadowY : 0
        )
        .padding(.vertical, showsHighlight ? Theme.Palette.Highlight.verticalMargin : 0)
        .onChange(of: post.id) { _, _ in
            selectedShowtime = nil
        }
    }

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
    }

    @ViewBuilder
    private var cardBackground: some View {
        if showsHighlight {
            ZStack {
                LinearGradient(
                    colors: Theme.Palette.Highlight.backgroundColors(colorScheme),
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                highlightAccentWash
            }
            .clipShape(cardShape)
        } else {
            cardShape.fill(Color(.secondarySystemGroupedBackground))
        }
    }

    @ViewBuilder
    private var highlightAccentWash: some View {
        if let wash = Theme.Palette.Highlight.accentWash(colorScheme) {
            RadialGradient(
                colors: [wash, .clear],
                center: .topLeading,
                startRadius: 0,
                endRadius: Self.accentWashRadius
            )
        }
    }

    private var cardBorder: some View {
        cardShape.stroke(borderColor, lineWidth: borderWidth)
    }

    private var borderColor: Color {
        showsHighlight
            ? Theme.Palette.Highlight.stroke(colorScheme, badge: signalBadge)
            : Color.primary.opacity(Self.borderOpacity)
    }

    private var borderWidth: CGFloat {
        showsHighlight ? Theme.Palette.Highlight.strokeWidth(colorScheme) : 0.5
    }

    private var contentColorScheme: ColorScheme {
        showsHighlight ? .dark : colorScheme
    }

    private var showsHighlight: Bool {
        isHighlighted && post.is_sold_out != true && !EventSignalBadge.isCinemaSource(post.source)
    }

    private var signalBadge: EventSignalBadge? {
        guard showsHighlight else { return nil }
        return post.primarySignalBadge
    }

    private var signalBadgeStyle: Theme.Palette.SignalBadgeStyle? {
        guard let badge = signalBadge else { return nil }
        return Theme.Palette.signalBadge(badge, scheme: colorScheme, onInvertedSurface: true)
    }

    private var resolvedCompactDate: String? {
        guard let trimmed = compactDateText?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    private var titleLineLimit: Int {
        resolvedCompactDate == nil ? 3 : 2
    }

    private var thumbnailView: some View {
        EventRowThumbnail(
            post: post,
            showtimes: validShowtimes,
            selectedTime: $selectedShowtime,
            fallbackTime: fallbackTime
        ) {
            onSelect(post, effectiveSelectedTime)
        }
    }

    private var detailsButton: some View {
        Button {
            Haptics.selection()
            onSelect(post, effectiveSelectedTime)
        } label: {
            HStack(alignment: .center, spacing: Theme.Spacing.s) {
                textColumn
                trailingChevron
            }
            .frame(maxWidth: .infinity, minHeight: EventRowThumbnail.posterHeight, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var trailingChevron: some View {
        Image(systemName: "chevron.right")
            .font(.caption.weight(.semibold))
            .foregroundStyle(chevronStyle)
            .accessibilityHidden(true)
    }

    private var textColumn: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            titleText
            runDistanceLine
            Spacer(minLength: Theme.Spacing.s)
            bottomMetadataGroup
        }
        .frame(maxWidth: .infinity, minHeight: EventRowThumbnail.posterHeight, alignment: .topLeading)
    }

    @ViewBuilder
    private var bottomMetadataGroup: some View {
        if hasBottomMetadata {
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                compactDateLine
                venueLine
                badgesLine
            }
        }
    }

    @ViewBuilder
    private var compactDateLine: some View {
        if let dateText = resolvedCompactDate {
            Label(dateText, systemImage: "calendar")
                .font(.caption.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(compactDateStyle)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var runDistanceLine: some View {
        if let distance = localizedRunDistance {
            DistanceTag(
                label: distance,
                tint: showsHighlight ? Theme.Palette.Highlight.secondary : nil
            )
        }
    }

    @ViewBuilder
    private var badgesLine: some View {
        if showsBadgesLine {
            HStack(alignment: .center, spacing: Self.badgeLineSpacing) {
                signalBadgeTag
                storyBadgesStrip
            }
            .padding(.top, 2)
        }
    }

    @ViewBuilder
    private var signalBadgeTag: some View {
        if let badge = signalBadge {
            EventSignalBadgeView(badge: badge, onInvertedSurface: true)
        }
    }

    @ViewBuilder
    private var storyBadgesStrip: some View {
        if showsStoryBadges {
            StoryBadgesView(
                post: post,
                tags: tags,
                showsSponsored: false,
                truncatesOverflow: signalBadge != nil
            )
        }
    }

    private var titleText: some View {
        Text(post.eventInfo.title)
            .font(.headline)
            .foregroundStyle(titleStyle)
            .lineLimit(titleLineLimit)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var venueLine: some View {
        if let venue = resolvedVenue {
            Label(venue, systemImage: "mappin.and.ellipse")
                .font(.footnote)
                .foregroundStyle(secondaryStyle)
                .lineLimit(1)
        }
    }

    private var titleStyle: AnyShapeStyle {
        showsHighlight ? AnyShapeStyle(Theme.Palette.Highlight.title) : AnyShapeStyle(.primary)
    }

    private var secondaryStyle: AnyShapeStyle {
        showsHighlight ? AnyShapeStyle(Theme.Palette.Highlight.secondary) : AnyShapeStyle(.secondary)
    }

    private var chevronStyle: AnyShapeStyle {
        guard showsHighlight else { return AnyShapeStyle(.tertiary) }
        if let style = signalBadgeStyle {
            return AnyShapeStyle(style.foreground)
        }
        return AnyShapeStyle(Theme.Palette.Highlight.chevron)
    }

    private var compactDateStyle: AnyShapeStyle {
        showsHighlight ? AnyShapeStyle(Theme.Palette.Highlight.secondary) : AnyShapeStyle(Color.accentColor)
    }

    private var hasBottomMetadata: Bool {
        resolvedCompactDate != nil || resolvedVenue != nil || showsBadgesLine
    }

    private var validShowtimes: [String] {
        ProviderSortRank.validShowtimes(for: post)
    }

    private var fallbackTime: String {
        ProviderSortRank.effectiveTime(for: post) ?? "--:--"
    }

    private var effectiveSelectedTime: String? {
        if let selectedShowtime, validShowtimes.contains(selectedShowtime) {
            return selectedShowtime
        }
        return validShowtimes.first ?? ProviderSortRank.effectiveTime(for: post)
    }

    private var localizedRunDistance: String? {
        guard post.isRun, let raw = post.runDistance, !raw.isEmpty else { return nil }
        return Vocabulary.word(raw, language: region.languageCode) ?? raw
    }

    private var resolvedVenue: String? {
        let candidate = post.clubNight?.venue ?? (post.isRun ? post.runCity : post.eventInfo.venue)
        guard let trimmed = candidate?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    private var showsBadgesLine: Bool {
        signalBadge != nil || showsStoryBadges
    }

    private var showsStoryBadges: Bool {
        if post.is_sold_out == true { return true }
        let knownIds = Set(tags.map(\.id))
        return (post.tags ?? []).contains { knownIds.contains($0) }
    }
}
