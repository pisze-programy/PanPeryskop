import SwiftUI

struct HolidayAirportPickerSheet: View {
    let options: [HolidayAirportOption]
    let selectedCodes: Set<String>
    let onApply: (Set<String>) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var draft: Set<String>
    @State private var query = ""
    @State private var detent: PresentationDetent = .large

    init(
        options: [HolidayAirportOption],
        selectedCodes: Set<String>,
        onApply: @escaping (Set<String>) -> Void
    ) {
        self.options = options
        self.selectedCodes = selectedCodes
        self.onApply = onApply
        _draft = State(initialValue: selectedCodes)
    }

    private var filteredOptions: [HolidayAirportOption] {
        let normalized = PolishFuzzyMatcher.normalize(query).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return options }
        return options.filter { matchesOption($0, query: normalized) }
    }

    private var allAirportsOption: HolidayAirportOption? {
        filteredOptions.first(where: \.isAllAirports)
    }

    private var polishAirports: [HolidayAirportOption] {
        filteredOptions.filter { !$0.isAllAirports && !$0.isCrossBorder }
    }

    private var crossBorderAirports: [HolidayAirportOption] {
        filteredOptions.filter(\.isCrossBorder)
    }

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                List {
                    allSection
                    polishSection
                    crossBorderSection
                }
                .listStyle(.insetGrouped)
                .searchable(text: $query, prompt: "Szukaj lotniska lub kodu IATA")
                .navigationTitle("Lotnisko wylotu")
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

    @ViewBuilder
    private var allSection: some View {
        if let option = allAirportsOption {
            Section {
                airportRow(option)
            }
        }
    }

    @ViewBuilder
    private var polishSection: some View {
        if !polishAirports.isEmpty {
            Section("Polska") {
                ForEach(polishAirports) { option in
                    airportRow(option)
                }
            }
        }
    }

    @ViewBuilder
    private var crossBorderSection: some View {
        if !crossBorderAirports.isEmpty {
            Section("Przygraniczne") {
                ForEach(crossBorderAirports) { option in
                    airportRow(option)
                }
            }
        }
    }

    private func airportRow(_ option: HolidayAirportOption) -> some View {
        let selected = isOptionSelected(option)
        return Button {
            Haptics.selection()
            toggleOption(option)
        } label: {
            HStack(spacing: Theme.Spacing.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(HolidayCatalog.airportRowTitle(for: option))
                        .font(.body)
                        .foregroundStyle(.primary)
                    airportSubtitle(option)
                }
                Spacer(minLength: 8)
                selectionCheckmark(isSelected: selected)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func airportSubtitle(_ option: HolidayAirportOption) -> some View {
        if let count = option.offerCount, count > 0 {
            Text(HolidayFormatters.offersCountText(count))
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func selectionCheckmark(isSelected: Bool) -> some View {
        if isSelected {
            Image(systemName: "checkmark")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.accentColor)
        }
    }

    private func isOptionSelected(_ option: HolidayAirportOption) -> Bool {
        if option.isAllAirports { return draft.isEmpty }
        return draft.contains(option.code.uppercased())
    }

    private func toggleOption(_ option: HolidayAirportOption) {
        if option.isAllAirports {
            draft.removeAll()
            return
        }
        let code = option.code.uppercased()
        if draft.contains(code) {
            draft.remove(code)
        } else {
            draft.insert(code)
        }
    }

    private func matchesOption(_ option: HolidayAirportOption, query: String) -> Bool {
        let haystack = PolishFuzzyMatcher.normalize("\(option.city) \(option.name) \(option.code)")
        return haystack.contains(query)
    }
}
