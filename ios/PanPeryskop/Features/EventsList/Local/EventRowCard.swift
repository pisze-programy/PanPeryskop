import SwiftUI

struct EventRowCard: View, Equatable {
    let post: Post
    let tags: [TagPill]
    var isHighlighted: Bool = false
    var compactDateText: String? = nil
    var tagLabelById: [String: String]? = nil
    var visibleTagIdSet: Set<String>? = nil
    let onSelect: (Post, String?) -> Void

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @State private var selectedShowtime: String?

    private static let borderOpacity: Double = 0.06
    private static let accentWashRadius: CGFloat = 220
    private static let badgeLineSpacing: CGFloat = 6

    private struct RowMetrics {
        let showsHighlight: Bool
        let signalBadge: EventSignalBadge?
        let validShowtimes: [String]
        let hasStoryBadges: Bool
        let compactDate: String?
        let venue: String?

        var showsBadgesLine: Bool {
            signalBadge != nil || hasStoryBadges
        }

        var hasBottomMetadata: Bool {
            compactDate != nil || venue != nil || showsBadgesLine
        }

        var titleLineLimit: Int {
            compactDate == nil ? 3 : 2
        }
    }

    nonisolated static func == (lhs: EventRowCard, rhs: EventRowCard) -> Bool {
        lhs.isHighlighted == rhs.isHighlighted
            && lhs.compactDateText == rhs.compactDateText
            && lhs.post == rhs.post
            && lhs.tags == rhs.tags
            && lhs.tagLabelById == rhs.tagLabelById
            && lhs.visibleTagIdSet == rhs.visibleTagIdSet
    }

