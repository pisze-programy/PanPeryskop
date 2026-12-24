import SwiftUI

struct HolidaySearchDiscoveryHubView: View {
    let hub: HolidaySearchDiscoveryHubData
    let bottomContentInset: CGFloat
    let onSelectOffer: (HolidayOffer) -> Void
    let onSelectQuery: (String) -> Void

    private struct QuickPreset: Identifiable {
        let id: String
        let title: String
        let query: String
        let systemImage: String
    }

    private static let presetHeight: CGFloat = 34
    private static let presetBorderOpacity: Double = 0.08
    private static let quickPresets: [QuickPreset] = [
        QuickPreset(id: "all_inclusive", title: "All Inclusive", query: "All Inclusive", systemImage: "fork.knife"),
        QuickPreset(id: "last_minute", title: "Last Minute", query: "Last Minute", systemImage: "bolt.fill"),
        QuickPreset(id: "deals", title: "Okazje -%", query: "Okazje", systemImage: "tag.fill"),
        QuickPreset(id: "exotic", title: "Egzotyka", query: "Egzotyka", systemImage: "sun.horizon.fill"),
        QuickPreset(id: "city_break", title: "City Break", query: "City Break", systemImage: "building.2.fill"),
        QuickPreset(id: "five_stars", title: "5★", query: "5 gwiazdek", systemImage: "star.fill"),
    ]

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                quickPresetsSection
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

    private var quickPresetsSection: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                ForEach(Self.quickPresets) { preset in
                    presetChipButton(preset)
                }
            }
            .padding(.vertical, 1)
        }
        .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
        .padding(.bottom, Theme.Spacing.m)
    }

    private func presetChipButton(_ preset: QuickPreset) -> some View {
        Button {
            Haptics.selection()
            onSelectQuery(preset.query)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: preset.systemImage)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                Text(preset.title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(height: Self.presetHeight)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(Color.primary.opacity(Self.presetBorderOpacity), lineWidth: 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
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
