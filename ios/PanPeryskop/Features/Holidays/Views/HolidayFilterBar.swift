import SwiftUI

struct HolidayFilterBar: View {
    let originCityLabel: String
    let datePillTitle: String
    let destinationPillTitle: String
    let filter: HolidayFilterState
    let showsDealsChip: Bool
    let isSearchPresented: Bool
    @Binding var searchQuery: String
    @FocusState.Binding var isSearchFocused: Bool
    let onAirportTap: () -> Void
    let onDateTap: () -> Void
    let onDestinationTap: () -> Void
    let onFilterSheetTap: () -> Void
    let onOpenSearch: () -> Void
    let onCancelSearch: () -> Void
    let onSelectSort: (HolidaySortOption) -> Void
    let onToggleTripType: (HolidayTripTypeFilter) -> Void
    let onToggleQuickAllInclusive: () -> Void
    let onToggleQuickFourStars: () -> Void
    let onToggleQuickWeekStay: () -> Void
    let onClearDate: () -> Void
    let onClearCountries: () -> Void
    let onRemoveBoard: (HolidayBoardFilter) -> Void
    let onRemoveNights: (HolidayNightsBucket) -> Void
    let onClearStars: () -> Void
    let onClearRating: () -> Void
    let onClearMaxPrice: () -> Void

    @Environment(\.region) private var region

    private static let leadingFadeWidth: CGFloat = 12
    private static let controlHeight: CGFloat = 40
    private static let minHitTarget: CGFloat = 44
    private static let searchButtonOuterLeading: CGFloat = 14
    private static let scrollerOverlapOffset: CGFloat = -6
    private static let borderOpacity: Double = 0.08
    private static let expandedStrokeOpacity: Double = 0.10
    private static let morphAnimation = Animation.spring(response: 0.28, dampingFraction: 0.88)

    var body: some View {
        VStack(spacing: 0) {
            topRow
            secondaryChipsRow
            Divider()
        }
        .background(Color(.systemGroupedBackground))
        .animation(Self.morphAnimation, value: isSearchPresented)
        .onChange(of: isSearchPresented) { _, presented in
            focusSearchIfNeeded(presented)
        }
    }

    @ViewBuilder
    private var topRow: some View {
        if isSearchPresented {
            expandedSearchRow
                .transition(.opacity)
        } else {
            primaryPillsRow
                .transition(.opacity)
        }
    }

    @ViewBuilder
    private var secondaryChipsRow: some View {
        if !isSearchPresented {
            secondRowChipsScroller
                .transition(.opacity)
        }
    }

    private var primaryPillsRow: some View {
        HStack(spacing: 0) {
            pinnedLeadingControls
                .padding(.leading, Self.searchButtonOuterLeading)
                .zIndex(1)
            primaryPillsScroller
                .padding(.leading, Self.scrollerOverlapOffset)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, Theme.Spacing.s)
        .padding(.bottom, Theme.Spacing.xs)
    }

    private var pinnedLeadingControls: some View {
        HStack(spacing: Theme.Spacing.s) {
            searchTriggerButton
            filterSheetButton
        }
    }

