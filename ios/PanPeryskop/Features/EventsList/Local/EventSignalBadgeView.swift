import SwiftUI

struct EventSignalBadgeView: View {
    let badge: EventSignalBadge
    var onInvertedSurface: Bool = true
    var labelOverride: String? = nil
    var symbolOverride: String? = nil

    @Environment(\.colorScheme) private var colorScheme

    static let pillHeight: CGFloat = 18
    private static let horizontalPadding: CGFloat = 6
    private static let verticalPadding: CGFloat = 2
    private static let iconSpacing: CGFloat = 3
    private static let strokeWidth: CGFloat = 0.5

    var body: some View {
        let style = Theme.Palette.signalBadge(
            badge,
            scheme: colorScheme,
            onInvertedSurface: onInvertedSurface
        )
        HStack(spacing: Self.iconSpacing) {
            Image(systemName: symbolOverride ?? badge.symbolName)
                .imageScale(.small)
                .accessibilityHidden(true)
            Text(labelOverride ?? badge.displayLabel)
                .textCase(.uppercase)
                .lineLimit(1)
        }
        .font(.caption2.weight(.semibold))
        .foregroundStyle(style.foreground)
        .padding(.horizontal, Self.horizontalPadding)
        .padding(.vertical, Self.verticalPadding)
        .frame(minHeight: Self.pillHeight)
        .fixedSize(horizontal: true, vertical: false)
        .background(style.fill, in: Capsule())
        .overlay(Capsule().stroke(style.stroke, lineWidth: Self.strokeWidth))
        .accessibilityElement(children: .combine)
    }
}
