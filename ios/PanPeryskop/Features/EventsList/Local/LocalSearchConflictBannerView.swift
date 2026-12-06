import SwiftUI

struct LocalSearchConflictBannerView: View {
    let filterTagIds: Set<String>?
    let visibleTags: [TagPill]
    let dayRange: DayRange
    let inFilterCount: Int
    let outsideFilterCount: Int
    let ignoreFiltersInSearch: Bool
    let onShowAll: () -> Void
    let onRestoreFilter: () -> Void

    private static let borderOpacity: Double = 0.06
    private static let overrideFillOpacity: Double = 0.10
    private static let overrideStrokeOpacity: Double = 0.22
    private static let emptyIconSize: CGFloat = 32

    private enum Mode {
        case hidden
        case overrideActive
        case partialConflict
        case emptyInFilterConflict
    }

    var body: some View {
        switch mode {
        case .hidden:
            EmptyView()
        case .overrideActive:
            overrideStrip
        case .partialConflict:
            partialStrip
        case .emptyInFilterConflict:
            emptyConflictCard
        }
    }

    private var mode: Mode {
        if ignoreFiltersInSearch && isAnyFilterNarrowed {
            return .overrideActive
        }
        if inFilterCount > 0 && outsideFilterCount > 0 {
            return .partialConflict
        }
        if inFilterCount == 0 && outsideFilterCount > 0 {
            return .emptyInFilterConflict
        }
        return .hidden
    }

    private var isAnyFilterNarrowed: Bool {
        isTagNarrowed || isDateNarrowed
    }

    private var isTagNarrowed: Bool {
        guard let filterTagIds, !filterTagIds.isEmpty else { return false }
        let visibleIds = Set(visibleTags.map(\.id))
        return visibleIds.isEmpty || filterTagIds != visibleIds
    }

    private var isDateNarrowed: Bool {
        !dayRange.isDefaultOpen
    }

    private var singleTagName: String? {
        guard let filterTagIds, filterTagIds.count == 1, let tagId = filterTagIds.first else {
            return nil
        }
        return visibleTags.first(where: { $0.id == tagId })?.label ?? tagId
    }

    private var dayRangeLabel: String {
        DayLabels.rangePill(dayRange)
    }

    private var totalCountLabel: String {
        PolishFuzzyMatcher.resultsCountLabel(inFilterCount + outsideFilterCount)
    }

    private var scopeText: String {
        let countLabel = PolishFuzzyMatcher.resultsCountLabel(outsideFilterCount)
        if isTagNarrowed && !isDateNarrowed {
            return tagOnlyScopeText(countLabel: countLabel)
        }
        if !isTagNarrowed && isDateNarrowed {
            return "Poza zakresem „\(dayRangeLabel)”: \(countLabel)"
        }
        return "Poza filtrami: \(countLabel)"
    }

    private func tagOnlyScopeText(countLabel: String) -> String {
        guard let tagName = singleTagName else {
            return "Poza wybranymi filtrami: \(countLabel)"
        }
        return "Poza filtrem „\(tagName)”: \(countLabel)"
    }

    private var emptyTitleText: String {
        if isTagNarrowed && !isDateNarrowed, let tagName = singleTagName {
            return "Brak w „\(tagName)”"
        }
        if !isTagNarrowed && isDateNarrowed {
            return "Brak w zakresie „\(dayRangeLabel)”"
        }
        return "Brak w wybranych filtrach"
    }

    private var overrideStrip: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return HStack(spacing: Theme.Spacing.s) {
            Text("Wszystkie wydarzenia · \(totalCountLabel)")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.85)
            Spacer(minLength: Theme.Spacing.s)
            Button("Przywróć filtr") {
                Haptics.selection()
                onRestoreFilter()
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color.accentColor)
            .buttonStyle(.plain)
            .fixedSize(horizontal: true, vertical: false)
        }
        .padding(.horizontal, Theme.Spacing.m)
        .padding(.vertical, 10)
        .background(Color.accentColor.opacity(Self.overrideFillOpacity), in: shape)
        .overlay(shape.stroke(Color.accentColor.opacity(Self.overrideStrokeOpacity), lineWidth: 0.5))
    }

    private var partialStrip: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return Button {
            Haptics.selection()
            onShowAll()
        } label: {
            partialStripLabel
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Theme.Spacing.m)
                .padding(.vertical, 10)
                .background(Color(.secondarySystemGroupedBackground), in: shape)
                .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
                .contentShape(shape)
        }
        .buttonStyle(.plain)
    }

    private var partialStripLabel: some View {
        let linkText = Text("Pokaż wszystkie")
            .foregroundStyle(Color.accentColor)
            .fontWeight(.semibold)
        return Text("\(scopeText) · \(linkText)")
            .foregroundStyle(.secondary)
            .font(.footnote)
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.85)
    }

    private var emptyConflictCard: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
        return VStack(spacing: Theme.Spacing.m) {
            Image(systemName: "line.3.horizontal.decrease.circle")
                .font(.system(size: Self.emptyIconSize, weight: .regular))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            emptyConflictCopy
            showAllPrimaryButton
            Text("Zapisany filtr pozostanie bez zmian")
                .font(.caption)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Spacing.xl)
        .padding(.horizontal, Theme.Spacing.l)
        .background(Color(.secondarySystemGroupedBackground), in: shape)
        .overlay(shape.stroke(Color.primary.opacity(Self.borderOpacity), lineWidth: 0.5))
        .padding(.top, Theme.Spacing.s)
    }

    private var emptyConflictCopy: some View {
        VStack(spacing: Theme.Spacing.xs) {
            Text(emptyTitleText)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .multilineTextAlignment(.center)
            Text(scopeText)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .monospacedDigit()
                .multilineTextAlignment(.center)
        }
    }

    private var showAllPrimaryButton: some View {
        Button {
            Haptics.selection()
            onShowAll()
        } label: {
            Text("Pokaż wszystkie (\(outsideFilterCount))")
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .background(Color.accentColor, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}
