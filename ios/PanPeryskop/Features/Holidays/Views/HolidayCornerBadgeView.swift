import SwiftUI

struct HolidayCornerBadgeView: View, Equatable {
    let badge: HolidayResolvedCornerBadge
    var onInvertedSurface: Bool = false
    var isCompact: Bool = false

    @Environment(\.colorScheme) private var colorScheme

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.badge == rhs.badge
            && lhs.onInvertedSurface == rhs.onInvertedSurface
            && lhs.isCompact == rhs.isCompact
    }

    private var usesDarkPalette: Bool {
        onInvertedSurface || colorScheme == .dark
    }

    var body: some View {
        switch badge {
        case .drop(let percent):
            dropPill(percent: percent)
        case .top10:
            flameIcon
        case .lastMinuteUrgent:
            clockIcon
        case .allInclusive:
            wineglassIcon
        }
    }

    private func dropPill(percent: Int) -> some View {
        Text("-\(percent)%")
            .font(isCompact ? .caption2.weight(.bold) : .caption.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(dropForeground)
            .padding(.horizontal, isCompact ? 6 : 7)
            .padding(.vertical, isCompact ? 2 : 3)
            .background(dropBackground, in: Capsule())
            .accessibilityLabel("Obniżka \(percent) procent")
    }

    private var flameIcon: some View {
        Image(systemName: "flame.fill")
            .font(.system(size: isCompact ? 12 : 14, weight: .semibold))
            .foregroundStyle(flameForeground)
            .padding(isCompact ? 4 : 5)
            .background(flameBackground, in: Circle())
            .accessibilityLabel("Wyróżniona oferta")
    }

    private var clockIcon: some View {
        Image(systemName: "clock.fill")
            .font(.system(size: isCompact ? 12 : 14, weight: .semibold))
            .foregroundStyle(clockForeground)
            .accessibilityLabel("Wylot wkrótce")
    }

    private var wineglassIcon: some View {
        Image(systemName: "wineglass.fill")
            .font(.system(size: isCompact ? 12 : 13.5, weight: .semibold))
            .foregroundStyle(allInclusiveForeground)
            .accessibilityLabel("All Inclusive")
    }

    private var dropForeground: Color {
        usesDarkPalette
            ? Color(red: 0.29, green: 0.87, blue: 0.50)
            : Color(red: 0.05, green: 0.36, blue: 0.23)
    }

    private var dropBackground: Color {
        usesDarkPalette
            ? Color(red: 0.09, green: 0.18, blue: 0.14)
            : Color(red: 0.85, green: 0.94, blue: 0.88)
    }

    private var flameForeground: Color {
        usesDarkPalette
            ? Color(red: 1.0, green: 0.76, blue: 0.30)
            : Color(red: 0.58, green: 0.28, blue: 0.02)
    }

    private var flameBackground: Color {
        usesDarkPalette
            ? Color(red: 1.0, green: 0.66, blue: 0.14).opacity(0.18)
            : Color(red: 0.996, green: 0.941, blue: 0.871)
    }

    private var clockForeground: Color {
        usesDarkPalette
            ? Color(red: 0.98, green: 0.75, blue: 0.14)
            : Color(red: 0.71, green: 0.33, blue: 0.04)
    }

    private var allInclusiveForeground: Color {
        usesDarkPalette
            ? Color(red: 0.45, green: 0.84, blue: 1.0)
            : Color(red: 0.04, green: 0.36, blue: 0.64)
    }
}
