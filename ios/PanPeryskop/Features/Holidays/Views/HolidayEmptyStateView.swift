import SwiftUI

struct HolidayEmptyStateView: View {
    let fallbackShelves: [HolidayOfferShelf]
    let filter: HolidayFilterState
    let todayIso: String
    let referenceYear: Int
    let onSelectOffer: (HolidayOffer) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.l) {
            EmptyState(
                icon: "beach.umbrella.fill",
                title: "Brak ofert dla wybranych filtrów",
                message: "Usuń część filtrów powyżej lub sprawdź polecane oferty."
            )
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.m)

            ForEach(fallbackShelves) { shelf in
                HolidayShelfView(
                    shelf: shelf,
                    filter: filter,
                    todayIso: todayIso,
                    referenceYear: referenceYear,
                    onSelect: onSelectOffer
                )
                .equatable()
            }
        }
    }
}
