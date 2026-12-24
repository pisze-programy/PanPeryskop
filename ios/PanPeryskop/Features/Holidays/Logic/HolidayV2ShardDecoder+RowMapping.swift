import Foundation

extension HolidayV2ShardDecoder {
    private struct ResolvedBoard: Sendable {
        let group: HolidayBoardGroup
        let description: String
        let extraTagMask: Int
    }

    private struct ResolvedDiscount: Sendable {
        let percent: Int?
        let referencePrice: Int?
        let source: String?

        func isVerified(forPrice price: Int) -> Bool {
            guard let percent,
                  percent >= 10,
                  let source,
                  let referencePrice,
                  referencePrice - price >= 100
            else {
                return false
            }
            if source == "hist" { return percent <= 60 }
            if source == "op" { return percent <= 75 }
            return false
        }
    }

    static func decodeRow(
        at index: Int,
        source: ColumnarSource,
        catalog: HolidayV2Catalog,
        validatedImages: [URL?],
        baseEpochDays: Int,
        usesUnitScoreScale: Bool,
        dayCache: inout [Int: String],
        seenOfferIDCounts: inout [String: Int]
    ) -> HolidayOffer? {
        let hotelIdx = source.h[index]
        guard catalog.hotels.indices.contains(hotelIdx),
              let imageURL = validatedImages[hotelIdx]
        else {
            return nil
        }
        let hotel = catalog.hotels[hotelIdx]
        guard catalog.countries.indices.contains(hotel.countryIdx),
              catalog.regions.indices.contains(hotel.regionIdx),
              catalog.operators.indices.contains(source.op[index]),
              let provider = HolidayProviderRegistry.provider(at: source.src[index])
        else {
            return nil
        }
        let dayOffset = source.d[index]
        let nights = source.ni[index]
        let price = source.z[index]
        guard validDayOffsetRange.contains(dayOffset),
              validNightsRange.contains(nights),
              price > 0
        else {
            return nil
        }
        guard let originCode = resolveOriginCode(at: index, source: source, catalog: catalog),
              let board = resolveBoard(index: source.b[index]),
              let offerURL = reconstructOfferURL(
                  sourceIndex: source.src[index],
                  hotelSlug: hotel.hotelSlug,
                  token: source.u[index]
              )
        else {
            return nil
        }

        let departureDate = resolveDepartureDate(
            offset: dayOffset,
            baseEpochDays: baseEpochDays,
            cache: &dayCache
        )
        let signalFlagsRaw = source.fl[index]
        let tagFlagsRaw = resolveTagFlags(
            hotelTagsMask: hotel.hotelTagsMask,
            boardExtraTagMask: board.extraTagMask,
            signalFlagsRaw: signalFlagsRaw
        )
        let rating = hotel.ratingX100 > 0 ? Double(hotel.ratingX100) / 100.0 : nil
        let reviewsCount = hotel.reviewsCount > 0 ? hotel.reviewsCount : nil
        let operatorCount = resolveOperatorCount(source.oc[index])
        let discount = resolveDiscount(
            price: price,
            referencePrice: source.r[index],
            signalFlagsRaw: signalFlagsRaw
        )
        let maxOperatorPrice = resolveMaxOperatorPrice(
            price: price,
            rawMaxOperatorPrice: source.mp?[index],
            operatorCount: operatorCount
        )
        let score = resolveScore(
            rawScore: source.sc?[index],
            usesUnitScale: usesUnitScoreScale,
            stars: hotel.stars,
            rating: rating,
            reviewsCount: reviewsCount,
            hasDiscount: discount.source != nil && (discount.percent ?? 0) >= 10
        )
        let browseCapabilities = resolveBrowseCapabilities(
            at: index,
            source: source,
            boardIndex: source.b[index],
            nights: nights,
            signalFlagsRaw: signalFlagsRaw,
            hasVerifiedDiscount: discount.isVerified(forPrice: price)
        )
        let baseOfferID = makeOfferID(
            prefix: provider.idPrefix,
            hotelId: hotel.hotelId,
            originCode: originCode,
            departureDate: departureDate,
            nights: nights,
            boardIndex: source.b[index],
            operatorIndex: source.op[index],
            pricePLN: price
        )
        let offerID = disambiguateOfferID(baseOfferID, seenCounts: &seenOfferIDCounts)

        return HolidayOffer(
            id: offerID,
            hotelName: hotel.name,
            country: catalog.countries[hotel.countryIdx],
            region: catalog.regions[hotel.regionIdx],
            operatorName: catalog.operators[source.op[index]],
            stars: hotel.stars,
            originCode: originCode,
            departureDate: departureDate,
            nights: nights,
            boardGroup: board.group,
            boardDescription: board.description,
            pricePerPerson: price,
            imageURL: imageURL,
            offerURL: offerURL,
            sourceHost: provider.host,
            score: score,
            rating: rating,
            reviewsCount: reviewsCount,
            signalFlagsRaw: signalFlagsRaw,
            tagFlagsRaw: tagFlagsRaw,
            discountPercent: discount.percent,
            referencePricePLN: discount.referencePrice,
            discountSource: discount.source,
            cornerBadge: nil,
            operatorCount: operatorCount,
            maxOperatorPricePLN: maxOperatorPrice,
            browseCapabilities: browseCapabilities,
            catalogHotelId: hotel.hotelId
        )
    }

