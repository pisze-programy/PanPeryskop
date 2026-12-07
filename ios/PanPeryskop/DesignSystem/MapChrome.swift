import SwiftUI

/// Scope capsule above the bottom bar. Shows a small loader on the side
/// that is loading.
struct CategoryPill: View {
    let selection: MapCategory
    var eventsLoading: Bool = false
    var tripsLoading: Bool = false
    let onSelect: (MapCategory) -> Void

    var body: some View {
        HStack(spacing: 4) {
            ForEach(MapCategory.visibleCases) { cat in
                Button {
                    guard selection != cat else { return }
                    Haptics.selection()
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
                        onSelect(cat)
                    }
                } label: {
                    HStack(spacing: 6) {
                        if cat == .events && eventsLoading { loader }
                        Text(cat.label)
                            .font(.subheadline.weight(.semibold))
                            .foregroundColor(.primary)
                        if cat == .trips && tripsLoading { loader }
                    }
                    .padding(.horizontal, Theme.Spacing.l)
                    .padding(.vertical, Theme.Spacing.s)
                    .background {
                        if selection == cat {
                            Capsule()
                                .fill(Theme.Palette.surfaceRaised)
                                .shadow(color: .black.opacity(0.2), radius: 4, x: 0, y: 2)
                        }
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .background {
            Capsule()
                .fill(.ultraThinMaterial)
                .shadow(color: Theme.Palette.shadow, radius: 10, x: 0, y: 4)
        }
        .overlay(Capsule().stroke(.white.opacity(0.2), lineWidth: 1))
    }

    private var loader: some View {
        ProgressView()
            .controlSize(.mini)
            .tint(.secondary)
    }
}

/// Map picker pill (city / airport) — opens a picker sheet.
struct MapPickerPill: View {
    let title: String
    var horizontalPadding: CGFloat = 20
    var usesOpaqueSurface: Bool = false
    let action: () -> Void

    private static let opaqueBorderOpacity: Double = 0.08

    var body: some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            HStack(spacing: 6) {
                Text(title)
                    .font(.headline)
                    .fontWeight(.semibold)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .padding(.horizontal, horizontalPadding)
            .padding(.vertical, Theme.Spacing.s)
            .background { pillBackground }
            .overlay(Capsule().stroke(borderColor, lineWidth: borderWidth))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var pillBackground: some View {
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

    private var borderColor: Color {
        usesOpaqueSurface ? Color.primary.opacity(Self.opaqueBorderOpacity) : Theme.Palette.hairline
    }

    private var borderWidth: CGFloat {
        usesOpaqueSurface ? 0.75 : 1
    }
}
