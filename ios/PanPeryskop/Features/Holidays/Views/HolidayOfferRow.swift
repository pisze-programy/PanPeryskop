import SwiftUI

struct HolidayOfferRow: View, Equatable {
    let offer: HolidayOffer
    let cornerBadge: HolidayResolvedCornerBadge?
    let referenceYear: Int
    let isHighlighted: Bool
    let showsOriginTag: Bool
    let onSelect: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private static let borderOpacity: Double = 0.06
    private static let accentWashRadius: CGFloat = 220

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.offer == rhs.offer
            && lhs.cornerBadge == rhs.cornerBadge
            && lhs.referenceYear == rhs.referenceYear
            && lhs.isHighlighted == rhs.isHighlighted
            && lhs.showsOriginTag == rhs.showsOriginTag
    }

    private var usesAccessibilityLayout: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    var body: some View {
        Button {
            Haptics.selection()
            onSelect(offer)
        } label: {
            cardContent
        }
        .buttonStyle(.plain)
        .contextMenu {
            contextMenuItems
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Otwórz w Safari") {
            onOpenInSafari(offer)
        }
        .accessibilityAction(named: "Udostępnij link") {
            onShare(offer)
        }
    }

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
    }

    private var cardContent: some View {
        rowBody
            .padding(Theme.Spacing.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background { cardBackground }
            .overlay(cardBorder)
            .padding(.vertical, isHighlighted ? Theme.Palette.Highlight.verticalMargin : 0)
            .contentShape(cardShape)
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
        HStack(alignment: .top, spacing: Theme.Spacing.s) {
            Text(eyebrowText)
                .font(.caption.weight(.semibold))
                .foregroundStyle(secondaryStyle)
                .lineLimit(1)
            Spacer(minLength: 4)
            cornerBadgeSlot
        }
    }

    @ViewBuilder
    private var cornerBadgeSlot: some View {
        if let cornerBadge {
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
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var starsAndRatingLine: some View {
        if offer.stars > 0 || offer.rating != nil {
            HStack(spacing: 5) {
                starsView
                ratingWordView
            }
            .lineLimit(1)
        }
    }

    @ViewBuilder
    private var starsView: some View {
        if offer.stars > 0 {
            Text(HolidayFormatters.starsText(offer.stars))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(starColor)
        }
    }

    @ViewBuilder
    private var ratingWordView: some View {
        if let rating = offer.rating {
            Text(ratingDisplayText(rating))
                .font(.caption)
                .foregroundStyle(secondaryStyle)
        }
    }

    @ViewBuilder
    private var savingsLine: some View {
        if let savingsText = HolidayFormatters.operatorSavingsText(for: offer, region: region) {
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

    private var footerMetaText: some View {
        HStack(spacing: 4) {
            originMicroTag
            Text(tripSummaryText)
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(secondaryStyle)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var originMicroTag: some View {
        if showsOriginTag {
            HStack(spacing: 2) {
                Image(systemName: "airplane")
                    .font(.caption2)
                Text(offer.originCode)
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(secondaryStyle)
        }
    }

    private var priceBlock: some View {
        HStack(alignment: .firstTextBaseline, spacing: 2) {
            Text(region.localPrice(offer.pricePerPerson))
                .font(.subheadline.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(priceColor)
            Text("/ os.")
                .font(.caption2)
                .foregroundStyle(secondaryStyle)
        }
        .fixedSize(horizontal: true, vertical: false)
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
        if case .drop = cornerBadge {
            return Color(red: 0.29, green: 0.87, blue: 0.50).opacity(colorScheme == .dark ? 0.55 : 0.45)
        }
        if case .allInclusive = cornerBadge {
            return Color(red: 0.45, green: 0.84, blue: 1.0).opacity(colorScheme == .dark ? 0.55 : 0.45)
        }
        return Color(red: 1.0, green: 0.76, blue: 0.30).opacity(colorScheme == .dark ? 0.55 : 0.45)
    }

    @ViewBuilder
    private var contextMenuItems: some View {
        ShareLink(item: offer.offerURL) {
            Label("Udostępnij link", systemImage: "square.and.arrow.up")
        }
        Button {
            onOpenInSafari(offer)
        } label: {
            Label("Otwórz w Safari", systemImage: "safari")
        }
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
        if offer.hasVerifiedDiscount {
            return Theme.Palette.priceLow(isHighlighted ? .dark : colorScheme)
        }
        return isHighlighted ? Theme.Palette.Highlight.title : Color.primary
    }

    private var savingsColor: Color {
        Theme.Palette.priceLow(isHighlighted ? .dark : colorScheme)
    }

    private var eyebrowText: String {
        [offer.country, offer.region, offer.operatorName]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private var tripSummaryText: String {
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        let boardText = HolidayFormatters.boardLabel(for: offer, languageCode: region.languageCode)
        return "\(dateText) · \(nightsText) · \(boardText)"
    }

    private func ratingDisplayText(_ rating: Double) -> String {
        let word = region.hotelScoreLabel(rating)
        return offer.stars > 0 ? "· \(word)" : word
    }

    private var accessibilitySummary: String {
        Self.makeAccessibilitySummary(
            offer: offer,
            cornerBadge: cornerBadge,
            referenceYear: referenceYear,
            region: region
        )
    }

    static func makeAccessibilitySummary(
        offer: HolidayOffer,
        cornerBadge: HolidayResolvedCornerBadge?,
        referenceYear: Int,
        region: Region
    ) -> String {
        var parts = [offer.hotelName, offer.country, offer.operatorName]
        if let starsText = HolidayFormatters.starsAccessibilityLabel(offer.stars) {
            parts.append(starsText)
        }
        if let rating = offer.rating {
            parts.append(region.hotelScoreLabel(rating))
        }
        if let cornerBadge {
            parts.append(cornerBadge.accessibilityLabel)
        }
        if let savingsText = HolidayFormatters.operatorSavingsText(for: offer, region: region) {
            parts.append(savingsText)
        }
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        let boardText = HolidayFormatters.boardLabel(for: offer, languageCode: region.languageCode)
        parts.append("\(dateText) · \(nightsText) · \(boardText)")
        parts.append("\(region.localPrice(offer.pricePerPerson)) za osobę")
        return parts.joined(separator: ", ")
    }
}