    static func buildRawOfferURL(
        provider: HolidayProviderSpec,
        hotelSlug: String,
        token: String
    ) -> String? {
        guard !token.hasPrefix("//") else { return nil }
        if token.hasPrefix("/") {
            return provider.canonicalOrigin + token
        }
        guard provider.sourceIndex == HolidayProviderRegistry.flySourceIndex else { return nil }
        guard !token.contains("://"), !token.contains("/"), !token.contains("?"), !token.contains("#") else {
            return nil
        }
        let cleanSlug = trimSlashes(hotelSlug)
        guard !cleanSlug.isEmpty else { return nil }
        return "\(provider.canonicalOrigin)/wycieczka/\(cleanSlug)/\(token)/"
    }

    private static func trimSlashes(_ value: String) -> String {
        value
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    private static func resolveOriginCode(
        at index: Int,
        source: ColumnarSource,
        catalog: HolidayV2Catalog
    ) -> String? {
        if let originIndices = source.or {
            return lookupCatalogOriginCode(originIdx: originIndices[index], origins: catalog.origins)
        }
        let code = source.origin.uppercased()
        return code.isEmpty ? nil : code
    }

    private static func lookupCatalogOriginCode(originIdx: Int, origins: [String]) -> String? {
        guard origins.indices.contains(originIdx) else { return nil }
        let code = origins[originIdx].uppercased()
        return code.isEmpty ? nil : code
    }

    private static func resolveBoard(index: Int) -> ResolvedBoard? {
        switch index {
        case 0:
            return ResolvedBoard(
                group: .allInclusive,
                description: HolidayBoardGroup.allInclusive.polishLabel,
                extraTagMask: 0
            )
        case 1:
            return ResolvedBoard(
                group: .hb,
                description: HolidayBoardGroup.hb.polishLabel,
                extraTagMask: 0
            )
        case 2:
            return ResolvedBoard(
                group: .bb,
                description: HolidayBoardGroup.bb.polishLabel,
                extraTagMask: 0
            )
        case 3:
            return ResolvedBoard(
                group: .fb,
                description: HolidayBoardGroup.fb.polishLabel,
                extraTagMask: 0
            )
        case 4:
            return ResolvedBoard(
                group: .ro,
                description: HolidayBoardGroup.ro.polishLabel,
                extraTagMask: 0
            )
        case 5:
            return ResolvedBoard(
                group: .allInclusive,
                description: "All Inclusive 24h",
                extraTagMask: HolidayOfferTag.ultraOr24hAllInclusive.rawValue
            )
        case 6:
            return ResolvedBoard(
                group: .prog,
                description: HolidayBoardGroup.prog.polishLabel,
                extraTagMask: 0
            )
        default:
            return nil
        }
    }

    private static let signalCityBreakMask = 1 << 8
    private static let signalRoundTripMask = 1 << 9

    private static func resolveTagFlags(
        hotelTagsMask: Int,
        boardExtraTagMask: Int,
        signalFlagsRaw: Int
    ) -> Int {
        let firstMinuteTag = HolidaySignalFlags(rawValue: signalFlagsRaw).contains(.firstMinute)
            ? HolidayOfferTag.firstMinute.rawValue
            : 0
        let cityBreakTag = (signalFlagsRaw & signalCityBreakMask) != 0
            ? HolidayOfferTag.cityBreak.rawValue
            : 0
        let roundTripTag = (signalFlagsRaw & signalRoundTripMask) != 0
            ? HolidayOfferTag.roundTrip.rawValue
            : 0
        return hotelTagsMask | boardExtraTagMask | firstMinuteTag | cityBreakTag | roundTripTag
    }

    private static func resolveOperatorCount(_ rawCount: Int) -> Int? {
        rawCount >= 2 ? rawCount : nil
    }

    private static func resolveDepartureDate(
        offset: Int,
        baseEpochDays: Int,
        cache: inout [Int: String]
    ) -> String {
        if let existing = cache[offset] {
            return existing
        }
        let formatted = HolidayISODate.fromDaysSinceEpoch(baseEpochDays + offset).isoString
        cache[offset] = formatted
        return formatted
    }

    private static func resolveDiscount(
        price: Int,
        referencePrice: Int,
        signalFlagsRaw: Int
    ) -> ResolvedDiscount {
        guard referencePrice > price, price > 0 else {
            return ResolvedDiscount(percent: nil, referencePrice: nil, source: nil)
        }
        let percent = Int(((Double(referencePrice - price) / Double(referencePrice)) * 100.0).rounded())
        let flags = HolidaySignalFlags(rawValue: signalFlagsRaw)
        return ResolvedDiscount(
            percent: percent,
            referencePrice: referencePrice,
            source: resolveDiscountSource(flags: flags)
        )
    }

    private static func resolveMaxOperatorPrice(
        price: Int,
        rawMaxOperatorPrice: Int?,
        operatorCount: Int?
    ) -> Int? {
        guard let operatorCount,
              operatorCount >= 2,
              let rawMaxOperatorPrice,
              rawMaxOperatorPrice > price
        else {
            return nil
        }
        return rawMaxOperatorPrice
    }

    private static func resolveDiscountSource(flags: HolidaySignalFlags) -> String? {
        if flags.contains(.histDrop) { return "hist" }
        if flags.contains(.opPromo) { return "op" }
        return nil
    }

    private static func resolveScore(
        rawScore: Double?,
        usesUnitScale: Bool,
        stars: Int,
        rating: Double?,
        reviewsCount: Int?,
        hasDiscount: Bool
    ) -> Double {
        if let rawScore, rawScore.isFinite {
            return normalizeScore(rawScore, usesUnitScale: usesUnitScale)
        }
        let bayesian = HolidayScoring.bayesianRating(rating: rating, reviewsCount: reviewsCount) ?? 3.5
        let discountBonus = hasDiscount ? 10.0 : 0.0
        return bayesian * 15.0 + Double(max(0, stars)) * 3.0 + discountBonus
    }

    private static func normalizeScore(_ rawScore: Double, usesUnitScale: Bool) -> Double {
        if usesUnitScale {
            return min(100.0, max(0.0, rawScore))
        }
        return min(1000.0, max(0.0, rawScore)) / 10.0
    }

    private static func resolveBrowseCapabilities(
        at index: Int,
        source: ColumnarSource,
        boardIndex: Int,
        nights: Int,
        signalFlagsRaw: Int,
        hasVerifiedDiscount: Bool
    ) -> HolidayBrowseCapabilities? {
        guard source.isBrowse else { return nil }
        let termCount = max(1, source.tc?[index] ?? 1)
        let boardMask = source.bm?[index] ?? (1 << boardIndex)
        let flagsMask = sanitizedBrowseFlagsMask(
            rawFlagsMask: source.fm?[index] ?? signalFlagsRaw,
            rowSignalFlags: signalFlagsRaw,
            hasVerifiedDiscount: hasVerifiedDiscount
        )
        let nightsMask = source.nm?[index] ?? HolidayNightsBucket.bitMask(forNights: nights)
        let hasLastMinute30d = (source.lm?[index] ?? 0) != 0
        return HolidayBrowseCapabilities(
            termCount: termCount,
            boardMask: boardMask,
            flagsMask: flagsMask,
            nightsMask: nightsMask,
            hasLastMinute30d: hasLastMinute30d
        )
    }

    private static func sanitizedBrowseFlagsMask(
        rawFlagsMask: Int,
        rowSignalFlags: Int,
        hasVerifiedDiscount: Bool
    ) -> Int {
        let dealBits = HolidaySignalFlags.opPromo.rawValue | HolidaySignalFlags.histDrop.rawValue
        let extraDealBits = (rawFlagsMask & ~rowSignalFlags) & dealBits
        let verifiedDealBits = hasVerifiedDiscount ? (rowSignalFlags & dealBits) : 0
        return (rawFlagsMask & ~dealBits) | extraDealBits | verifiedDealBits
    }

    private static func makeOfferID(
        prefix: String,
        hotelId: String,
        originCode: String,
        departureDate: String,
        nights: Int,
        boardIndex: Int,
        operatorIndex: Int,
        pricePLN: Int
    ) -> String {
        "\(prefix):\(hotelId):\(originCode):\(departureDate):\(nights):\(boardIndex):\(operatorIndex):\(pricePLN)"
    }

    private static func disambiguateOfferID(
        _ baseID: String,
        seenCounts: inout [String: Int]
    ) -> String {
        let nextCount = (seenCounts[baseID] ?? 0) + 1
        seenCounts[baseID] = nextCount
        guard nextCount > 1 else { return baseID }
        return "\(baseID)#\(nextCount)"
    }
}
