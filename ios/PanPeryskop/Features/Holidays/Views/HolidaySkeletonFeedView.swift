import SwiftUI

struct HolidaySkeletonFeedView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.l) {
            shelfSkeleton
            rowsSkeleton
        }
        .padding(.top, Theme.Spacing.s)
        .accessibilityHidden(true)
    }

    private var shelfSkeleton: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            SkeletonBlock(width: 120, height: 18, radius: 6)
                .padding(.horizontal, Theme.Spacing.l)
            HStack(spacing: 10) {
                ForEach(0..<3, id: \.self) { _ in
                    SkeletonBlock(
                        width: HolidayShelfCardView.cardWidth,
                        height: HolidayShelfCardView.cardHeight,
                        radius: Theme.Radius.card
                    )
                }
            }
            .padding(.horizontal, Theme.Spacing.l)
        }
        .skeletonPulse()
    }

    private var rowsSkeleton: some View {
        VStack(spacing: Theme.Spacing.s) {
            ForEach(0..<5, id: \.self) { _ in
                rowPlaceholder
            }
        }
        .padding(.horizontal, Theme.Spacing.l)
        .skeletonPulse()
    }

    private var rowPlaceholder: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            SkeletonBlock(
                width: HolidayOfferThumbnail.defaultSize,
                height: HolidayOfferThumbnail.defaultSize,
                radius: 10
            )
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                SkeletonBlock(width: 130, height: 12, radius: 4)
                SkeletonBlock(height: 16, radius: 4)
                SkeletonBlock(width: 90, height: 12, radius: 4)
                Spacer(minLength: 4)
                SkeletonBlock(height: 14, radius: 4)
            }
            .frame(height: HolidayOfferThumbnail.defaultSize)
        }
        .padding(Theme.Spacing.m)
        .background(
            Color(.secondarySystemGroupedBackground),
            in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        )
    }
}
