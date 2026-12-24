import SwiftUI

struct HolidayTermPillsStrip: View, Equatable {
    let pills: [HolidayTermPillPresentation]
    let overflowTermsCount: Int
    let onInvertedSurface: Bool
    let onSelectOffer: (HolidayOffer) -> Void
    let onShowAllTerms: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @ScaledMetric(relativeTo: .caption2) private var stripHeight: CGFloat = 32

    private static let pillSpacing: CGFloat = 8
    private static let pillCornerRadius: CGFloat = 8
    private static let horizontalPadding: CGFloat = 12
    private static let verticalPadding: CGFloat = 8
    private static let scrollHorizontalMargin: CGFloat = Theme.Spacing.m

    init(
        pills: [HolidayTermPillPresentation],
        overflowTermsCount: Int = 0,
        onInvertedSurface: Bool,
        onSelectOffer: @escaping (HolidayOffer) -> Void,
        onShowAllTerms: (() -> Void)? = nil
    ) {
        self.pills = pills
        self.overflowTermsCount = overflowTermsCount
        self.onInvertedSurface = onInvertedSurface
        self.onSelectOffer = onSelectOffer
        self.onShowAllTerms = onShowAllTerms
    }

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.pills == rhs.pills
            && lhs.overflowTermsCount == rhs.overflowTermsCount
            && lhs.onInvertedSurface == rhs.onInvertedSurface
    }

    var body: some View {
        if pills.isEmpty {
            overflowOnlyRow
        } else {
            pillsScrollRow
        }
    }

    private var overflowOnlyRow: some View {
        HStack(spacing: 0) {
            moreTermsButton
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Self.scrollHorizontalMargin)
    }

    private var pillsScrollRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Self.pillSpacing) {
                ForEach(Array(pills.enumerated()), id: \.offset) { _, pill in
                    pillButton(pill)
                }
                moreTermsButton
            }
            .padding(.horizontal, Self.scrollHorizontalMargin)
        }
        .frame(height: stripHeight)
    }

    @ViewBuilder
    private var moreTermsButton: some View {
        if overflowTermsCount > 0, let onShowAllTerms {
            let shape = RoundedRectangle(cornerRadius: Self.pillCornerRadius, style: .continuous)
            Button {
                Haptics.selection()
                onShowAllTerms()
            } label: {
                Text("+\(overflowTermsCount) więcej")
                    .font(.caption2.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(foregroundColor(isPrimary: true))
                    .lineLimit(1)
                    .padding(.horizontal, Self.horizontalPadding)
                    .padding(.vertical, Self.verticalPadding)
                    .background(backgroundColor(isPrimary: true), in: shape)
                    .overlay(shape.stroke(borderColor(isPrimary: true), lineWidth: 0.75))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Pokaż wszystkie terminy, jeszcze \(overflowTermsCount)")
        }
    }

    private func pillButton(_ pill: HolidayTermPillPresentation) -> some View {
        let shape = RoundedRectangle(cornerRadius: Self.pillCornerRadius, style: .continuous)
        return Button {
            Haptics.selection()
            onSelectOffer(pill.offer)
        } label: {
            Text(pill.label)
                .font(.caption2.weight(pill.isPrimary ? .semibold : .medium))
                .monospacedDigit()
                .foregroundStyle(foregroundColor(isPrimary: pill.isPrimary))
                .lineLimit(1)
                .padding(.horizontal, Self.horizontalPadding)
                .padding(.vertical, Self.verticalPadding)
                .background(backgroundColor(isPrimary: pill.isPrimary), in: shape)
                .overlay(shape.stroke(borderColor(isPrimary: pill.isPrimary), lineWidth: 0.75))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(pill.accessibilityLabel)
    }

    private func foregroundColor(isPrimary: Bool) -> Color {
        if onInvertedSurface {
            return isPrimary ? Color(red: 1.0, green: 0.80, blue: 0.36) : Theme.Palette.Highlight.secondary
        }
        if isPrimary {
            return colorScheme == .dark ? Color(red: 0.44, green: 0.72, blue: 1.0) : Color(red: 0.0, green: 0.38, blue: 0.85)
        }
        return colorScheme == .dark ? Color.white.opacity(0.76) : Color.primary.opacity(0.72)
    }

    private func backgroundColor(isPrimary: Bool) -> Color {
        if onInvertedSurface {
            return isPrimary
                ? Color(red: 1.0, green: 0.68, blue: 0.16).opacity(0.18)
                : Color.white.opacity(0.08)
        }
        if isPrimary {
            return Color.accentColor.opacity(colorScheme == .dark ? 0.22 : 0.11)
        }
        return Color(.tertiarySystemFill).opacity(colorScheme == .dark ? 0.75 : 0.65)
    }

    private func borderColor(isPrimary: Bool) -> Color {
        if onInvertedSurface {
            return isPrimary
                ? Color(red: 1.0, green: 0.74, blue: 0.28).opacity(0.50)
                : Color.white.opacity(0.16)
        }
        if isPrimary {
            return Color.accentColor.opacity(colorScheme == .dark ? 0.50 : 0.30)
        }
        return Color.primary.opacity(0.08)
    }
}
