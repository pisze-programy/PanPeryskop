import SwiftUI

struct HolidaySearchDiscoveryHubView: View {
    let hub: HolidaySearchDiscoveryHubData
    let bottomContentInset: CGFloat
    let onSelectOffer: (HolidayOffer) -> Void
    let onSelectQuery: (String) -> Void

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                popularCountriesSection
                recommendedSection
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
    private var recommendedSection: some View {
        if let shelf = hub.recommendedShelf {
            HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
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
}
