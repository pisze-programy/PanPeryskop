import SwiftUI

struct HolidayFilterBar: View {
    let originCityLabel: String
    let isAirportActive: Bool
    let datePillTitle: String
    let destinationPillTitle: String
    let travelersPillTitle: String
    let isTravelersActive: Bool
    let filter: HolidayFilterState
    let showsDealsChip: Bool
    let isSearchPresented: Bool
    @Binding var searchQuery: String
    @FocusState.Binding var isSearchFocused: Bool
    let onAirportTap: () -> Void
    let onDateTap: () -> Void
    let onDestinationTap: () -> Void
    let onTravelersTap: () -> Void
    let onFilterSheetTap: () -> Void
    let onOpenSearch: () -> Void
    let onCancelSearch: () -> Void
    let onSubmitSearch: () -> Void
    let onSelectSort: (HolidaySortOption) -> Void

    private static let leadingFadeWidth: CGFloat = 12
    private static let secondaryScrollerLeadingPadding: CGFloat = 14
    private static let controlHeight: CGFloat = 40
    private static let secondaryControlHeight: CGFloat = 36
    private static let minHitTarget: CGFloat = 44
    private static let searchButtonOuterLeading: CGFloat = 14
    private static let circleHitSpacing: CGFloat = 4
    private static let scrollerOverlapOffset: CGFloat = -6
    private static let borderOpacity: Double = 0.08
    private static let activeBorderOpacity: Double = 0.65
    private static let expandedStrokeOpacity: Double = 0.10
    private static let morphAnimation = Animation.spring(response: 0.28, dampingFraction: 0.88)

