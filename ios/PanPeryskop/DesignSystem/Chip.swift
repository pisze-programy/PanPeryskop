import SwiftUI

/// Selectable capsule chip for filter bars. Optional count badge (can show at zero).
struct Chip: View {
    let label: String
    let isSelected: Bool
    var badgeCount: Int = 0
    var showsBadgeWhenEmpty: Bool = false
    var usesOpaqueSurface: Bool = false
    let action: () -> Void

    private static let opaqueBorderOpacity: Double = 0.08

    var body: some View {
        Button {
            Haptics.selection()
            withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
                action()
            }
        } label: {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundColor(isSelected ? .accentColor : .primary)
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.vertical, 10)
                .background { chipBackground }
                .overlay { selectionOverlay }
                .overlay(Capsule().stroke(borderColor, lineWidth: borderWidth))
                .overlay(alignment: .topTrailing) { badgeOverlay }
        }
        .buttonStyle(.plain)
        .animation(.spring(response: 0.3, dampingFraction: 0.85), value: badgeCount)
    }

    @ViewBuilder
    private var chipBackground: some View {
        if usesOpaqueSurface {
            Capsule()
                .fill(Color(.secondarySystemGroupedBackground))
                .shadow(color: Theme.Palette.shadow, radius: 8, x: 0, y: 3)
        } else {
            Capsule()
                .fill(.ultraThinMaterial)
                .shadow(color: Theme.Palette.shadow, radius: 8, x: 0, y: 3)
        }
    }

    @ViewBuilder
    private var selectionOverlay: some View {
        if isSelected {
            Capsule().fill(Color.accentColor.opacity(0.25))
        }
    }

    @ViewBuilder
    private var badgeOverlay: some View {
        if badgeCount > 0 || showsBadgeWhenEmpty {
            Text("\(badgeCount)")
                .font(.caption2.bold())
                .foregroundColor(.white)
                .padding(.horizontal, 5)
                .frame(minWidth: 16, minHeight: 16)
                .background(Capsule().fill(Color.accentColor))
                .overlay(Capsule().stroke(Color.white.opacity(0.3), lineWidth: 0.5))
                .offset(x: 6, y: -6)
                .transition(.scale.combined(with: .opacity))
        }
    }

    private var borderColor: Color {
        if isSelected { return Color.accentColor }
        return usesOpaqueSurface ? Color.primary.opacity(Self.opaqueBorderOpacity) : Theme.Palette.hairline
    }

    private var borderWidth: CGFloat {
        if isSelected { return 1.5 }
        return usesOpaqueSurface ? 0.75 : 1
    }
}