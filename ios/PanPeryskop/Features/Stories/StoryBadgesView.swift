import SwiftUI

struct StoryBadgesView: View {
    let post: Post
    let tags: [TagPill]
    var showsSponsored: Bool = true
    var truncatesOverflow: Bool = false
    var singleLineMode: Bool = false
    var tagLabelById: [String: String]? = nil
    var onInvertedSurface: Bool = false

    @Environment(\.colorScheme) private var colorScheme
    @State private var showPriceInfo = false

    var body: some View {
        badgeContainer(for: badgeItems)
    }

    @ViewBuilder
    private func badgeContainer(for items: [EventBadge]) -> some View {
        if !items.isEmpty {
            withPriceInfoSheetIfNeeded(badgeStrip(items))
        }
    }

    @ViewBuilder
    private func withPriceInfoSheetIfNeeded<Content: View>(_ content: Content) -> some View {
        if includesSponsoredBadge {
            content.sheet(isPresented: $showPriceInfo) {
                PriceInfoSheet()
            }
        } else {
            content
        }
    }

    @ViewBuilder
    private func badgeStrip(_ items: [EventBadge]) -> some View {
        if singleLineMode || truncatesOverflow {
            singleLineBadgeRow(items)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            scrollableBadgeRow(badgesHStack(items))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func scrollableBadgeRow(_ row: some View) -> some View {
        ViewThatFits(in: .horizontal) {
            row
            ScrollView(.horizontal, showsIndicators: false) {
                row
            }
        }
    }

    @ViewBuilder
    private func singleLineBadgeRow(_ items: [EventBadge]) -> some View {
        if let first = items.first, first.id == "sponsored" {
            sponsoredSingleLineRow(sponsored: first, rest: Array(items.dropFirst()))
        } else if let line = joinedBadgeText(items) {
            line
                .font(.caption2)
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }

    private func sponsoredSingleLineRow(sponsored: EventBadge, rest: [EventBadge]) -> some View {
        HStack(spacing: Theme.Spacing.s) {
            badgeView(sponsored)
                .fixedSize(horizontal: true, vertical: false)
            trailingBadgeText(rest)
        }
    }

    @ViewBuilder
    private func trailingBadgeText(_ items: [EventBadge]) -> some View {
        if let line = joinedBadgeText(items) {
            separatorDot
            line
                .font(.caption2)
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }

    private func joinedBadgeText(_ items: [EventBadge]) -> Text? {
        guard let first = items.first else { return nil }
        let separator = Text("  •  ").foregroundStyle(separatorColor)
        return items.dropFirst().reduce(badgeTextSegment(first)) { partial, badge in
            Text("\(partial)\(separator)\(badgeTextSegment(badge))")
        }
    }

    private func badgeTextSegment(_ badge: EventBadge) -> Text {
        Text("\(Image(systemName: badge.icon)) \(badge.text)")
            .foregroundStyle(badge.color)
    }

    private struct EventBadge: Identifiable {
        let id: String
        let text: String
        let icon: String
        let color: Color
    }

    private var neutralColor: Color {
        Theme.Palette.neutral(onInvertedSurface ? .dark : colorScheme)
    }

    private var separatorColor: Color {
        onInvertedSurface ? Theme.Palette.Highlight.secondary : .secondary
    }

    private var separatorDot: some View {
        Text("•")
            .font(.caption2)
            .foregroundColor(separatorColor)
    }

    private var badgeItems: [EventBadge] {
        let color = neutralColor
        var items: [EventBadge] = []
        if includesSponsoredBadge {
            items.append(EventBadge(id: "sponsored", text: "SPONSOROWANE", icon: "megaphone.fill", color: color))
        }
        if post.is_sold_out == true {
            items.append(EventBadge(id: "soldout", text: "WYPRZEDANE", icon: "xmark.circle.fill", color: .red))
        }
        items.append(contentsOf: tagBadges(neutralColor: color))
        return items
    }

    private var includesSponsoredBadge: Bool {
        showsSponsored && post.is_sponsored == true
    }

    private func tagBadges(neutralColor: Color) -> [EventBadge] {
        (post.tags ?? []).compactMap { tagId in
            guard let label = tagBadgeLabel(tagId) else { return nil }
            return EventBadge(id: "tag-\(tagId)", text: label.uppercased(), icon: "tag.fill", color: neutralColor)
        }
    }

    private func badgesHStack(_ items: [EventBadge]) -> some View {
        HStack(spacing: Theme.Spacing.s) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, badge in
                badgeEntry(index: index, badge: badge)
            }
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder
    private func badgeEntry(index: Int, badge: EventBadge) -> some View {
        if index > 0 {
            separatorDot
        }
        badgeView(badge)
    }

    @ViewBuilder
    private func badgeView(_ badge: EventBadge) -> some View {
        if badge.id == "sponsored" {
            Button {
                Haptics.selection()
                showPriceInfo = true
            } label: {
                badgeLabel(badge)
            }
            .buttonStyle(.plain)
        } else {
            badgeLabel(badge)
        }
    }

    private func badgeLabel(_ badge: EventBadge) -> some View {
        Label(badge.text, systemImage: badge.icon)
            .font(.caption2)
            .foregroundColor(badge.color)
    }

    private func tagBadgeLabel(_ id: String) -> String? {
        if let tagLabelById {
            return tagLabelById[id]
        }
        return tags.first(where: { $0.id == id })?.label
    }
}
