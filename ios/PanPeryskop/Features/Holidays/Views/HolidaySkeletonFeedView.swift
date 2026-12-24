import SwiftUI

struct HolidaySkeletonCardView: View {
    var showsPills: Bool = true

    private static let borderOpacity: Double = 0.06
    private static let pillCornerRadius: CGFloat = 8
    private static let pillHeight: CGFloat = 26

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        VStack(alignment: .leading, spacing: 10) {
            cardTopRow
            if showsPills {
                cardPillsRow
            }
        }
        .padding(Theme.Spacing.m)
        .background(Color(.secondarySystemGroupedBackground), in: shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
    }

    private var cardTopRow: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            SkeletonBlock(
                width: HolidayOfferThumbnail.defaultSize,
                height: HolidayOfferThumbnail.defaultSize,
                radius: 10
            )
            VStack(alignment: .leading, spacing: 7) {
                SkeletonBlock(width: 132, height: 11, radius: 4)
                SkeletonBlock(height: 15, radius: 4)
                SkeletonBlock(width: 96, height: 11, radius: 4)
                Spacer(minLength: 4)
                HStack {
                    SkeletonBlock(width: 116, height: 11, radius: 4)
                    Spacer(minLength: 8)
                    SkeletonBlock(width: 72, height: 14, radius: 4)
                }
            }
            .frame(height: HolidayOfferThumbnail.defaultSize)
        }
    }

    private var cardPillsRow: some View {
        HStack(spacing: 8) {
            SkeletonBlock(width: 144, height: Self.pillHeight, radius: Self.pillCornerRadius)
            SkeletonBlock(width: 124, height: Self.pillHeight, radius: Self.pillCornerRadius)
            Spacer(minLength: 0)
        }
    }
}

struct HolidaySkeletonFeedView: View {
    private static let cardCount = 6

    var body: some View {
        VStack(spacing: Theme.Spacing.s) {
            ForEach(0..<Self.cardCount, id: \.self) { index in
                HolidaySkeletonCardView(showsPills: index != 3)
            }
        }
        .skeletonPulse()
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.xs)
        .accessibilityHidden(true)
    }
}