    var body: some View {
        let highlighted = showsHighlight
        let signalBadge = highlighted ? post.primarySignalBadge : nil
        let validShowtimes = ProviderSortRank.validShowtimes(for: post)
        let hasStoryBadges = computeHasStoryBadges()
        let metrics = RowMetrics(
            showsHighlight: highlighted,
            signalBadge: signalBadge,
            validShowtimes: validShowtimes,
            hasStoryBadges: hasStoryBadges,
            compactDate: resolvedCompactDate,
            venue: resolvedVenue
        )
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            thumbnailView(metrics)
            detailsButton(metrics)
        }
        .padding(Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { cardBackground(highlighted: highlighted) }
        .overlay(cardBorder(highlighted: highlighted, badge: signalBadge))
        .padding(.vertical, highlighted ? Theme.Palette.Highlight.verticalMargin : 0)
        .onChange(of: post.id) { _, _ in
            selectedShowtime = nil
        }
    }

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
    }

    @ViewBuilder
    private func cardBackground(highlighted: Bool) -> some View {
        if highlighted {
            cardShape
                .fill(highlightLinearGradient)
                .shadow(
                    color: Theme.Palette.Highlight.shadow(colorScheme),
                    radius: Theme.Palette.Highlight.shadowRadius,
                    x: 0,
                    y: Theme.Palette.Highlight.shadowY
                )
                .overlay { highlightAccentWash }
        } else {
            cardShape.fill(Color(.secondarySystemGroupedBackground))
        }
    }

    private var highlightLinearGradient: LinearGradient {
        LinearGradient(
            colors: Theme.Palette.Highlight.backgroundColors(colorScheme),
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    @ViewBuilder
    private var highlightAccentWash: some View {
        if let wash = Theme.Palette.Highlight.accentWash(colorScheme) {
            cardShape.fill(
                RadialGradient(
                    colors: [wash, .clear],
                    center: .topLeading,
                    startRadius: 0,
                    endRadius: Self.accentWashRadius
                )
            )
        }
    }

    private func cardBorder(highlighted: Bool, badge: EventSignalBadge?) -> some View {
        cardShape.stroke(borderColor(highlighted: highlighted, badge: badge), lineWidth: borderWidth(highlighted: highlighted))
    }

    private func borderColor(highlighted: Bool, badge: EventSignalBadge?) -> Color {
        highlighted
            ? Theme.Palette.Highlight.stroke(colorScheme, badge: badge)
            : Color.primary.opacity(Self.borderOpacity)
    }

    private func borderWidth(highlighted: Bool) -> CGFloat {
        highlighted ? Theme.Palette.Highlight.strokeWidth(colorScheme) : 0.5
    }

    private var showsHighlight: Bool {
        isHighlighted && post.is_sold_out != true && !EventSignalBadge.isCinemaSource(post.source)
    }

    private func signalBadgeStyle(for badge: EventSignalBadge?) -> Theme.Palette.SignalBadgeStyle? {
        guard let badge else { return nil }
        return Theme.Palette.signalBadge(badge, scheme: colorScheme, onInvertedSurface: true)
    }

    private var resolvedCompactDate: String? {
        guard let trimmed = compactDateText?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    private func thumbnailView(_ metrics: RowMetrics) -> some View {
        EventRowThumbnail(
            post: post,
            showtimes: metrics.validShowtimes,
            selectedTime: $selectedShowtime,
            fallbackTime: fallbackTime,
            onInvertedSurface: metrics.showsHighlight
        ) {
            onSelect(post, effectiveSelectedTime(from: metrics.validShowtimes))
        }
    }

    private func detailsButton(_ metrics: RowMetrics) -> some View {
        Button {
            Haptics.selection()
            onSelect(post, effectiveSelectedTime(from: metrics.validShowtimes))
        } label: {
            HStack(alignment: .center, spacing: Theme.Spacing.s) {
                textColumn(metrics)
                trailingChevron(metrics)
            }
            .frame(maxWidth: .infinity, minHeight: EventRowThumbnail.posterHeight, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func trailingChevron(_ metrics: RowMetrics) -> some View {
        Image(systemName: "chevron.right")
            .font(.caption.weight(.semibold))
            .foregroundStyle(chevronStyle(metrics))
            .accessibilityHidden(true)
    }

    private func textColumn(_ metrics: RowMetrics) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            titleText(metrics)
            runDistanceLine(highlighted: metrics.showsHighlight)
            Spacer(minLength: Theme.Spacing.s)
            bottomMetadataGroup(metrics)
        }
        .frame(maxWidth: .infinity, minHeight: EventRowThumbnail.posterHeight, alignment: .topLeading)
    }

    @ViewBuilder
    private func bottomMetadataGroup(_ metrics: RowMetrics) -> some View {
        if metrics.hasBottomMetadata {
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                compactDateLine(metrics)
                venueLine(metrics)
                badgesLine(metrics)
            }
        }
    }

    @ViewBuilder
    private func compactDateLine(_ metrics: RowMetrics) -> some View {
        if let dateText = metrics.compactDate {
            Label(dateText, systemImage: "calendar")
                .font(.caption.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(compactDateStyle(highlighted: metrics.showsHighlight))
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private func runDistanceLine(highlighted: Bool) -> some View {
        if let distance = localizedRunDistance {
            DistanceTag(
                label: distance,
                tint: highlighted ? Theme.Palette.Highlight.secondary : nil
            )
        }
    }

    @ViewBuilder
    private func badgesLine(_ metrics: RowMetrics) -> some View {
        if metrics.showsBadgesLine {
            HStack(alignment: .center, spacing: Self.badgeLineSpacing) {
                signalBadgeTag(metrics.signalBadge)
                storyBadgesStrip(metrics)
            }
            .padding(.top, 2)
        }
    }

    @ViewBuilder
    private func signalBadgeTag(_ badge: EventSignalBadge?) -> some View {
        if let badge {
            EventSignalBadgeView(badge: badge, onInvertedSurface: true)
        }
    }

    @ViewBuilder
    private func storyBadgesStrip(_ metrics: RowMetrics) -> some View {
        if metrics.hasStoryBadges {
            StoryBadgesView(
                post: post,
                tags: tags,
                showsSponsored: false,
                truncatesOverflow: metrics.signalBadge != nil,
                singleLineMode: true,
                tagLabelById: tagLabelById,
                onInvertedSurface: metrics.showsHighlight
            )
        }
    }

    private func titleText(_ metrics: RowMetrics) -> some View {
        Text(post.eventInfo.title)
            .font(.headline)
            .foregroundStyle(titleStyle(highlighted: metrics.showsHighlight))
            .lineLimit(metrics.titleLineLimit)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private func venueLine(_ metrics: RowMetrics) -> some View {
        if let venue = metrics.venue {
            Label(venue, systemImage: "mappin.and.ellipse")
                .font(.footnote)
                .foregroundStyle(secondaryStyle(highlighted: metrics.showsHighlight))
                .lineLimit(1)
        }
    }

    private func titleStyle(highlighted: Bool) -> AnyShapeStyle {
        highlighted ? AnyShapeStyle(Theme.Palette.Highlight.title) : AnyShapeStyle(.primary)
    }

    private func secondaryStyle(highlighted: Bool) -> AnyShapeStyle {
        highlighted ? AnyShapeStyle(Theme.Palette.Highlight.secondary) : AnyShapeStyle(.secondary)
    }

    private func chevronStyle(_ metrics: RowMetrics) -> AnyShapeStyle {
        guard metrics.showsHighlight else { return AnyShapeStyle(.tertiary) }
        if let style = signalBadgeStyle(for: metrics.signalBadge) {
            return AnyShapeStyle(style.foreground)
        }
        return AnyShapeStyle(Theme.Palette.Highlight.chevron)
    }

    private func compactDateStyle(highlighted: Bool) -> AnyShapeStyle {
        highlighted ? AnyShapeStyle(Theme.Palette.Highlight.secondary) : AnyShapeStyle(Color.accentColor)
    }

    private var fallbackTime: String {
        ProviderSortRank.effectiveTime(for: post) ?? "--:--"
    }

    private func effectiveSelectedTime(from showtimes: [String]) -> String? {
        if let selectedShowtime, showtimes.contains(selectedShowtime) {
            return selectedShowtime
        }
        return showtimes.first ?? ProviderSortRank.effectiveTime(for: post)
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

    private func computeHasStoryBadges() -> Bool {
        if post.is_sold_out == true { return true }
        guard let postTags = post.tags, !postTags.isEmpty else { return false }
        if let visibleTagIdSet {
            return postTags.contains { visibleTagIdSet.contains($0) }
        }
        if let tagLabelById {
            return postTags.contains { tagLabelById[$0] != nil }
        }
        let knownIds = Set(tags.map(\.id))
        return postTags.contains { knownIds.contains($0) }
    }
}
