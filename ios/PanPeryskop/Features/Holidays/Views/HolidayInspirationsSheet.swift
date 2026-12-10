import SwiftUI

struct HolidayInspirationsSheet: View {
    let sections: [HolidayInspirationSection]
    let onSelect: (HolidayInspiration) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var detent: PresentationDetent = .large

    private static let gridSpacing: CGFloat = 10
    private static let columns: [GridItem] = [
        GridItem(.flexible(), spacing: gridSpacing),
        GridItem(.flexible(), spacing: gridSpacing),
    ]

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                contentScrollView
                    .background(Color(.systemGroupedBackground))
                    .navigationTitle("Inspiracje")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Anuluj") { dismiss() }
                        }
                    }
            }
        }
    }

    private var contentScrollView: some View {
        ScrollView(.vertical, showsIndicators: true) {
            gridBody
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.top, Theme.Spacing.m)
                .padding(.bottom, Theme.Spacing.xl)
        }
    }

    @ViewBuilder
    private var gridBody: some View {
        if sections.isEmpty {
            Text("Brak dostępnych inspiracji")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .padding(.top, Theme.Spacing.xl)
        } else {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.l) {
                ForEach(sections) { section in
                    sectionBlock(section)
                }
            }
        }
    }

    private func sectionBlock(_ section: HolidayInspirationSection) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            sectionHeader(section)
            LazyVGrid(columns: Self.columns, spacing: Self.gridSpacing) {
                ForEach(section.tiles) { tile in
                    HolidayInspirationTileView(tile: tile, style: .grid) {
                        selectInspiration(tile.inspiration)
                    }
                    .equatable()
                }
            }
        }
    }

    private func sectionHeader(_ section: HolidayInspirationSection) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.s) {
            Text(section.title.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Theme.Spacing.s)
            trailingLabel(section.trailingLabel)
        }
    }

    @ViewBuilder
    private func trailingLabel(_ text: String?) -> some View {
        if let text {
            Text(text)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private func selectInspiration(_ inspiration: HolidayInspiration) {
        onSelect(inspiration)
        dismiss()
    }
}
