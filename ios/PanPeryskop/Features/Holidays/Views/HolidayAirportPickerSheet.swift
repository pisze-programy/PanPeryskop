import SwiftUI

struct HolidayAirportPickerSheet: View {
    let options: [HolidayAirportOption]
    let selectedCode: String
    let onSelect: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var detent: PresentationDetent = .large

    private var filteredOptions: [HolidayAirportOption] {
        let normalized = PolishFuzzyMatcher.normalize(query).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return options }
        return options.filter { option in
            matchesOption(option, query: normalized)
        }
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
                        Button("Zamknij") { dismiss() }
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
        Button {
            Haptics.selection()
            onSelect(option.code)
            dismiss()
        } label: {
            HStack(spacing: Theme.Spacing.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.name)
                        .font(.body)
                        .foregroundStyle(.primary)
                    airportSubtitle(option)
                }
                Spacer(minLength: 8)
                codeBadge(option)
                selectionCheckmark(for: option)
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
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func codeBadge(_ option: HolidayAirportOption) -> some View {
        if !option.isAllAirports {
            Text(option.code)
                .font(.caption.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(Theme.Palette.surface, in: Capsule())
        }
    }

    @ViewBuilder
    private func selectionCheckmark(for option: HolidayAirportOption) -> some View {
        if option.code.uppercased() == selectedCode.uppercased() {
            Image(systemName: "checkmark")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.accentColor)
        }
    }

    private func matchesOption(_ option: HolidayAirportOption, query: String) -> Bool {
        let haystack = PolishFuzzyMatcher.normalize("\(option.city) \(option.name) \(option.code)")
        return haystack.contains(query)
    }
}
