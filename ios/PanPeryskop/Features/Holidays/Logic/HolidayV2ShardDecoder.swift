import Foundation

struct HolidayV2CalendarMetrics: Equatable, Sendable {
    let dayCounts: [String: Int]
    let dayMinPrices: [String: Int]

    var isEmpty: Bool {
        dayCounts.isEmpty && dayMinPrices.isEmpty
    }
}

enum HolidayV2ShardDecoder: Sendable {
    private struct ProviderSpec: Sendable {
        let host: String
        let canonicalOrigin: String
        let idPrefix: String
    }

    private struct ResolvedBoard: Sendable {
        let group: HolidayBoardGroup
        let description: String
        let extraTagMask: Int
    }

    private struct ResolvedDiscount: Sendable {
        let percent: Int?
        let referencePrice: Int?
        let source: String?
        let maxOperatorPrice: Int?
    }

    private struct ColumnarSource {
        let origin: String
        let baseDay: String
        let count: Int
        let h: [Int]
        let or: [Int]?
        let src: [Int]
        let d: [Int]
        let ni: [Int]
        let b: [Int]
        let op: [Int]
        let z: [Int]
        let r: [Int]
        let u: [String]
        let fl: [Int]
        let oc: [Int]
        let sc: [Double]?
    }

    private static let flySourceIndex = 0

    private static let providers: [ProviderSpec] = [
        ProviderSpec(host: "fly.pl", canonicalOrigin: "https://fly.pl", idPrefix: "fly"),
        ProviderSpec(host: "dreamtours.pl", canonicalOrigin: "https://dreamtours.pl", idPrefix: "dt"),
        ProviderSpec(host: "r.pl", canonicalOrigin: "https://r.pl", idPrefix: "rpl"),
        ProviderSpec(host: "wakacje.pl", canonicalOrigin: "https://www.wakacje.pl", idPrefix: "wk"),
        ProviderSpec(host: "urlop.pl", canonicalOrigin: "https://www.urlop.pl", idPrefix: "urlop"),
        ProviderSpec(host: "tui.pl", canonicalOrigin: "https://www.tui.pl", idPrefix: "tui"),
    ]

    static func decode(
        browseShard: HolidayV2BrowseShard,
        catalog: HolidayV2Catalog
    ) -> [HolidayOffer] {
        let source = ColumnarSource(
            origin: browseShard.origin,
            baseDay: browseShard.baseDay,
            count: browseShard.count,
            h: browseShard.h,
            or: browseShard.or,
            src: browseShard.src,
            d: browseShard.d,
            ni: browseShard.ni,
            b: browseShard.b,
            op: browseShard.op,
            z: browseShard.z,
            r: browseShard.r,
            u: browseShard.u,
            fl: browseShard.fl,
            oc: browseShard.oc,
            sc: browseShard.sc
        )
        return decode(source: source, catalog: catalog)
    }

    static func decode(
        termsShard: HolidayV2TermsShard,
        catalog: HolidayV2Catalog
    ) -> [HolidayOffer] {
        let source = ColumnarSource(
            origin: termsShard.origin,
            baseDay: termsShard.baseDay,
            count: termsShard.count,
            h: termsShard.h,
            or: termsShard.or,
            src: termsShard.src,
            d: termsShard.d,
            ni: termsShard.ni,
            b: termsShard.b,
            op: termsShard.op,
            z: termsShard.z,
            r: termsShard.r,
            u: termsShard.u,
            fl: termsShard.fl,
            oc: termsShard.oc,
            sc: nil
        )
        return decode(source: source, catalog: catalog)
    }

    static func reconstructOfferURL(
        sourceIndex: Int,
        hotelSlug: String,
        token: String
    ) -> URL? {
        guard providers.indices.contains(sourceIndex) else { return nil }
        let provider = providers[sourceIndex]
        let trimmedToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedToken.isEmpty else { return nil }
        guard let rawURL = buildRawOfferURL(
            provider: provider,
            sourceIndex: sourceIndex,
            hotelSlug: hotelSlug,
            token: trimmedToken
        ) else {
            return nil
        }
        return HolidayURLValidator.validatedOfferURL(rawURL)
    }

    static func isAggregateOrigin(_ origin: String) -> Bool {
        let upper = origin.uppercased()
        return upper == HolidayCatalog.allOriginCode || upper == HolidayCatalog.polandOriginCode
    }

