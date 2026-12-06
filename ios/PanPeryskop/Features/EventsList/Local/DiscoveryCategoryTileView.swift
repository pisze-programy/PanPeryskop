import SwiftUI

struct DiscoveryCategoryTileView: View {
    let category: DiscoveryHubCategory
    let onTap: () -> Void

    private static let iconSpacing: CGFloat = 6
    private static let horizontalPadding: CGFloat = 12
    private static let verticalPadding: CGFloat = 9
    private static let borderOpacity: Double = 0.08
    private static let borderWidth: CGFloat = 0.5

    var body: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            tileContent
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(category.label), \(category.count)")
        .accessibilityAddTraits(.isButton)
    }

    private var tileContent: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return HStack(spacing: Self.iconSpacing) {
            Image(systemName: category.symbolName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            Text(category.label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
            Text("\(category.count)")
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(.horizontal, Self.horizontalPadding)
        .padding(.vertical, Self.verticalPadding)
        .background(Color(.secondarySystemGroupedBackground), in: shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: Self.borderWidth))
        .contentShape(shape)
    }
}
