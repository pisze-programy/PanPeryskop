import SwiftUI

/// Top filter bar of the map: picker pill (city / airport) + category-appropriate chips.
struct MapFilterBar: View {
    let category: MapCategory
    @ObservedObject var mapViewModel: MapViewModel
    @ObservedObject var tripsViewModel: TripsViewModel
    let onCityTap: () -> Void
    let onDayTap: () -> Void
    let onTripDayTap: () -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                switch category {
                case .events:
                    MapPickerPill(title: DayLabels.pill(offset: mapViewModel.selectedDayOffset), action: onDayTap)
                    MapPickerPill(title: mapViewModel.selectedCity.name, action: onCityTap)
                        .padding(.trailing, 12)
                    ForEach(mapViewModel.sortedTags) { tag in
                        eventChip(tag.label, selected: mapViewModel.isTagSelected(tag.id), badge: mapViewModel.tagCounts[tag.id] ?? 0) {
                            ProductAnalytics.filterChanged(surface: "map_local", filter: "tag", value: tag.id)
                            mapViewModel.toggleTag(tag.id)
                        }
                    }
                case .trips:
                    MapPickerPill(title: DayLabels.pill(offset: tripsViewModel.selectedDayOffset), action: onTripDayTap)
                    MapPickerPill(title: tripsViewModel.selectedCity.name, action: onCityTap)
                        .padding(.trailing, 12)
                    ForEach(tripsViewModel.sortedTags) { tag in
                        Chip(label: tag.label, isSelected: tripsViewModel.isTagSelected(tag.rawValue), badgeCount: tripsViewModel.tagCounts[tag.rawValue] ?? 0, showsBadgeWhenEmpty: true) {
                            ProductAnalytics.filterChanged(surface: "map_europe", filter: "tag", value: tag.rawValue)
                            tripsViewModel.toggleTag(tag.rawValue)
                        }
                    }
                }
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, 6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func eventChip(_ label: String, selected: Bool, badge: Int, action: @escaping () -> Void) -> some View {
        Chip(label: label, isSelected: selected, badgeCount: badge, showsBadgeWhenEmpty: true, action: action)
    }
}