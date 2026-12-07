import SwiftUI

struct LocalFilterSearchBar: View {
    let dayRange: DayRange
    let cityName: String
    let visibleTags: [TagPill]
    let tagCounts: [String: Int]
    let isTagSelected: (String) -> Bool
    let isSearchPresented: Bool
    @Binding var query: String
    @FocusState.Binding var isSearchFocused: Bool
    let onDayTap: () -> Void
    let onCityTap: () -> Void
    let onToggleTag: (String) -> Void
    let onOpenSearch: () -> Void
    let onCancelSearch: () -> Void

    private static let controlHeight: CGFloat = 40
    private static let minHitTarget: CGFloat = 44
    private static let barRowHeight: CGFloat = 64
    private static let compactPillHorizontalPadding: CGFloat = 14
    private static let leadingFadeWidth: CGFloat = 12
    private static let searchButtonOuterLeading: CGFloat = 14
    private static let scrollerOverlapOffset: CGFloat = -6
    private static let filterTrailingExtraPadding: CGFloat = 6
    private static let expandedFieldStrokeOpacity: Double = 0.10
    private static let opaqueBorderOpacity: Double = 0.08
    private static let morphAnimation = Animation.spring(response: 0.28, dampingFraction: 0.88)

    var body: some View {
        VStack(spacing: 0) {
            barRow
            Divider()
        }
        .background(Color(.systemGroupedBackground))
        .animation(Self.morphAnimation, value: isSearchPresented)
        .onChange(of: isSearchPresented) { _, presented in
            focusFieldIfNeeded(presented)
        }
    }

    @ViewBuilder
    private var barRow: some View {
        if isSearchPresented {
            expandedRow
                .frame(minHeight: Self.barRowHeight)
                .transition(.opacity)
        } else {
            idleRow
                .frame(minHeight: Self.barRowHeight)
                .transition(.opacity)
        }
    }

    private var idleRow: some View {
        HStack(spacing: 0) {
            searchTriggerButton
                .padding(.leading, Self.searchButtonOuterLeading)
                .zIndex(1)
            chipsScroller
                .padding(.leading, Self.scrollerOverlapOffset)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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
                        .shadow(color: Theme.Palette.shadow, radius: 8, x: 0, y: 3)
                }
                .overlay(Circle().stroke(Color.primary.opacity(Self.opaqueBorderOpacity), lineWidth: 0.75))
                .frame(width: Self.minHitTarget, height: Self.minHitTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Szukaj wydarzeń")
    }

    private var chipsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Theme.Spacing.s) {
                MapPickerPill(
                    title: DayLabels.rangePill(dayRange),
                    horizontalPadding: Self.compactPillHorizontalPadding,
                    usesOpaqueSurface: true,
                    action: onDayTap
                )
                MapPickerPill(
                    title: cityName,
                    horizontalPadding: Self.compactPillHorizontalPadding,
                    usesOpaqueSurface: true,
                    action: onCityTap
                )
                .padding(.trailing, Theme.Spacing.xs)
                ForEach(visibleTags) { tag in
                    filterChip(for: tag)
                }
            }
            .padding(.leading, Self.leadingFadeWidth)
            .padding(.trailing, Theme.Spacing.l + Self.filterTrailingExtraPadding)
            .padding(.vertical, Theme.Spacing.m)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            leadingFadeOverlay
        }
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

    private func filterChip(for tag: TagPill) -> some View {
        Chip(
            label: tag.label,
            isSelected: isTagSelected(tag.id),
            badgeCount: tagCounts[tag.id] ?? 0,
            showsBadgeWhenEmpty: true,
            usesOpaqueSurface: true
        ) {
            onToggleTag(tag.id)
        }
    }

    private var expandedRow: some View {
        HStack(spacing: Theme.Spacing.m) {
            searchCapsuleField
            cancelButton
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var searchCapsuleField: some View {
        HStack(spacing: Theme.Spacing.s) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField("Szukaj wydarzeń, artystów, miejsc…", text: $query)
                .focused($isSearchFocused)
                .font(.subheadline)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .onSubmit {
                    isSearchFocused = false
                }
            clearQueryButton
        }
        .padding(.horizontal, Theme.Spacing.m)
        .frame(height: Self.controlHeight)
        .background(Theme.Palette.surface, in: Capsule())
        // systemGray6 matches systemGroupedBackground in Light mode; a hairline stroke defines the field.
        .overlay(Capsule().stroke(Color.primary.opacity(Self.expandedFieldStrokeOpacity), lineWidth: 0.75))
    }

    @ViewBuilder
    private var clearQueryButton: some View {
        if !query.isEmpty {
            Button {
                Haptics.selection()
                query = ""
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

    private var cancelButton: some View {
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

    private func focusFieldIfNeeded(_ presented: Bool) {
        guard presented else { return }
        Task { @MainActor in
            isSearchFocused = true
        }
    }
}
