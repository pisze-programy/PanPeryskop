import SwiftUI

struct HolidaySearchHubSkeletonView: View {
    let bottomContentInset: CGFloat

    private static let presetWidths: [CGFloat] = [108, 102, 94, 88, 96]
    private static let presetHeight: CGFloat = 34
    private static let tileCount = 3
    private static let shelfCardCount = 3
    private static let cardSpacing: CGFloat = 10
    private static let borderOpacity: Double = 0.06
    private static let textHorizontalPadding: CGFloat = 10
    private static let textVerticalPadding: CGFloat = 7

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                presetChipsRow
                countryTilesSkeletonSection
                shelfSkeletonSection(titleWidth: 138)
                shelfSkeletonSection(titleWidth: 176)
            }
            .skeletonPulse()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
        .accessibilityHidden(true)
    }

    private var presetChipsRow: some View {
        HStack(spacing: Theme.Spacing.s) {
            ForEach(Array(Self.presetWidths.enumerated()), id: \.offset) { _, width in
                SkeletonBlock(
                    width: width,
                    height: Self.presetHeight,
                    radius: Self.presetHeight / 2
                )
            }
        }
        .padding(.horizontal, Theme.Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipped()
        .padding(.bottom, Theme.Spacing.m)
    }

    private var countryTilesSkeletonSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            SkeletonBlock(width: 152, height: 18, radius: 5)
                .padding(.horizontal, Theme.Spacing.l)
            HStack(spacing: Self.cardSpacing) {
                ForEach(0..<Self.tileCount, id: \.self) { _ in
                    SkeletonBlock(
                        width: HolidayCountryTileView.cardWidth,
                        height: HolidayCountryTileView.cardHeight,
                        radius: Theme.Radius.card
                    )
                }
            }
            .padding(.horizontal, Theme.Spacing.l)
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipped()
        }
        .padding(.bottom, Theme.Spacing.l)
    }

    private func shelfSkeletonSection(titleWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            SkeletonBlock(width: titleWidth, height: 18, radius: 5)
                .padding(.horizontal, Theme.Spacing.l)
            HStack(spacing: Self.cardSpacing) {
                ForEach(0..<Self.shelfCardCount, id: \.self) { _ in
                    shelfSkeletonCard
                }
            }
            .padding(.horizontal, Theme.Spacing.l)
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipped()
        }
        .padding(.bottom, Theme.Spacing.l)
    }

    private var shelfSkeletonCard: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return VStack(spacing: 0) {
            Rectangle()
                .fill(Color(.systemGray5))
                .frame(width: HolidayShelfCardView.cardWidth, height: HolidayShelfCardView.artworkHeight)
            shelfCardTextSkeleton
        }
        .frame(width: HolidayShelfCardView.cardWidth, height: HolidayShelfCardView.cardHeight, alignment: .top)
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
    }

    private var shelfCardTextSkeleton: some View {
        VStack(alignment: .leading, spacing: 6) {
            SkeletonBlock(width: 72, height: 10, radius: 3)
            SkeletonBlock(width: 118, height: 12, radius: 4)
            Spacer(minLength: 4)
            SkeletonBlock(width: 84, height: 12, radius: 4)
        }
        .padding(.horizontal, Self.textHorizontalPadding)
        .padding(.vertical, Self.textVerticalPadding)
        .frame(width: HolidayShelfCardView.cardWidth, height: HolidayShelfCardView.textStackHeight, alignment: .topLeading)
    }
}
