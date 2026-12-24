import SwiftUI

struct HolidayTravelersSheet: View {
    let initialTravelers: HolidayTravelers
    let onApply: (HolidayTravelers) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var draft: HolidayTravelers
    @State private var detent: PresentationDetent = .medium

    private static let cardBorderOpacity: Double = 0.06
    private static let priceDisclaimer =
        "Ceny w aplikacji podawane są za 1 osobę (bazowo dla 2 dorosłych). Dokładna cena dla wybranej liczby osób jest przeliczana na stronie organizatora."

    init(
        initialTravelers: HolidayTravelers,
        onApply: @escaping (HolidayTravelers) -> Void
    ) {
        self.initialTravelers = initialTravelers
        self.onApply = onApply
        _draft = State(initialValue: initialTravelers)
    }

    var body: some View {
        SheetShell(detent: $detent, detents: [.medium, .large]) {
            NavigationStack {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: Theme.Spacing.m) {
                        steppersCard
                        pricingNote
                    }
                    .padding(.horizontal, Theme.Spacing.l)
                    .padding(.vertical, Theme.Spacing.l)
                }
                .background(Color(.systemGroupedBackground))
                .safeAreaInset(edge: .bottom) {
                    stickyFooter
                }
                .navigationTitle("Liczba osób")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anuluj") { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        clearButton
                    }
                }
                .onChange(of: draft) { _, _ in
                    Haptics.selection()
                }
            }
        }
    }

    @ViewBuilder
    private var clearButton: some View {
        if !draft.isDefault {
            Button("Wyczyść") {
                Haptics.selection()
                draft = .default
            }
        }
    }

    private var steppersCard: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return VStack(spacing: 0) {
            adultsRow
            Divider()
                .padding(.leading, Theme.Spacing.l)
            childrenRow
        }
        .background(Color(.secondarySystemGroupedBackground), in: shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.cardBorderOpacity), lineWidth: 0.5))
    }

    private var adultsRow: some View {
        Stepper(value: $draft.adults, in: HolidayTravelers.adultsRange) {
            travelerRowLabel(
                title: "Dorośli",
                subtitle: "Od 18 lat",
                count: draft.adults
            )
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.m)
    }

    private var childrenRow: some View {
        Stepper(value: $draft.children, in: HolidayTravelers.childrenRange) {
            travelerRowLabel(
                title: "Dzieci",
                subtitle: "Do 17 lat",
                count: draft.children
            )
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.m)
    }

    private func travelerRowLabel(
        title: String,
        subtitle: String,
        count: Int
    ) -> some View {
        HStack(spacing: Theme.Spacing.s) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: Theme.Spacing.s)
            Text("\(count)")
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.primary)
                .padding(.trailing, Theme.Spacing.xs)
        }
    }

    private var pricingNote: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.s) {
            Image(systemName: "info.circle")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.top, 1)
                .accessibilityHidden(true)
            Text(Self.priceDisclaimer)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Theme.Spacing.xs)
    }

    private var stickyFooter: some View {
        VStack(spacing: 0) {
            Divider()
            CapsuleButton(
                title: "Zastosuj",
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
}
