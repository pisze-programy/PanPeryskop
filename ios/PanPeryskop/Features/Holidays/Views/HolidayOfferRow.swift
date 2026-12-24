import SwiftUI

struct HolidayOfferRow: View, Equatable {
    let offer: HolidayOffer
    let presentation: HolidayRowPresentation
    let isHighlighted: Bool
    let onSelect: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void
    var onShowAllTerms: ((HolidayHotelGroup) -> Void)? = nil

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private static let borderOpacity: Double = 0.06
    private static let accentWashRadius: CGFloat = 220
    private static let pillsTopSpacing: CGFloat = 10

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.offer.id == rhs.offer.id
            && lhs.offer.imageURL == rhs.offer.imageURL
            && lhs.offer.offerURL == rhs.offer.offerURL
            && lhs.presentation == rhs.presentation
            && lhs.isHighlighted == rhs.isHighlighted
    }

    private var usesAccessibilityLayout: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    var body: some View {
        cardContent
    }

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
    }

    private var cardContent: some View {
        VStack(alignment: .leading, spacing: Self.pillsTopSpacing) {
            primaryCardButton
                .padding(.horizontal, Theme.Spacing.m)
            termPillsSection
        }
        .padding(.vertical, Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { cardBackground }
        .overlay(cardBorder)
        .padding(.vertical, isHighlighted ? Theme.Palette.Highlight.verticalMargin : 0)
    }

    private var primaryCardButton: some View {
        Button {
            Haptics.selection()
            onSelect(offer)
        } label: {
            rowBody
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(presentation.accessibilitySummary)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Otwórz w Safari") {
            onOpenInSafari(offer)
        }
        .accessibilityAction(named: "Udostępnij link") {
            onShare(offer)
        }
    }

    @ViewBuilder
    private var termPillsSection: some View {
        if !presentation.termPills.isEmpty || presentation.overflowTermsCount > 0 {
            HolidayTermPillsStrip(
                pills: presentation.termPills,
                overflowTermsCount: presentation.overflowTermsCount,
                onInvertedSurface: isHighlighted,
                onSelectOffer: onSelect,
                onShowAllTerms: showAllTermsAction
            )
            .equatable()
        }
    }

    private var showAllTermsAction: (() -> Void)? {
        guard presentation.overflowTermsCount > 0, let onShowAllTerms else { return nil }
        let selectedOffer = offer
        let terms = presentation.allTerms
        return {
            let group = HolidayHotelGroup(id: selectedOffer.id, primaryOffer: selectedOffer, terms: terms)
            onShowAllTerms(group)
        }
    }

    @ViewBuilder
    private var rowBody: some View {
        if usesAccessibilityLayout {
            accessibleRowBody
        } else {
            standardRowBody
        }
    }

    private var standardRowBody: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            HolidayOfferThumbnail(url: offer.imageURL)
                .equatable()
            detailsColumn
        }
    }

    private var accessibleRowBody: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            HStack(alignment: .center, spacing: Theme.Spacing.m) {
                HolidayOfferThumbnail(url: offer.imageURL, size: 64)
                    .equatable()
                Spacer(minLength: 0)
                priceBlock
            }
            eyebrowLine
            hotelTitleText
            starsAndRatingLine
            savingsLine
            footerMetaText
        }
    }

    private var detailsColumn: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            eyebrowLine
            hotelTitleText
            starsAndRatingLine
            savingsLine
            Spacer(minLength: Theme.Spacing.s)
            footerRow
        }
        .frame(maxWidth: .infinity, minHeight: HolidayOfferThumbnail.defaultSize, alignment: .topLeading)
    }

    private var eyebrowLine: some View {
        HStack(alignment: .center, spacing: 6) {
            HolidayCountryFlagView(country: offer.country, style: .roundedRect)
                .equatable()
            Text(presentation.eyebrowText)
                .font(.caption.weight(.semibold))
                .foregroundStyle(secondaryStyle)
                .lineLimit(1)
            Spacer(minLength: 4)
            cornerBadgeSlot
        }
    }

    @ViewBuilder
    private var cornerBadgeSlot: some View {
        if let cornerBadge = presentation.cornerBadge {
            HolidayCornerBadgeView(badge: cornerBadge, onInvertedSurface: isHighlighted)
                .equatable()
        }
    }

    private var hotelTitleText: some View {
        Text(offer.hotelName)
            .font(.subheadline.weight(.bold))
            .foregroundStyle(primaryStyle)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder
    private var starsAndRatingLine: some View {
        if presentation.starsText != nil || presentation.ratingText != nil || presentation.isRoundTrip {
            HStack(spacing: 5) {
                starsView
                ratingWordView
                roundTripBadge
            }
            .lineLimit(1)
        }
    }

    @ViewBuilder
    private var starsView: some View {
        if let starsText = presentation.starsText {
            Text(starsText)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(starColor)
        }
    }

    @ViewBuilder
    private var ratingWordView: some View {
        if let ratingText = presentation.ratingText {
            Text(ratingText)
                .font(.caption)
                .foregroundStyle(secondaryStyle)
        }
    }

    @ViewBuilder
    private var roundTripBadge: some View {
        if presentation.isRoundTrip {
            Text("Objazdowa")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(roundTripForeground)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(roundTripBackground, in: Capsule())
        }
    }

    @ViewBuilder
    private var savingsLine: some View {
        if let savingsText = presentation.savingsText {
            Text(savingsText)
                .font(.caption2.weight(.medium))
                .foregroundStyle(savingsColor)
                .lineLimit(1)
        }
    }

    private var footerRow: some View {
        HStack(alignment: .lastTextBaseline, spacing: Theme.Spacing.s) {
            footerMetaText
            Spacer(minLength: 4)
            priceBlock
        }
    }

    @ViewBuilder
    private var footerMetaText: some View {
        if presentation.originBadgeText != nil || !presentation.tripSummaryText.isEmpty {
            HStack(spacing: 4) {
                originMicroTag
                tripSummaryLabel
            }
        }
    }

    @ViewBuilder
    private var tripSummaryLabel: some View {
        if !presentation.tripSummaryText.isEmpty {
            Text(presentation.tripSummaryText)
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(secondaryStyle)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var originMicroTag: some View {
        if let originBadge = presentation.originBadgeText {
            HStack(spacing: 2) {
                Image(systemName: "airplane")
                    .font(.caption2)
                Text(originBadge)
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(secondaryStyle)
        }
    }

    private var priceBlock: some View {
        HStack(alignment: .firstTextBaseline, spacing: 2) {
            Text(presentation.priceText)
                .font(.subheadline.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(priceColor)
            Text("/ os.")
                .font(.caption2)
                .foregroundStyle(secondaryStyle)
        }
        .lineLimit(1)
        .layoutPriority(1)
    }

    @ViewBuilder
    private var cardBackground: some View {
        if isHighlighted {
            cardShape
                .fill(highlightGradient)
                .shadow(
                    color: Theme.Palette.Highlight.shadow(colorScheme),
                    radius: Theme.Palette.Highlight.shadowRadius,
                    x: 0,
                    y: Theme.Palette.Highlight.shadowY
                )
                .overlay { highlightWash }
        } else {
            cardShape.fill(Color(.secondarySystemGroupedBackground))
        }
    }

    private var highlightGradient: LinearGradient {
        LinearGradient(
            colors: Theme.Palette.Highlight.backgroundColors(colorScheme),
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    @ViewBuilder
    private var highlightWash: some View {
        if let wash = Theme.Palette.Highlight.accentWash(colorScheme) {
            cardShape.fill(
                RadialGradient(
                    colors: [wash, .clear],
                    center: .topLeading,
                    startRadius: 0,
                    endRadius: Self.accentWashRadius
                )
            )
        }
    }

    private var cardBorder: some View {
        let color = isHighlighted ? highlightBorderColor : Color.primary.opacity(Self.borderOpacity)
        let width: CGFloat = isHighlighted ? Theme.Palette.Highlight.strokeWidth(colorScheme) : 0.5
        return cardShape.stroke(color, lineWidth: width)
    }

    private var highlightBorderColor: Color {
        if case .drop = presentation.cornerBadge {
            return Color(red: 0.29, green: 0.87, blue: 0.50).opacity(colorScheme == .dark ? 0.55 : 0.45)
        }
        return Color(red: 1.0, green: 0.76, blue: 0.30).opacity(colorScheme == .dark ? 0.55 : 0.45)
    }

    private var primaryStyle: AnyShapeStyle {
        isHighlighted ? AnyShapeStyle(Theme.Palette.Highlight.title) : AnyShapeStyle(.primary)
    }

    private var secondaryStyle: AnyShapeStyle {
        isHighlighted
            ? AnyShapeStyle(Theme.Palette.Highlight.secondary)
            : AnyShapeStyle(Theme.Palette.neutral(colorScheme))
    }

    private var starColor: Color {
        (isHighlighted || colorScheme == .dark)
            ? Color(red: 0.85, green: 0.71, blue: 0.36)
            : Color(red: 0.72, green: 0.53, blue: 0.04)
    }

    private var priceColor: Color {
        if presentation.hasVerifiedDiscount {
            return Theme.Palette.priceLow(isHighlighted ? .dark : colorScheme)
        }
        return isHighlighted ? Theme.Palette.Highlight.title : Color.primary
    }

    private var savingsColor: Color {
        Theme.Palette.priceLow(isHighlighted ? .dark : colorScheme)
    }

    private var roundTripForeground: Color {
        (isHighlighted || colorScheme == .dark)
            ? Color(red: 1.0, green: 0.78, blue: 0.34)
            : Color(red: 0.62, green: 0.34, blue: 0.02)
    }

    private var roundTripBackground: Color {
        (isHighlighted || colorScheme == .dark)
            ? Color(red: 1.0, green: 0.68, blue: 0.16).opacity(0.18)
            : Color(red: 0.996, green: 0.941, blue: 0.855)
    }
}
