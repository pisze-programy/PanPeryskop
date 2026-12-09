import SwiftUI

struct HolidayFilterChip: View {
    let title: String
    let isSelected: Bool
    var systemImage: String? = nil
    var countText: String? = nil
    var showsDismissCross: Bool = false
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
        HStack(spacing: 5) {
            leadingIcon
            Text(title)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
            trailingCount
            dismissIcon
        }
        .foregroundStyle(foregroundColor)
        .padding(.horizontal, Self.horizontalPadding)
        .padding(.vertical, Self.verticalPadding)
        .background(backgroundFill, in: Capsule())
        .overlay(Capsule().stroke(borderColor, lineWidth: isSelected ? 1 : 0.75))
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder
    private var leadingIcon: some View {
        if let systemImage {
            Image(systemName: systemImage)
                .font(.caption2.weight(.semibold))
        }
    }

    @ViewBuilder
    private var trailingCount: some View {
        if let countText {
            Text(countText)
                .font(.caption2.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(countColor)
        }
    }

    @ViewBuilder
    private var dismissIcon: some View {
        if showsDismissCross {
            Image(systemName: "xmark")
                .font(.system(size: 10, weight: .bold))
        }
    }

    private var foregroundColor: Color {
        guard isSelected else { return .primary }
        if colorSchemeContrast == .increased { return .white }
        return colorScheme == .dark ? Color.accentColor : Color(red: 0.0, green: 0.33, blue: 0.77)
    }

    private var countColor: Color {
        guard isSelected else { return .secondary }
        return foregroundColor.opacity(0.8)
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
