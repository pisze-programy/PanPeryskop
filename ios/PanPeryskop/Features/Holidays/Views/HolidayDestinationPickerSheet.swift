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

    private var availableCountryNames: Set<String> {
        Set(facets.map(\.country))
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
                        clearButton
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
    private var clearButton: some View {
        if !draft.isEmpty {
            Button("Wyczyść") {
                Haptics.selection()
                draft.removeAll()
            }
        }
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
                ForEach(visibleGroups, id: \.group.id) { section in
                    groupSection(section.group, items: section.items)
                }
            }
        }
    }

    private func groupSection(
        _ group: HolidayDestinationGroup,
        items: [HolidayCountryFacet]
    ) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            Text(group.title.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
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

    private var stickyFooter: some View {
        let cta = Self.footerCTA(
            matchingCount: matchingOfferCount,
            initial: selectedCountries,
            draft: draft
        )
        return VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: cta.title,
                fullWidth: true,
                isEnabled: cta.isEnabled,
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

    static func footerCTA(
        matchingCount: Int,
        initial: Set<String>,
        draft: Set<String>
    ) -> (title: String, isEnabled: Bool) {
        if matchingCount > 0 {
            return (HolidayFormatters.offersCountCTA(matchingCount), true)
        }
        if draft != initial && draft.count < initial.count {
            let title = draft.isEmpty ? "Wyczyść kierunki" : "Zastosuj"
            return (title, true)
        }
        return (HolidayFormatters.offersCountCTA(0), false)
    }

    static func toggleSelection(
        _ country: String,
        in draft: Set<String>,
        available: Set<String>
    ) -> Set<String> {
        var next = draft.intersection(available)
        if next.contains(country) {
            next.remove(country)
        } else {
            next.insert(country)
        }
        return next
    }

    private func toggleCountry(_ country: String) {
        draft = Self.toggleSelection(country, in: draft, available: availableCountryNames)
    }
}
