import SwiftUI

struct StaysSortSheet: View {
    @Binding var sort: StaysSort
    @Binding var anchor: StaysAnchor
    var options: [StaysAnchor] = StaysAnchor.allCases
    let checkin: String
    let checkout: String

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("Lokalizacja") {
                    ForEach(options) { option in
                        SheetOptionRow(title: option.label, isSelected: anchor == option) {
                            anchor = option
                        }
                        .listRowInsets(EdgeInsets())
                    }
                }
                Section("Osoby") {
                    ForEach(StaysSort.adultOptions, id: \.self) { count in
                        SheetOptionRow(title: adultTitle(count), isSelected: sort.adults == count) {
                            sort.adults = count
                        }
                        .listRowInsets(EdgeInsets())
                    }
                }
                Section("Cena") {
                    ForEach(StaysSort.priceOptions.indices, id: \.self) { index in
                        priceRow(StaysSort.priceOptions[index])
                    }
                }
                Section("Standard") {
                    ForEach(StaysSort.starOptions.indices, id: \.self) { index in
                        starRow(StaysSort.starOptions[index])
                    }
                }
                Section("Ocena gości") {
                    ForEach(StaysSort.guestOptions.indices, id: \.self) { index in
                        guestRow(StaysSort.guestOptions[index])
                    }
                }
            }
            .navigationTitle("Dostosuj")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Gotowe") {
                        trackSortApplied()
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func adultTitle(_ count: Int) -> String {
        count == 1 ? "1 osoba" : "\(count) osoby"
    }

    private func priceRow(_ option: (String, String)) -> some View {
        SheetOptionRow(title: priceTitle(option), isSelected: sort.priceper == option.0) {
            sort.priceper = option.0
        }
        .listRowInsets(EdgeInsets())
    }

    private func priceTitle(_ option: (String, String)) -> String {
        guard option.0 == StaysSort.total else { return option.1 }
        return StayRange.totalPriceLabel(from: checkin, to: checkout)
    }

    private func starRow(_ option: (Int?, String)) -> some View {
        SheetOptionRow(title: option.1, isSelected: sort.minstars == option.0) {
            sort.minstars = option.0
        }
        .listRowInsets(EdgeInsets())
    }

    private func guestRow(_ option: (Int?, String)) -> some View {
        SheetOptionRow(title: option.1, isSelected: sort.minguest == option.0) {
            sort.minguest = option.0
        }
        .listRowInsets(EdgeInsets())
    }

    private func trackSortApplied() {
        let value = "anchor:\(anchor.rawValue),adults:\(sort.adults),price:\(sort.priceper),stars:\(sort.minstars ?? 0),guest:\(sort.minguest ?? 0)"
        ProductAnalytics.filterChanged(surface: "stays", filter: "sort", value: value)
    }
}
