import SwiftUI

struct HolidayFilterChip: View {
    let title: String
    let isSelected: Bool
    let action: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.colorSchemeContrast) private var colorSchemeContrast

    private static let horizontalPadding: CGFloat = 12
    private static let verticalPadding: CGFloat = 7
    private static let borderOpacity: Double = 0.08

    var body: some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            chipLabel
        }
        .buttonStyle(.plain)
    }

    private var chipLabel: some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .lineLimit(1)
            .foregroundStyle(foregroundColor)
            .padding(.horizontal, Self.horizontalPadding)
            .padding(.vertical, Self.verticalPadding)
            .background(backgroundFill, in: Capsule())
            .overlay(Capsule().stroke(borderColor, lineWidth: isSelected ? 1 : 0.75))
            .fixedSize(horizontal: true, vertical: false)
    }

    private var foregroundColor: Color {
        guard isSelected else { return .primary }
        if colorSchemeContrast == .increased { return .white }
        return colorScheme == .dark ? Color.accentColor : Color(red: 0.0, green: 0.33, blue: 0.77)
    }

    private var backgroundFill: Color {
        guard isSelected else { return Color(.secondarySystemGroupedBackground) }
        if colorSchemeContrast == .increased { return Color.accentColor }
        return Color.accentColor.opacity(colorScheme == .dark ? 0.25 : 0.14)
    }

    private var borderColor: Color {
        guard isSelected else { return Color.primary.opacity(Self.borderOpacity) }
        return Color.accentColor.opacity(colorScheme == .dark ? 0.65 : 0.45)
    }
}
