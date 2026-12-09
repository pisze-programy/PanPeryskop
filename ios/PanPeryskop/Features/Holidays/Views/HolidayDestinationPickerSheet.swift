import SwiftUI

struct HolidayDestinationPickerSheet: View {
    let facets: [HolidayCountryFacet]
    let selectedCountries: Set<String>
    let onApply: (Set<String>) -> Void

    @Environment(\.region) private var region
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Set<String>
    @State private var query = ""
    @State private var detent: PresentationDetent = .large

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

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                List {
                    ForEach(HolidayDestinationGroup.allCases) { group in
                        groupSection(group)
                    }
                }
                .listStyle(.insetGrouped)
                .searchable(text: $query, prompt: "Szukaj kraju")
                .navigationTitle("Kierunek")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anuluj") { dismiss() }
                    }
                    ToolbarItemGroup(placement: .confirmationAction) {
                        clearButton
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

    @ViewBuilder
    private var clearButton: some View {
        if !draft.isEmpty {
            Button("Wyczyść") {
                Haptics.selection()
                draft.removeAll()
                onApply([])
                dismiss()
            }
        }
    }

    @ViewBuilder
    private func groupSection(_ group: HolidayDestinationGroup) -> some View {
        let items = filteredFacets.filter { $0.group == group }
        if !items.isEmpty {
            Section(group.title) {
                ForEach(items) { facet in
                    countryRow(facet)
                }
            }
        }
    }

    private func countryRow(_ facet: HolidayCountryFacet) -> some View {
        let selected = draft.contains(facet.country)
        return Button {
            Haptics.selection()
            toggleCountry(facet.country)
        } label: {
            HStack(spacing: Theme.Spacing.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(facet.country)
                        .font(.body)
                        .foregroundStyle(.primary)
                    Text("\(HolidayFormatters.offersCountText(facet.offerCount)) · od \(region.localPrice(facet.minPricePLN))")
                        .font(.caption)
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func toggleCountry(_ country: String) {
        if draft.contains(country) {
            draft.remove(country)
        } else {
            draft.insert(country)
        }
    }
}
