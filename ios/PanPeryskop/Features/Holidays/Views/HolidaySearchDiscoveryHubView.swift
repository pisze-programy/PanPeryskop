import SwiftUI

struct HolidaySearchDiscoveryHubView: View {
    let hub: HolidaySearchDiscoveryHubData
    let bottomContentInset: CGFloat
    let onSelectOffer: (HolidayOffer) -> Void
    let onSelectQuery: (String) -> Void

    private static let categorySpacing: CGFloat = 8
    private static let categoryVerticalChrome: CGFloat = 20

    @ScaledMetric(relativeTo: .subheadline) private var categoryLabelHeight: CGFloat = 22

    private var categoryScrollerHeight: CGFloat {
        categoryLabelHeight + Self.categoryVerticalChrome
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                themesSection
                recommendedSection
                popularCountriesSection
                valueSection
                countryShelvesSection
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var themesSection: some View {
        if !hub.themes.isEmpty {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                sectionHeader("Tematy")
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: Self.categorySpacing) {
                        ForEach(hub.themes) { theme in
                            DiscoveryCategoryTileView(category: theme) {
                                onSelectQuery(theme.query)
                            }
                        }
                    }
                }
                .frame(height: categoryScrollerHeight)
                .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    @ViewBuilder
    private var recommendedSection: some View {
        if let shelf = hub.recommendedShelf {
            HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
                .equatable()
        }
    }

    @ViewBuilder
    private var popularCountriesSection: some View {
        if hub.popularCountries.count >= HolidayDiscoveryPlanner.minimumShelfCards {
            HolidayCountryTilesShelf(
                title: "Popularne kierunki",
                countries: hub.popularCountries
            ) { country in
                onSelectQuery(country)
            }
            .equatable()
        }
    }

    @ViewBuilder
    private var valueSection: some View {
        if let shelf = hub.valueShelf {
            HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
                .equatable()
        }
    }

    private var countryShelvesSection: some View {
        ForEach(hub.countryShelves) { shelf in
            HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
                .equatable()
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(Theme.Typo.sectionTitle)
            .foregroundStyle(.primary)
            .padding(.horizontal, Theme.Spacing.l)
            .accessibilityAddTraits(.isHeader)
    }
}
