import SwiftUI

struct HolidayShelfView: View, Equatable {
    let shelf: HolidayOfferShelf
    let onSelect: (HolidayOffer) -> Void

    static let minimumCards = HolidayDiscoveryPlanner.minimumShelfCards
    private static let cardSpacing: CGFloat = 10

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.shelf == rhs.shelf
    }

    var body: some View {
        if shelf.items.count >= Self.minimumCards {
            shelfContent
        }
    }

    private var shelfContent: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            Text(shelf.title)
                .font(Theme.Typo.sectionTitle)
                .foregroundStyle(.primary)
                .padding(.horizontal, Theme.Spacing.l)
                .accessibilityAddTraits(.isHeader)
            cardsScroller
        }
        .padding(.bottom, Theme.Spacing.l)
    }

    private var cardsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: Self.cardSpacing) {
                ForEach(shelf.items) { item in
                    HolidayShelfCardView(offer: item.offer, presentation: item.presentation) {
                        onSelect(item.offer)
                    }
                    .equatable()
                }
            }
            .scrollTargetLayout()
            .frame(height: HolidayShelfCardView.cardHeight)
        }
        .frame(height: HolidayShelfCardView.cardHeight)
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
    }
}
