import SwiftUI

struct HolidayDestinationPickerSheet: View {
    let facets: [HolidayCountryFacet]
    let selectedCountries: Set<String>
    let onApply: (Set<String>) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var draft: Set<String>
    @State private var query = ""
    @State private var detent: PresentationDetent = .large

    private static let gridSpacing: CGFloat = 10
    private static let columns: [GridItem] = [
        GridItem(.flexible(), spacing: gridSpacing),
        GridItem(.flexible(), spacing: gridSpacing),
    ]

    init(
        facets: [HolidayCountryFacet],
        selectedCountries: Set<String>,
        onApply: @escaping (Set<String>) -> Void
    ) {
        self.facets = facets
        self.selectedCountries = selectedCountries
        self.onApply = onApply
        _draft = State(initialValue: selectedCountries)
    }

    private var filteredFacets: [HolidayCountryFacet] {
        let normalized = PolishFuzzyMatcher.normalize(query).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return facets }
        return facets.filter { PolishFuzzyMatcher.normalize($0.country).contains(normalized) }
    }

    private var visibleGroups: [(group: HolidayDestinationGroup, items: [HolidayCountryFacet])] {
        HolidayDestinationGroup.allCases.compactMap { group in
            let items = filteredFacets.filter { $0.group == group }
            guard !items.isEmpty else { return nil }
            return (group, items)
        }
    }

    private var matchingOfferCount: Int {
        if draft.isEmpty {
            return facets.reduce(0) { $0 + $1.offerCount }
        }
        return facets
            .filter { draft.contains($0.country) }
            .reduce(0) { $0 + $1.offerCount }
    }

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                VStack(spacing: 0) {
                    searchBar
                    gridScrollView
                }
                .background(Color(.systemGroupedBackground))
                .safeAreaInset(edge: .bottom) {
                    stickyFooter
                }
                .navigationTitle("Kierunki")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anuluj") { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Gotowe") {
                            Haptics.selection()
                            onApply(draft)
                            dismiss()
                        }
                        .fontWeight(.bold)
                    }
                }
            }
        }
    }

    private var searchBar: some View {
        HStack(spacing: Theme.Spacing.s) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
            TextField("Szukaj kraju…", text: $query)
                .font(.subheadline)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            clearQueryButton
        }
        .padding(.horizontal, Theme.Spacing.m)
        .frame(height: 38)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.top, Theme.Spacing.s)
        .padding(.bottom, Theme.Spacing.s)
    }

    @ViewBuilder
    private var clearQueryButton: some View {
        if !query.isEmpty {
            Button {
                Haptics.selection()
                query = ""
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Wyczyść")
        }
    }

    private var gridScrollView: some View {
        ScrollView(.vertical, showsIndicators: true) {
            gridBody
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.xs)
                .padding(.bottom, Theme.Spacing.xl)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var gridBody: some View {
        if visibleGroups.isEmpty {
            Text("Brak pasujących kierunków")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .padding(.top, Theme.Spacing.xl)
        } else {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.l) {
                ForEach(Array(visibleGroups.enumerated()), id: \.element.group.id) { index, section in
                    groupSection(section.group, items: section.items, showsSelectionSummary: index == 0)
                }
            }
        }
    }

    private func groupSection(
        _ group: HolidayDestinationGroup,
        items: [HolidayCountryFacet],
        showsSelectionSummary: Bool
    ) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            sectionHeader(group.title, showsSelectionSummary: showsSelectionSummary)
            LazyVGrid(columns: Self.columns, spacing: Self.gridSpacing) {
                ForEach(items) { facet in
                    HolidayCountryCardView(
                        facet: facet,
                        isSelected: draft.contains(facet.country)
                    ) {
                        toggleCountry(facet.country)
                    }
                    .equatable()
                }
            }
        }
    }

    private func sectionHeader(_ title: String, showsSelectionSummary: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Theme.Spacing.s)
            if showsSelectionSummary && !draft.isEmpty {
                Button("Wybrano: \(draft.count) · Odznacz") {
                    Haptics.selection()
                    draft.removeAll()
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.accentColor)
                .buttonStyle(.plain)
            }
        }
    }

    private var stickyFooter: some View {
        VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: HolidayFormatters.offersCountCTA(matchingOfferCount),
                fullWidth: true,
                cornerRadius: 12
            ) {
                Haptics.selection()
                onApply(draft)
                dismiss()
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.vertical, Theme.Spacing.m)
        }
        .background(.regularMaterial)
    }

    private func toggleCountry(_ country: String) {
        if draft.contains(country) {
            draft.remove(country)
        } else {
            draft.insert(country)
        }
    }
}