    var body: some View {
        VStack(spacing: 0) {
            topRow
            secondaryRow
            Divider()
        }
        .background(Color(.systemGroupedBackground))
        .animation(Self.morphAnimation, value: isSearchPresented)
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
    private var secondaryRow: some View {
        if !isSearchPresented {
            secondaryPillsRow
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
        HStack(spacing: Self.circleHitSpacing) {
            searchTriggerButton
            filterSheetButton
        }
    }

    private var primaryPillsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                airportPill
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
            iconCircle(
                systemImage: "magnifyingglass",
                isActive: false
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Szukaj wycieczek")
    }

    private var filterSheetButton: some View {
        let isActive = filter.sheetFilterCount > 0
        return Button {
            Haptics.selection()
            onFilterSheetTap()
        } label: {
            iconCircle(
                systemImage: "slider.horizontal.3",
                isActive: isActive
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(filterAccessibilityLabel)
    }

    private func iconCircle(systemImage: String, isActive: Bool) -> some View {
        let strokeColor = isActive ? Color.accentColor : Color.primary.opacity(Self.borderOpacity)
        let strokeWidth: CGFloat = isActive ? 1.5 : 0.75
        return Image(systemName: systemImage)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(isActive ? Color.accentColor : Color.primary)
            .frame(width: Self.controlHeight, height: Self.controlHeight)
            .background {
                Circle()
                    .fill(Color(.secondarySystemGroupedBackground))
                    .shadow(color: Theme.Palette.shadow, radius: 6, x: 0, y: 2)
            }
            .overlay(Circle().stroke(strokeColor, lineWidth: strokeWidth))
            .frame(width: Self.minHitTarget, height: Self.minHitTarget)
            .contentShape(Rectangle())
    }

    private var airportPill: some View {
        Button {
            Haptics.selection()
            onAirportTap()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "airplane")
                    .font(.caption.weight(.semibold))
                Text(originCityLabel)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(isAirportActive ? Color.accentColor : Color.primary)
            .padding(.horizontal, 14)
            .frame(height: Self.controlHeight)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(pillBorderColor(isActive: isAirportActive), lineWidth: isAirportActive ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Lotnisko wylotu: \(originCityLabel)")
    }

    private var secondaryPillsRow: some View {
        HStack(spacing: 0) {
            sortMenuChip
                .padding(.leading, Theme.Spacing.l)
                .zIndex(1)
            secondaryPillsScroller
                .padding(.leading, Self.scrollerOverlapOffset)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, Theme.Spacing.xs)
        .padding(.bottom, Theme.Spacing.s)
    }

    private var secondaryPillsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                destinationPill
                datePill
                travelersPill
            }
            .padding(.leading, Self.secondaryScrollerLeadingPadding)
            .padding(.trailing, Theme.Spacing.l)
            .padding(.vertical, 2)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            leadingFadeOverlay
        }
    }

    private var visibleSortOptions: [HolidaySortOption] {
        HolidaySortOption.visibleOptions(showsDealsChip: showsDealsChip, currentSort: filter.sort)
    }

    private var sortMenuChip: some View {
        let isActive = filter.sort != .cheapest
        return Menu {
            ForEach(visibleSortOptions) { option in
                Button {
                    Haptics.selection()
                    onSelectSort(option)
                } label: {
                    sortMenuOptionLabel(option)
                }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "arrow.up.arrow.down")
                    .font(.caption.weight(.semibold))
                Text(filter.sort.label)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(isActive ? Color.accentColor : Color.primary)
            .padding(.horizontal, 12)
            .frame(height: Self.secondaryControlHeight)
            .background {
                Capsule()
                    .fill(Color(.secondarySystemGroupedBackground))
                    .shadow(color: Theme.Palette.shadow, radius: 6, x: 0, y: 2)
            }
            .overlay(Capsule().stroke(pillBorderColor(isActive: isActive), lineWidth: isActive ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
        }
        .id(filter.sort.rawValue)
        .fixedSize(horizontal: true, vertical: false)
        .transaction { $0.animation = nil }
        .accessibilityLabel("Sortowanie: \(filter.sort.label)")
    }

    @ViewBuilder
    private func sortMenuOptionLabel(_ option: HolidaySortOption) -> some View {
        if filter.sort == option {
            Label(option.label, systemImage: "checkmark")
        } else {
            Text(option.label)
        }
    }

    private var destinationPill: some View {
        secondaryPickerPill(
            title: destinationPillTitle,
            isActive: filter.hasActiveCountryFilter,
            action: onDestinationTap
        )
        .accessibilityLabel("Kierunek: \(destinationPillTitle)")
    }

    private var datePill: some View {
        secondaryPickerPill(
            title: datePillTitle,
            isActive: filter.hasActiveDateFilter,
            action: onDateTap
        )
        .accessibilityLabel("Termin wyjazdu: \(datePillTitle)")
    }

    private var travelersPill: some View {
        secondaryPickerPill(
            title: travelersPillTitle,
            isActive: isTravelersActive,
            action: onTravelersTap
        )
        .accessibilityLabel("Liczba osób: \(travelersPillTitle)")
    }

    private func secondaryPickerPill(
        title: String,
        isActive: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            HStack(spacing: 5) {
                Text(title)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(isActive ? Color.accentColor : Color.primary)
            .padding(.horizontal, 12)
            .frame(height: Self.secondaryControlHeight)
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
            TextField("Szukaj hotelu, kraju, regionu, biura…", text: $searchQuery)
                .focused($isSearchFocused)
                .font(.subheadline)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .onSubmit {
                    isSearchFocused = false
                    onSubmitSearch()
                }
            clearSearchButton
        }
        .padding(.horizontal, Theme.Spacing.m)
        .frame(height: Self.controlHeight)
        .background(Theme.Palette.surface, in: Capsule())
        .overlay(Capsule().stroke(Color.primary.opacity(Self.expandedStrokeOpacity), lineWidth: 0.75))
        .contentShape(Capsule())
        .onTapGesture {
            isSearchFocused = true
        }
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

    private func pillBorderColor(isActive: Bool) -> Color {
        isActive
            ? Color.accentColor.opacity(Self.activeBorderOpacity)
            : Color.primary.opacity(Self.borderOpacity)
    }

    private var filterAccessibilityLabel: String {
        guard filter.sheetFilterCount > 0 else { return "Filtry" }
        return "Filtry, aktywnych: \(filter.sheetFilterCount)"
    }
}
