import Foundation

struct HolidayRowPresentation: Equatable, Hashable, Sendable {
    let eyebrowText: String
    let starsText: String?
    let ratingText: String?
    let savingsText: String?
    let tripSummaryText: String
    let priceText: String
    let originBadgeText: String?
    let cornerBadge: HolidayResolvedCornerBadge?
    let hasVerifiedDiscount: Bool
    let accessibilitySummary: String

    static func make(
        for offer: HolidayOffer,
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        region: Region
    ) -> HolidayRowPresentation {
        let cornerBadge = HolidayFiltering.resolveCornerBadge(for: offer, todayIso: todayIso)
        let eyebrow = makeEyebrow(for: offer)
        let starsText = offer.stars > 0 ? HolidayFormatters.starsText(offer.stars) : nil
        let ratingWord = offer.rating.map { region.hotelScoreLabel($0) }
        let ratingText = ratingWord.map { offer.stars > 0 ? "· \($0)" : $0 }
        let savingsText = HolidayFormatters.operatorSavingsText(for: offer, region: region)
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        let boardText = HolidayFormatters.boardLabel(for: offer, languageCode: region.languageCode)
        let tripSummary = "\(dateText) · \(nightsText) · \(boardText)"
        let priceText = region.localPrice(offer.pricePerPerson)
        let originBadge = showsOriginTag ? resolvedOriginLabel(for: offer.originCode, map: originCityByCode) : nil
        let summary = makeAccessibilitySummary(
            offer: offer,
            ratingWord: ratingWord,
            cornerBadge: cornerBadge,
            savingsText: savingsText,
            tripSummary: tripSummary,
            priceText: priceText,
            originBadge: originBadge
        )
        return HolidayRowPresentation(
            eyebrowText: eyebrow,
            starsText: starsText,
            ratingText: ratingText,
            savingsText: savingsText,
            tripSummaryText: tripSummary,
            priceText: priceText,
            originBadgeText: originBadge,
            cornerBadge: cornerBadge,
            hasVerifiedDiscount: offer.hasVerifiedDiscount,
            accessibilitySummary: summary
        )
    }

    private static func makeEyebrow(for offer: HolidayOffer) -> String {
        [offer.country, offer.region, offer.operatorName]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private static func resolvedOriginLabel(for code: String, map: [String: String]) -> String {
        let upper = code.uppercased()
        return map[upper] ?? upper
    }

    private static func makeAccessibilitySummary(
        offer: HolidayOffer,
        ratingWord: String?,
        cornerBadge: HolidayResolvedCornerBadge?,
        savingsText: String?,
        tripSummary: String,
        priceText: String,
        originBadge: String?
    ) -> String {
        var parts = [offer.hotelName, offer.country, offer.operatorName]
        if let originBadge {
            parts.append("Wylot: \(originBadge)")
        }
        if let starsLabel = HolidayFormatters.starsAccessibilityLabel(offer.stars) {
            parts.append(starsLabel)
        }
        if let ratingWord {
            parts.append(ratingWord)
        }
        if let cornerBadge {
            parts.append(cornerBadge.accessibilityLabel)
        }
        if let savingsText {
            parts.append(savingsText)
        }
        parts.append(tripSummary)
        parts.append("\(priceText) za osobę")
        return parts.joined(separator: ", ")
    }
}

struct HolidayShelfCardPresentation: Equatable, Hashable, Sendable {
    let topMetaText: String
    let priceText: String
    let nightsSuffixText: String
    let cornerBadge: HolidayResolvedCornerBadge?
    let hasVerifiedDiscount: Bool
    let accessibilityText: String

    static func make(
        for offer: HolidayOffer,
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String] = [:],
        region: Region
    ) -> HolidayShelfCardPresentation {
        let cornerBadge = HolidayFiltering.resolveCornerBadge(for: offer, todayIso: todayIso)
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let originLabel = originCityByCode[offer.originCode.uppercased()] ?? offer.originCode
        let topMeta = showsOriginTag ? "\(originLabel) · \(offer.country)" : "\(offer.country) · \(dateText)"
        let priceText = region.localPrice(offer.pricePerPerson)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        let accessibilityText = "\(offer.hotelName), \(offer.country), \(priceText), \(nightsText)"
        return HolidayShelfCardPresentation(
            topMetaText: topMeta,
            priceText: priceText,
            nightsSuffixText: "· \(nightsText)",
            cornerBadge: cornerBadge,
            hasVerifiedDiscount: offer.hasVerifiedDiscount,
            accessibilityText: accessibilityText
        )
    }
}