    static func termShardKeys(
        forOrigin origin: String,
        dateWindow: HolidayDateWindow,
        availableKeys: [String]? = nil
    ) -> [String] {
        guard let fromDate = HolidayISODate.parse(dateWindow.fromIso) else { return [] }
        let aggregate = isAggregateOrigin(origin)
        guard let toIso = dateWindow.toIso else {
            return openEndedShardKeys(
                fromDate: fromDate,
                fromIso: dateWindow.fromIso,
                aggregate: aggregate,
                availableKeys: availableKeys
            )
        }
        guard let toDate = HolidayISODate.parse(toIso) else { return [] }
        let lastDeparture = resolvedLastDeparture(fromDate: fromDate, toDate: toDate)
        let generated = aggregate
            ? generateAggregateShardKeys(from: fromDate, through: lastDeparture)
            : generateMonthlyShardKeys(from: fromDate, through: lastDeparture)
        return filterAvailableKeys(generated, availableKeys: availableKeys)
    }

    static func calendarMetrics(from shard: HolidayV2CalendarShard) -> HolidayV2CalendarMetrics {
        mergeCalendarMetrics([shard])
    }

    static func mergeCalendarMetrics(_ shards: [HolidayV2CalendarShard]) -> HolidayV2CalendarMetrics {
        var counts: [String: Int] = [:]
        var minPrices: [String: Int] = [:]
        for shard in shards {
            accumulateCalendar(shard, counts: &counts, minPrices: &minPrices)
        }
        return HolidayV2CalendarMetrics(dayCounts: counts, dayMinPrices: minPrices)
    }

    private static func accumulateCalendar(
        _ shard: HolidayV2CalendarShard,
        counts: inout [String: Int],
        minPrices: inout [String: Int]
    ) {
        for (day, entry) in shard.days {
            accumulateCalendarEntry(day: day, entry: entry, counts: &counts, minPrices: &minPrices)
        }
    }

    private static func accumulateCalendarEntry(
        day: String,
        entry: HolidayV2CalendarDayEntry,
        counts: inout [String: Int],
        minPrices: inout [String: Int]
    ) {
        guard entry.count > 0 else { return }
        counts[day, default: 0] += entry.count
        guard entry.minPrice > 0 else { return }
        minPrices[day] = min(minPrices[day] ?? entry.minPrice, entry.minPrice)
    }

    private static func decode(
        source: ColumnarSource,
        catalog: HolidayV2Catalog
    ) -> [HolidayOffer] {
        guard let baseDate = HolidayISODate.parse(source.baseDay) else { return [] }
        let rowCount = resolvedRowCount(for: source)
        guard rowCount > 0 else { return [] }
        let baseEpochDays = baseDate.daysSinceEpoch
        let validatedImages = buildValidatedImageTable(for: catalog.hotels)
        var dayCache: [Int: String] = [:]
        var offers: [HolidayOffer] = []
        offers.reserveCapacity(rowCount)
        for index in 0..<rowCount {
            appendDecodedRow(
                at: index,
                source: source,
                catalog: catalog,
                validatedImages: validatedImages,
                baseEpochDays: baseEpochDays,
                dayCache: &dayCache,
                into: &offers
            )
        }
        return offers
    }

    private static func appendDecodedRow(
        at index: Int,
        source: ColumnarSource,
        catalog: HolidayV2Catalog,
        validatedImages: [URL?],
        baseEpochDays: Int,
        dayCache: inout [Int: String],
        into offers: inout [HolidayOffer]
    ) {
        guard let offer = decodeRow(
            at: index,
            source: source,
            catalog: catalog,
            validatedImages: validatedImages,
            baseEpochDays: baseEpochDays,
            dayCache: &dayCache
        ) else {
            return
        }
        offers.append(offer)
    }

    private static func buildValidatedImageTable(
        for hotels: [HolidayV2CatalogHotelTuple]
    ) -> [URL?] {
        hotels.map { HolidayURLValidator.validatedImageURL($0.imgPath) }
    }

    private static func resolvedRowCount(for source: ColumnarSource) -> Int {
        var limit = min(
            source.count,
            source.h.count,
            source.src.count,
            source.d.count,
            source.ni.count,
            source.b.count
        )
        limit = min(
            limit,
            source.op.count,
            source.z.count,
            source.r.count,
            source.u.count,
            source.fl.count,
            source.oc.count
        )
        if let origins = source.or {
            limit = min(limit, origins.count)
        }
        if let scores = source.sc {
            limit = min(limit, scores.count)
        }
        return max(0, limit)
    }

