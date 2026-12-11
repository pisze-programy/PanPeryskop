import SwiftUI

struct HolidayEmptyStateView: View {
    let fallbackShelves: [HolidayOfferShelf]
    let canClearFilters: Bool
    let onClearFilters: () -> Void
    let onSelectOffer: (HolidayOffer) -> Void

    static func copy(
        canClearFilters: Bool,
        hasFallbackShelves: Bool
    ) -> (title: String, message: String) {
        if canClearFilters && hasFallbackShelves {
            return (
                "Brak ofert dla wybranych filtrów",
                "Usuń część filtrów powyżej lub sprawdź polecane oferty."
            )
        }
        if canClearFilters {
            return (
                "Brak ofert dla wybranych filtrów",
                "Usuń część filtrów powyżej, aby zobaczyć dostępne wycieczki."
            )
        }
        if hasFallbackShelves {
            return (
                "Brak ofert z tego lotniska",
                "Zmień lotnisko wylotu lub sprawdź polecane oferty."
            )
        }
        return (
            "Brak ofert z tego lotniska",
            "Zmień lotnisko wylotu, aby zobaczyć dostępne wycieczki."
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.l) {
            emptyHeader
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.m)

            ForEach(fallbackShelves) { shelf in
                HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
                    .equatable()
            }
        }
    }

    private var emptyHeader: some View {
        let texts = Self.copy(
            canClearFilters: canClearFilters,
            hasFallbackShelves: !fallbackShelves.isEmpty
        )
        return VStack(spacing: Theme.Spacing.s) {
            EmptyState(
                icon: "beach.umbrella.fill",
                title: texts.title,
                message: texts.message
            )
            clearFiltersButton
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var clearFiltersButton: some View {
        if canClearFilters {
            Button("Wyczyść filtry") {
                Haptics.selection()
                onClearFilters()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.accentColor)
            .buttonStyle(.plain)
            .padding(.top, -Theme.Spacing.s)
        }
    }
}
