import SwiftUI

struct FlightSchedulePendingView: View {
    var body: some View {
        VStack(spacing: Theme.Spacing.s) {
            Image(systemName: "calendar.badge.clock")
                .font(.title3)
                .foregroundColor(.secondary)
            Text("Rozkład lotów na ten termin nie jest jeszcze w sprzedaży")
                .font(.subheadline.weight(.semibold))
                .foregroundColor(.primary)
                .multilineTextAlignment(.center)
            Text("Linie lotnicze zwykle publikują loty 6–10 miesięcy wcześniej")
                .font(.caption)
                .foregroundColor(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Spacing.xl)
        .padding(.horizontal, Theme.Spacing.l)
        .background(
            Theme.Palette.surface,
            in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        )
    }
}