    private static func decodeRow(
        at index: Int,
        source: ColumnarSource,
        catalog: HolidayV2Catalog,
        validatedImages: [URL?],
        baseEpochDays: Int,
        dayCache: inout [Int: String]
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
              providers.indices.contains(source.src[index])
        else {
            return nil
        }
        let dayOffset = source.d[index]
        let nights = source.ni[index]
        let price = source.z[index]
        guard dayOffset >= 0, nights > 0, price > 0 else { return nil }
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

        let provider = providers[source.src[index]]
        let departureDate = resolveDepartureDate(
            offset: dayOffset,
            baseEpochDays: baseEpochDays,
            cache: &dayCache
        )
        let signalFlagsRaw = source.fl[index]
        let tagFlagsRaw = hotel.hotelTagsMask | board.extraTagMask
        let rating = hotel.ratingX100 > 0 ? Double(hotel.ratingX100) / 100.0 : nil
        let reviewsCount = hotel.reviewsCount > 0 ? hotel.reviewsCount : nil
        let operatorCount = source.oc[index] > 0 ? source.oc[index] : nil
        let discount = resolveDiscount(
            price: price,
            referencePrice: source.r[index],
            signalFlagsRaw: signalFlagsRaw,
            operatorCount: operatorCount
        )
        let score = resolveScore(
            explicitScore: source.sc?[index],
            stars: hotel.stars,
            rating: rating,
            reviewsCount: reviewsCount,
            hasDiscount: discount.source != nil && (discount.percent ?? 0) >= 10
        )
        let offerID = makeOfferID(
            prefix: provider.idPrefix,
            hotelId: hotel.hotelId,
            originCode: originCode,
            departureDate: departureDate,
            nights: nights,
            boardIndex: source.b[index],
            operatorIndex: source.op[index]
        )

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
            maxOperatorPricePLN: discount.maxOperatorPrice
        )
    }

    private static func buildRawOfferURL(
        provider: ProviderSpec,
        sourceIndex: Int,
        hotelSlug: String,
        token: String
    ) -> String? {
        guard !token.hasPrefix("//") else { return nil }
        if token.hasPrefix("/") {
            return provider.canonicalOrigin + token
        }
        guard sourceIndex == flySourceIndex else { return nil }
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
            let originIdx = originIndices[index]
            guard catalog.origins.indices.contains(originIdx) else { return nil }
            let code = catalog.origins[originIdx].uppercased()
            return code.isEmpty ? nil : code
        }
        let code = source.origin.uppercased()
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
        default:
            return nil
        }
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
        signalFlagsRaw: Int,
        operatorCount: Int?
    ) -> ResolvedDiscount {
        guard referencePrice > price, price > 0 else {
            return ResolvedDiscount(percent: nil, referencePrice: nil, source: nil, maxOperatorPrice: nil)
        }
        let percent = Int(((Double(referencePrice - price) / Double(referencePrice)) * 100.0).rounded())
        let flags = HolidaySignalFlags(rawValue: signalFlagsRaw)
        let source = resolveDiscountSource(flags: flags)
        let maxOperatorPrice = (source == "op" && (operatorCount ?? 0) >= 2) ? referencePrice : nil
        return ResolvedDiscount(
            percent: percent,
            referencePrice: referencePrice,
            source: source,
            maxOperatorPrice: maxOperatorPrice
        )
    }

    private static func resolveDiscountSource(flags: HolidaySignalFlags) -> String? {
        if flags.contains(.histDrop) { return "hist" }
        if flags.contains(.opPromo) { return "op" }
        return nil
    }

    private static func resolveScore(
        explicitScore: Double?,
        stars: Int,
        rating: Double?,
        reviewsCount: Int?,
        hasDiscount: Bool
    ) -> Double {
        if let explicitScore, explicitScore.isFinite {
            return explicitScore
        }
        let bayesian = HolidayScoring.bayesianRating(rating: rating, reviewsCount: reviewsCount) ?? 3.5
        let discountBonus = hasDiscount ? 10.0 : 0.0
        return bayesian * 15.0 + Double(max(0, stars)) * 3.0 + discountBonus
    }

    private static func makeOfferID(
        prefix: String,
        hotelId: String,
        originCode: String,
        departureDate: String,
        nights: Int,
        boardIndex: Int,
        operatorIndex: Int
    ) -> String {
        "\(prefix):\(hotelId):\(originCode):\(departureDate):\(nights):\(boardIndex):\(operatorIndex)"
    }

    private static func resolvedLastDeparture(
        fromDate: HolidayISODate,
        toDate: HolidayISODate
    ) -> HolidayISODate {
        guard toDate > fromDate else { return fromDate }
        return HolidayISODate.fromDaysSinceEpoch(toDate.daysSinceEpoch - 1)
    }

    private static func openEndedShardKeys(
        fromDate: HolidayISODate,
        fromIso: String,
        aggregate: Bool,
        availableKeys: [String]?
    ) -> [String] {
        if let availableKeys {
            let matching = availableKeys.filter { key in
                guard let endIso = bucketEndIso(forShardKey: key) else { return false }
                return endIso >= fromIso
            }
            return Array(Set(matching)).sorted()
        }
        if aggregate {
            return [formatAggregateKey(year: fromDate.year, month: fromDate.month, decade: decadeBucket(forDay: fromDate.day))]
        }
        return [formatMonthlyKey(year: fromDate.year, month: fromDate.month)]
    }

    private static func generateAggregateShardKeys(
        from start: HolidayISODate,
        through end: HolidayISODate
    ) -> [String] {
        var year = start.year
        var month = start.month
        var decade = decadeBucket(forDay: start.day)
        let endYear = end.year
        let endMonth = end.month
        let endDecade = decadeBucket(forDay: end.day)
        var keys: [String] = []
        while compareDecadeCursor(year, month, decade, to: endYear, endMonth, endDecade) <= 0 {
            keys.append(formatAggregateKey(year: year, month: month, decade: decade))
            advanceDecadeCursor(year: &year, month: &month, decade: &decade)
        }
        return keys
    }

    private static func generateMonthlyShardKeys(
        from start: HolidayISODate,
        through end: HolidayISODate
    ) -> [String] {
        var year = start.year
        var month = start.month
        var keys: [String] = []
        while compareMonthCursor(year, month, to: end.year, end.month) <= 0 {
            keys.append(formatMonthlyKey(year: year, month: month))
            advanceMonthCursor(year: &year, month: &month)
        }
        return keys
    }

    private static func filterAvailableKeys(
        _ generated: [String],
        availableKeys: [String]?
    ) -> [String] {
        guard let availableKeys else { return generated }
        let availableSet = Set(availableKeys)
        return generated.filter { availableSet.contains($0) }
    }

    private static func decadeBucket(forDay day: Int) -> Int {
        if day <= 10 { return 1 }
        if day <= 20 { return 2 }
        return 3
    }

    private static func formatMonthlyKey(year: Int, month: Int) -> String {
        String(format: "%04d-%02d", year, month)
    }

    private static func formatAggregateKey(year: Int, month: Int, decade: Int) -> String {
        String(format: "%04d-%02d-d%d", year, month, decade)
    }

    private static func compareMonthCursor(
        _ year: Int,
        _ month: Int,
        to endYear: Int,
        _ endMonth: Int
    ) -> Int {
        if year != endYear { return year < endYear ? -1 : 1 }
        if month != endMonth { return month < endMonth ? -1 : 1 }
        return 0
    }

    private static func compareDecadeCursor(
        _ year: Int,
        _ month: Int,
        _ decade: Int,
        to endYear: Int,
        _ endMonth: Int,
        _ endDecade: Int
    ) -> Int {
        let monthCmp = compareMonthCursor(year, month, to: endYear, endMonth)
        if monthCmp != 0 { return monthCmp }
        if decade != endDecade { return decade < endDecade ? -1 : 1 }
        return 0
    }

    private static func advanceMonthCursor(year: inout Int, month: inout Int) {
        if month < 12 {
            month += 1
            return
        }
        month = 1
        year += 1
    }

    private static func advanceDecadeCursor(year: inout Int, month: inout Int, decade: inout Int) {
        if decade < 3 {
            decade += 1
            return
        }
        decade = 1
        advanceMonthCursor(year: &year, month: &month)
    }

    private static func bucketEndIso(forShardKey key: String) -> String? {
        if key.count == 7 {
            return "\(key)-31"
        }
        guard key.count == 10 else { return nil }
        let monthPrefix = String(key.prefix(7))
        let suffix = String(key.suffix(3))
        switch suffix {
        case "-d1": return "\(monthPrefix)-10"
        case "-d2": return "\(monthPrefix)-20"
        case "-d3": return "\(monthPrefix)-31"
        default: return nil
        }
    }
}
