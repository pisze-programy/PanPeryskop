import Foundation

struct HolidayTermPillPresentation: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let offer: HolidayOffer
    let label: String
    let isPrimary: Bool
    let accessibilityLabel: String

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id
            && lhs.offer.offerURL == rhs.offer.offerURL
            && lhs.label == rhs.label
            && lhs.isPrimary == rhs.isPrimary
            && lhs.accessibilityLabel == rhs.accessibilityLabel
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
        hasher.combine(offer.offerURL)
        hasher.combine(label)
        hasher.combine(isPrimary)
        hasher.combine(accessibilityLabel)
    }

    static func make(
        for offer: HolidayOffer,
        isPrimary: Bool,
        includesBoard: Bool,
        originLabel: String? = nil,
        referenceYear: Int,
        region: Region
    ) -> HolidayTermPillPresentation {
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        let priceText = region.localPrice(offer.pricePerPerson)
        let boardText = HolidayFormatters.displayBoardLabel(for: offer, languageCode: region.languageCode)
        let label = makePillLabel(
            dateText: dateText,
            nightsText: nightsText,
            originLabel: originLabel,
            boardText: includesBoard ? boardText : nil,
            priceText: priceText
        )
        let accessibility = makePillAccessibility(
            hotelName: offer.hotelName,
            dateText: dateText,
            nightsText: nightsText,
            originLabel: originLabel,
            boardText: boardText,
            priceText: priceText
        )
        return HolidayTermPillPresentation(
            id: offer.id,
            offer: offer,
            label: label,
            isPrimary: isPrimary,
            accessibilityLabel: accessibility
        )
    }

    private static func makePillLabel(
        dateText: String,
        nightsText: String,
        originLabel: String?,
        boardText: String?,
        priceText: String
    ) -> String {
        var parts = [dateText, nightsText]
        if let originLabel {
            parts.append(originLabel)
        }
        if let boardText {
            parts.append(boardText)
        }
        parts.append(priceText)
        return parts.joined(separator: " · ")
    }

    private static func makePillAccessibility(
        hotelName: String,
        dateText: String,
        nightsText: String,
        originLabel: String?,
        boardText: String?,
        priceText: String
    ) -> String {
        var parts = [hotelName, dateText, nightsText]
        if let originLabel {
            parts.append("Wylot: \(originLabel)")
        }
        if let boardText {
            parts.append(boardText)
        }
        parts.append("\(priceText) za osobę")
        return parts.joined(separator: ", ")
    }
}

struct HolidayRowPresentation: Equatable, Hashable, Sendable {
    static let maxInlineTermPills = 4

