import SwiftUI

// Keep the card height aligned with BusDirectionSection offers so switching days does not jump.
struct BusEmptyState: View {
    let from: String
    let to: String
    var isFarFuture: Bool = false

    private var titleText: String {
        isFarFuture
            ? "Rozkład autobusów na ten termin nie jest jeszcze dostępny"
            : "Brak połączeń"
    }

    var body: some View {
        VStack(spacing: Theme.Spacing.s) {
            Image(systemName: "bus")
                .font(.title3)
                .foregroundColor(.secondary)
            Text(titleText)
                .font(.subheadline.weight(.semibold))
                .multilineTextAlignment(.center)
            Text("\(from) → \(to)")
                .font(.caption)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Spacing.xl)
        .padding(.horizontal, Theme.Spacing.l)
        .background(Theme.Palette.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }
}
