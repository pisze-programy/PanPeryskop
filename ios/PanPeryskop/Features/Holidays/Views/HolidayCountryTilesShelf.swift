import SwiftUI

struct HolidayCountryTilesShelf: View, Equatable {
    let title: String
    let countries: [HolidayCountryFacet]
    let onSelectCountry: (String) -> Void

    private static let cardSpacing: CGFloat = 10

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.title == rhs.title && lhs.countries == rhs.countries
    }

    var body: some View {
        if countries.count >= HolidayDiscoveryPlanner.minimumShelfCards {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                Text(title)
                    .font(Theme.Typo.sectionTitle)
                    .foregroundStyle(.primary)
                    .padding(.horizontal, Theme.Spacing.l)
                    .accessibilityAddTraits(.isHeader)
                tilesScroller
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    private var tilesScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: Self.cardSpacing) {
                ForEach(countries) { facet in
                    HolidayCountryTileView(facet: facet) {
                        onSelectCountry(facet.country)
                    }
                    .equatable()
                }
            }
            .scrollTargetLayout()
            .frame(height: HolidayCountryTileView.cardHeight)
        }
        .frame(height: HolidayCountryTileView.cardHeight)
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
    }
}