    private var primaryPillsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                airportPill
                datePill
                destinationPill
            }
            .padding(.leading, Self.leadingFadeWidth)
            .padding(.trailing, Theme.Spacing.l)
            .padding(.vertical, 2)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            leadingFadeOverlay
        }
    }

    private var searchTriggerButton: some View {
        Button {
            Haptics.selection()
            withAnimation(Self.morphAnimation) {
                onOpenSearch()
            }
        } label: {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .frame(width: Self.controlHeight, height: Self.controlHeight)
                .background {
                    Circle()
                        .fill(Color(.secondarySystemGroupedBackground))
                        .shadow(color: Theme.Palette.shadow, radius: 6, x: 0, y: 2)
                }
                .overlay(Circle().stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.75))
                .frame(width: Self.minHitTarget, height: Self.minHitTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Szukaj wycieczek")
    }

    private var filterSheetButton: some View {
        Button {
            Haptics.selection()
            onFilterSheetTap()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "slider.horizontal.3")
                    .font(.subheadline.weight(.semibold))
                Text("Filtry")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                filterCountBadge
            }
            .foregroundStyle(filter.sheetFilterCount > 0 ? Color.accentColor : Color.primary)
            .padding(.horizontal, 13)
            .frame(height: Self.controlHeight)
            .background {
                Capsule()
                    .fill(Color(.secondarySystemGroupedBackground))
                    .shadow(color: Theme.Palette.shadow, radius: 6, x: 0, y: 2)
            }
            .overlay(Capsule().stroke(filterButtonBorderColor, lineWidth: filter.sheetFilterCount > 0 ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(filterAccessibilityLabel)
    }

    @ViewBuilder
    private var filterCountBadge: some View {
        if filter.sheetFilterCount > 0 {
            Text("\(filter.sheetFilterCount)")
                .font(.caption2.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 5)
                .frame(minWidth: 16, minHeight: 16)
                .background(Color.accentColor, in: Capsule())
        }
    }

    private var airportPill: some View {
        pickerPill(
            systemImage: "airplane",
            title: originCityLabel,
            isActive: false,
            action: onAirportTap
        )
        .accessibilityLabel("Lotnisko wylotu: \(originCityLabel)")
    }

    private var datePill: some View {
        pickerPill(
            systemImage: nil,
            title: datePillTitle,
            isActive: filter.hasActiveDateFilter,
            action: onDateTap
        )
        .accessibilityLabel("Daty wylotu: \(datePillTitle)")
    }

    private var destinationPill: some View {
        pickerPill(
            systemImage: nil,
            title: destinationPillTitle,
            isActive: filter.hasActiveCountryFilter,
            action: onDestinationTap
        )
        .accessibilityLabel("Kierunek: \(destinationPillTitle)")
    }

    private func pickerPill(
        systemImage: String?,
        title: String,
        isActive: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            HStack(spacing: 5) {
                if let systemImage {
                    Image(systemName: systemImage)
                        .font(.caption.weight(.semibold))
                }
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(isActive ? Color.accentColor : Color.primary)
            .padding(.horizontal, 14)
            .frame(height: Self.controlHeight)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(pillBorderColor(isActive: isActive), lineWidth: isActive ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
    }

    private var expandedSearchRow: some View {
        HStack(spacing: Theme.Spacing.m) {
            searchField
            cancelSearchButton
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var searchField: some View {
        HStack(spacing: Theme.Spacing.s) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField("Szukaj hoteli, krajów, biur…", text: $searchQuery)
                .focused($isSearchFocused)
                .font(.subheadline)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .onSubmit {
                    isSearchFocused = false
                }
            clearSearchButton
        }
        .padding(.horizontal, Theme.Spacing.m)
        .frame(height: Self.controlHeight)
        .background(Theme.Palette.surface, in: Capsule())
        .overlay(Capsule().stroke(Color.primary.opacity(Self.expandedStrokeOpacity), lineWidth: 0.75))
    }

    @ViewBuilder
    private var clearSearchButton: some View {
        if !searchQuery.isEmpty {
            Button {
                Haptics.selection()
                searchQuery = ""
                isSearchFocused = true
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Wyczyść")
        }
    }

    private var cancelSearchButton: some View {
        Button("Anuluj") {
            Haptics.selection()
            isSearchFocused = false
            withAnimation(Self.morphAnimation) {
                onCancelSearch()
            }
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Color.accentColor)
        .buttonStyle(.plain)
        .fixedSize(horizontal: true, vertical: false)
    }

    private var secondRowChipsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                sortMenuChip
                dealsQuickChip
                quickAllInclusiveChip
                quickFourStarsChip
                quickWeekChip
                quickLastMinuteChip
                quickExoticChip
                removableExtraChips
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xs)
            .padding(.bottom, Theme.Spacing.s)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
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
    private var dealsQuickChip: some View {
        if showsDealsChip || filter.tripTypes.contains(.deals) {
            let active = filter.tripTypes.contains(.deals)
            HolidayFilterChip(
                title: HolidayTripTypeFilter.deals.label,
                isSelected: active,
                showsDismissCross: active
            ) {
                onToggleTripType(.deals)
            }
        }
    }

    private var quickAllInclusiveChip: some View {
        let active = filter.boards.contains(.allInclusive)
        return HolidayFilterChip(
            title: HolidayBoardFilter.allInclusive.label,
            isSelected: active,
            showsDismissCross: active
        ) {
            onToggleQuickAllInclusive()
        }
    }

    private var quickFourStarsChip: some View {
        let active = filter.minStars == .fourPlus
        return HolidayFilterChip(
            title: "Min. 4★",
            isSelected: active,
            showsDismissCross: active
        ) {
            onToggleQuickFourStars()
        }
    }

    private var quickWeekChip: some View {
        let active = filter.nightsBuckets.contains(.week)
        return HolidayFilterChip(
            title: HolidayNightsBucket.week.label,
            isSelected: active,
            showsDismissCross: active
        ) {
            onToggleQuickWeekStay()
        }
    }

    private var quickLastMinuteChip: some View {
        let active = filter.tripTypes.contains(.lastMinute)
        return HolidayFilterChip(
            title: HolidayTripTypeFilter.lastMinute.label,
            isSelected: active,
            showsDismissCross: active
        ) {
            onToggleTripType(.lastMinute)
        }
    }

    private var quickExoticChip: some View {
        let active = filter.tripTypes.contains(.exotic)
        return HolidayFilterChip(
            title: HolidayTripTypeFilter.exotic.label,
            isSelected: active,
            showsDismissCross: active
        ) {
            onToggleTripType(.exotic)
        }
    }

    @ViewBuilder
    private var removableExtraChips: some View {
        if filter.hasActiveDateFilter {
            HolidayFilterChip(title: datePillTitle, isSelected: true, showsDismissCross: true, action: onClearDate)
        }
        if filter.hasActiveCountryFilter {
            HolidayFilterChip(title: destinationPillTitle, isSelected: true, showsDismissCross: true, action: onClearCountries)
        }
        ForEach(extraSelectedBoards) { board in
            HolidayFilterChip(title: board.label, isSelected: true, showsDismissCross: true) {
                onRemoveBoard(board)
            }
        }
        ForEach(extraSelectedTripTypes) { tripType in
            HolidayFilterChip(title: tripType.label, isSelected: true, showsDismissCross: true) {
                onToggleTripType(tripType)
            }
        }
        if let stars = filter.minStars, stars != .fourPlus {
            HolidayFilterChip(title: stars.label, isSelected: true, showsDismissCross: true, action: onClearStars)
        }
        if let rating = filter.minRating {
            HolidayFilterChip(title: rating.label(for: region), isSelected: true, showsDismissCross: true, action: onClearRating)
        }
        ForEach(extraSelectedNights) { bucket in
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

    private var extraSelectedBoards: [HolidayBoardFilter] {
        HolidayBoardFilter.allCases.filter { $0 != .allInclusive && filter.boards.contains($0) }
    }

    private var extraSelectedTripTypes: [HolidayTripTypeFilter] {
        [HolidayTripTypeFilter.firstMinute, .cityBreak].filter { filter.tripTypes.contains($0) }
    }

    private var extraSelectedNights: [HolidayNightsBucket] {
        HolidayNightsBucket.allCases.filter { $0 != .week && filter.nightsBuckets.contains($0) }
    }

    private var leadingFadeOverlay: some View {
        LinearGradient(
            stops: [
                .init(color: Color(.systemGroupedBackground), location: 0),
                .init(color: Color(.systemGroupedBackground), location: 0.33),
                .init(color: Color(.systemGroupedBackground).opacity(0), location: 1),
            ],
            startPoint: .leading,
            endPoint: .trailing
        )
        .frame(width: Self.leadingFadeWidth)
        .allowsHitTesting(false)
    }

    private var filterButtonBorderColor: Color {
        filter.sheetFilterCount > 0 ? Color.accentColor.opacity(0.5) : Color.primary.opacity(Self.borderOpacity)
    }

    private func pillBorderColor(isActive: Bool) -> Color {
        isActive ? Color.accentColor.opacity(0.5) : Color.primary.opacity(Self.borderOpacity)
    }

    private var filterAccessibilityLabel: String {
        guard filter.sheetFilterCount > 0 else { return "Filtry" }
        return "Filtry, aktywnych: \(filter.sheetFilterCount)"
    }

    private func focusSearchIfNeeded(_ presented: Bool) {
        guard presented else { return }
        Task { @MainActor in
            isSearchFocused = true
        }
    }
}
