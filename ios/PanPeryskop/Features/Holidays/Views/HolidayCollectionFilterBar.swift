import SwiftUI

struct HolidayCollectionFilterBar: View {
    let originCityLabel: String
    let isAirportActive: Bool
    let filter: HolidayFilterState
    let availableQuickChips: [HolidayQuickChip]
    let showsDealsChip: Bool
    let onAirportTap: () -> Void
    let onSelectSort: (HolidaySortOption) -> Void
    let onToggleQuickChip: (HolidayQuickChip) -> Void
    let onToggleTripType: (HolidayTripTypeFilter) -> Void
    let onRemoveBoard: (HolidayBoardFilter) -> Void
    let onRemoveNights: (HolidayNightsBucket) -> Void
    let onClearStars: () -> Void
    let onClearRating: () -> Void
    let onClearMaxPrice: () -> Void

    @Environment(\.region) private var region

    private static let borderOpacity: Double = 0.08

    var body: some View {
        VStack(spacing: 0) {
            chipsScroller
            Divider()
        }
        .background(Color(.systemGroupedBackground))
    }

    private var chipsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                airportChip
                sortMenuChip
                activeDismissibleChips
                inactiveQuickChips
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.vertical, Theme.Spacing.s)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var airportChip: some View {
        Button {
            Haptics.selection()
            onAirportTap()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "airplane")
                    .font(.caption2.weight(.semibold))
                Text(originCityLabel)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(isAirportActive ? Color.accentColor : Color.primary)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(airportBorderColor, lineWidth: isAirportActive ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Lotnisko wylotu: \(originCityLabel)")
    }

    private var visibleSortOptions: [HolidaySortOption] {
        HolidaySortOption.visibleOptions(showsDealsChip: showsDealsChip, currentSort: filter.sort)
    }

    private var sortMenuChip: some View {
        Menu {
            ForEach(visibleSortOptions) { option in
                Button {
                    Haptics.selection()
                    onSelectSort(option)
                } label: {
                    sortMenuOptionLabel(option)
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(filter.sort.label)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(filter.sort == .cheapest ? Color.primary : Color.accentColor)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .id(filter.sort.rawValue)
        .fixedSize(horizontal: true, vertical: false)
        .transaction { $0.animation = nil }
    }

    @ViewBuilder
    private func sortMenuOptionLabel(_ option: HolidaySortOption) -> some View {
        if filter.sort == option {
            Label(option.label, systemImage: "checkmark")
        } else {
            Text(option.label)
        }
    }

    @ViewBuilder
    private var activeDismissibleChips: some View {
        ForEach(selectedTripTypes) { tripType in
            HolidayFilterChip(title: tripType.label, isSelected: true, showsDismissCross: true) {
                onToggleTripType(tripType)
            }
        }
        ForEach(selectedBoards) { board in
            HolidayFilterChip(title: board.label, isSelected: true, showsDismissCross: true) {
                onRemoveBoard(board)
            }
        }
        if let stars = filter.minStars {
            let label = stars == .fourPlus ? "Min. 4★" : stars.label
            HolidayFilterChip(title: label, isSelected: true, showsDismissCross: true, action: onClearStars)
        }
        if let rating = filter.minRating {
            HolidayFilterChip(title: rating.label(for: region), isSelected: true, showsDismissCross: true, action: onClearRating)
        }
        ForEach(selectedNights) { bucket in
            HolidayFilterChip(title: bucket.label, isSelected: true, showsDismissCross: true) {
                onRemoveNights(bucket)
            }
        }
        if let maxPrice = filter.maxPricePLN {
            HolidayFilterChip(
                title: "do \(region.localPrice(maxPrice))",
                isSelected: true,
                showsDismissCross: true,
                action: onClearMaxPrice
            )
        }
    }

    private var inactiveQuickChips: some View {
        ForEach(availableQuickChips) { chip in
            HolidayFilterChip(title: chip.label, isSelected: false) {
                onToggleQuickChip(chip)
            }
        }
    }

    private var selectedTripTypes: [HolidayTripTypeFilter] {
        HolidayTripTypeFilter.allCases.filter { filter.tripTypes.contains($0) }
    }

    private var selectedBoards: [HolidayBoardFilter] {
        HolidayBoardFilter.allCases.filter { filter.boards.contains($0) }
    }

    private var selectedNights: [HolidayNightsBucket] {
        HolidayNightsBucket.allCases.filter { filter.nightsBuckets.contains($0) }
    }

    private var airportBorderColor: Color {
        isAirportActive ? Color.accentColor.opacity(0.5) : Color.primary.opacity(Self.borderOpacity)
    }
}
