import SwiftUI

struct HolidayInspirationsShelfView: View, Equatable {
    enum Layout: Equatable, Sendable {
        case horizontalShelf
        case twoColumnGrid
    }

    let section: HolidayInspirationSection
    let layout: Layout
    let onSelectInspiration: (HolidayInspiration) -> Void

    private static let cardSpacing: CGFloat = 10
    private static let gridColumns: [GridItem] = [
        GridItem(.flexible(), spacing: cardSpacing),
        GridItem(.flexible(), spacing: cardSpacing),
    ]

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.section == rhs.section && lhs.layout == rhs.layout
    }

    var body: some View {
        if !section.tiles.isEmpty {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                headerRow
                tilesContent
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    private var headerRow: some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.s) {
            Text(section.title)
                .font(Theme.Typo.sectionTitle)
                .foregroundStyle(.primary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 4)
            trailingHeaderLabel
        }
        .padding(.horizontal, Theme.Spacing.l)
    }

    @ViewBuilder
    private var trailingHeaderLabel: some View {
        if let trailingLabel = section.trailingLabel {
            Text(trailingLabel)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var tilesContent: some View {
        switch layout {
        case .horizontalShelf:
            horizontalScroller
        case .twoColumnGrid:
            twoColumnGrid
        }
    }

    private var horizontalScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: Self.cardSpacing) {
                ForEach(section.tiles) { tile in
                    HolidayInspirationTileView(tile: tile, style: .shelf) {
                        onSelectInspiration(tile.inspiration)
                    }
                    .equatable()
                }
            }
            .scrollTargetLayout()
            .frame(height: HolidayInspirationTileView.shelfHeight)
        }
        .frame(height: HolidayInspirationTileView.shelfHeight)
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
    }

    private var twoColumnGrid: some View {
        LazyVGrid(columns: Self.gridColumns, spacing: Self.cardSpacing) {
            ForEach(section.tiles) { tile in
                HolidayInspirationTileView(tile: tile, style: .grid) {
                    onSelectInspiration(tile.inspiration)
                }
                .equatable()
            }
        }
        .padding(.horizontal, Theme.Spacing.l)
    }
}
