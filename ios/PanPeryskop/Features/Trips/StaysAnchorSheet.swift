import SwiftUI

struct StaysAnchorSheet: View {
    @Binding var anchor: StaysAnchor
    var options: [StaysAnchor] = StaysAnchor.allCases
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            Text("Gdzie szukać noclegu")
                .font(Theme.Typo.sectionTitle)
                .padding(Theme.Spacing.l)
            ForEach(options) { option in
                SheetOptionRow(title: option.label, isSelected: option == anchor) {
                    selectAnchor(option)
                }
                Divider()
            }
        }
        .presentationDetents([.height(220)])
    }

    private func selectAnchor(_ option: StaysAnchor) {
        if option != anchor {
            ProductAnalytics.filterChanged(surface: "stays", filter: "anchor", value: option.rawValue)
        }
        anchor = option
        dismiss()
    }
}