    let eyebrowText: String
    let starsText: String?
    let ratingText: String?
    let isRoundTrip: Bool
    let savingsText: String?
    let tripSummaryText: String
    let priceText: String
    let originBadgeText: String?
    let cornerBadge: HolidayResolvedCornerBadge?
    let hasVerifiedDiscount: Bool
    let termPills: [HolidayTermPillPresentation]
    let overflowTermsCount: Int
    let allTerms: [HolidayOffer]
    let accessibilitySummary: String

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.eyebrowText == rhs.eyebrowText
            && lhs.starsText == rhs.starsText
            && lhs.ratingText == rhs.ratingText
            && lhs.isRoundTrip == rhs.isRoundTrip
            && lhs.savingsText == rhs.savingsText
            && lhs.tripSummaryText == rhs.tripSummaryText
            && lhs.priceText == rhs.priceText
            && lhs.originBadgeText == rhs.originBadgeText
            && lhs.cornerBadge == rhs.cornerBadge
            && lhs.hasVerifiedDiscount == rhs.hasVerifiedDiscount
            && lhs.overflowTermsCount == rhs.overflowTermsCount
            && lhs.allTerms.count == rhs.allTerms.count
            && lhs.allTerms.first?.id == rhs.allTerms.first?.id
            && lhs.allTerms.first?.offerURL == rhs.allTerms.first?.offerURL
            && Self.termsMatch(lhs.allTerms, rhs.allTerms)
            && lhs.termPills == rhs.termPills
            && lhs.accessibilitySummary == rhs.accessibilitySummary
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(eyebrowText)
        hasher.combine(starsText)
        hasher.combine(ratingText)
        hasher.combine(isRoundTrip)
        hasher.combine(savingsText)
        hasher.combine(tripSummaryText)
        hasher.combine(priceText)
        hasher.combine(originBadgeText)
        hasher.combine(cornerBadge)
        hasher.combine(hasVerifiedDiscount)
        hasher.combine(overflowTermsCount)
        hashTerms(into: &hasher)
        hasher.combine(termPills)
        hasher.combine(accessibilitySummary)
    }

    private static func termsMatch(_ lhs: [HolidayOffer], _ rhs: [HolidayOffer]) -> Bool {
        guard lhs.count == rhs.count else { return false }
        return zip(lhs, rhs).allSatisfy { left, right in
            left.id == right.id && left.offerURL == right.offerURL
        }
    }

    private func hashTerms(into hasher: inout Hasher) {
        hasher.combine(allTerms.count)
        for term in allTerms {
            hasher.combine(term.id)
            hasher.combine(term.offerURL)
        }
    }

    var showsTermPills: Bool {
        !termPills.isEmpty || overflowTermsCount > 0
    }

    var moreTermsLabel: String? {
        overflowTermsCount > 0 ? "+\(overflowTermsCount) więcej" : nil
    }

    static func make(
        for offer: HolidayOffer,
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        region: Region
    ) -> HolidayRowPresentation {
        let group = HolidayHotelGroup(id: offer.id, primaryOffer: offer, terms: [offer])
        return make(
            for: group,
            todayIso: todayIso,
            referenceYear: referenceYear,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            region: region
        )
    }

    static func make(
        for group: HolidayHotelGroup,
        todayIso: String,
        referenceYear: Int,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        region: Region
    ) -> HolidayRowPresentation {
        let offer = group.primaryOffer
        let cornerBadge = HolidayFiltering.resolveCornerBadge(for: offer, todayIso: todayIso)
        let eyebrow = makeEyebrow(for: offer)
        let starsText = offer.stars > 0 ? HolidayFormatters.starsText(offer.stars) : nil
        let ratingWord = HolidayScoring.bayesianRating(for: offer).map { region.hotelScoreLabel($0) }
        let ratingText = ratingWord.map { offer.stars > 0 ? "· \($0)" : $0 }
        let savingsText = HolidayFormatters.operatorSavingsText(for: offer, region: region)
        let boardText = HolidayFormatters.displayBoardLabel(for: offer, languageCode: region.languageCode)
        let tripSummary = makeTripSummary(
            group: group,
            boardText: boardText,
            referenceYear: referenceYear
        )
        let priceText = region.localPrice(offer.pricePerPerson)
        let originBadge = showsOriginTag ? resolvedOriginLabel(for: offer.originCode, map: originCityByCode) : nil
        let termPills = makeTermPills(
            for: group,
            showsOriginTag: showsOriginTag,
            originCityByCode: originCityByCode,
            referenceYear: referenceYear,
            region: region
        )
        let shownTermsCount = group.hasMultipleTerms
            ? min(group.terms.count, Self.maxInlineTermPills)
            : group.terms.count
        let overflowTermsCount = max(0, group.totalTermsCount - shownTermsCount)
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
            isRoundTrip: offer.isRoundTrip,
            savingsText: savingsText,
            tripSummaryText: tripSummary,
            priceText: priceText,
            originBadgeText: originBadge,
            cornerBadge: cornerBadge,
            hasVerifiedDiscount: offer.hasVerifiedDiscount,
            termPills: termPills,
            overflowTermsCount: overflowTermsCount,
            allTerms: group.terms,
            accessibilitySummary: summary
        )
    }

    private static func makeTripSummary(
        group: HolidayHotelGroup,
        boardText: String?,
        referenceYear: Int
    ) -> String {
        if group.hasMultipleTerms {
            return boardText ?? ""
        }
        let offer = group.primaryOffer
        let dateText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        let nightsText = HolidayFormatters.nightsLabel(offer.nights)
        guard let boardText else {
            return "\(dateText) · \(nightsText)"
        }
        return "\(dateText) · \(nightsText) · \(boardText)"
    }

    private static func makeTermPills(
        for group: HolidayHotelGroup,
        showsOriginTag: Bool,
        originCityByCode: [String: String],
        referenceYear: Int,
        region: Region
    ) -> [HolidayTermPillPresentation] {
        guard group.hasMultipleTerms else { return [] }
        let includesBoard = group.hasDistinctBoards
        let includesOrigin = showsOriginTag && group.hasDistinctOrigins
        return group.terms.prefix(Self.maxInlineTermPills).enumerated().map { index, term in
            let originLabel = includesOrigin
                ? resolvedOriginLabel(for: term.originCode, map: originCityByCode)
                : nil
            return HolidayTermPillPresentation.make(
                for: term,
                isPrimary: index == 0,
                includesBoard: includesBoard,
                originLabel: originLabel,
                referenceYear: referenceYear,
                region: region
            )
        }
    }

    private static func makeEyebrow(for offer: HolidayOffer) -> String {
        let regionText = eyebrowRegionText(for: offer)
        return [offer.country, regionText, offer.operatorName]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private static func eyebrowRegionText(for offer: HolidayOffer) -> String {
        guard offer.isRoundTrip else { return offer.region }
        let normalized = PolishFuzzyMatcher.normalize(offer.region)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if normalized == "wycieczka objazdowa" || normalized == "wyc objazdowe" || normalized == "wyc. objazdowe" {
            return ""
        }
        return offer.region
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
        if offer.isRoundTrip {
            parts.append("Wycieczka objazdowa")
        }
        if let cornerBadge {
            parts.append(cornerBadge.accessibilityLabel)
        }
        if let savingsText {
            parts.append(savingsText)
        }
        if !tripSummary.isEmpty {
            parts.append(tripSummary)
        }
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
