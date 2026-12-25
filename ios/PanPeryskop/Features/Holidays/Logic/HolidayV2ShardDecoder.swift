import Foundation

struct HolidayV2CalendarMetrics: Equatable, Sendable {
    let dayCounts: [String: Int]
    let dayMinPrices: [String: Int]
    let dayMinAiPrices: [String: Int]

    init(
        dayCounts: [String: Int],
        dayMinPrices: [String: Int],
        dayMinAiPrices: [String: Int] = [:]
    ) {
        self.dayCounts = dayCounts
        self.dayMinPrices = dayMinPrices
        self.dayMinAiPrices = dayMinAiPrices
    }

    var isEmpty: Bool {
        dayCounts.isEmpty && dayMinPrices.isEmpty && dayMinAiPrices.isEmpty
    }
}

struct HolidayV2DecodeFilter: Equatable, Sendable {
    let dateWindow: HolidayDateWindow?
    let matchReturnDate: Bool
    let allowedOrigins: Set<String>?
    let allowedHotelIndices: Set<Int>?
    let maxRows: Int?

    static let none = HolidayV2DecodeFilter(
        dateWindow: nil,
        matchReturnDate: true,
        allowedOrigins: nil,
        allowedHotelIndices: nil,
        maxRows: nil
    )

    var isUnrestricted: Bool {
        dateWindow == nil
            && allowedOrigins == nil
            && allowedHotelIndices == nil
            && maxRows == nil
    }
}

enum HolidayV2ShardDecoder: Sendable {
    static let validDayOffsetRange = -30...450
    static let validNightsRange = 1...60

    struct ColumnarSource {
        let origin: String
        let baseDay: String
        let count: Int
        let isBrowse: Bool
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
        let mp: [Int]?
        let tc: [Int]?
        let bm: [Int]?
        let fm: [Int]?
        let nm: [Int]?
        let lm: [Int]?
    }

    struct PreparedColumnarFilter {
        let fromEpoch: Int?
        let toEpoch: Int?
        let matchReturnDate: Bool
        let allowedOriginIndices: Set<Int>?
        let allowedHotelIndices: Set<Int>?
        let maxRows: Int?
    }

    static func decode(
        browseShard: HolidayV2BrowseShard,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter = .none
    ) -> [HolidayOffer] {
        let source = ColumnarSource(
            origin: browseShard.origin,
            baseDay: browseShard.baseDay,
            count: browseShard.count,
            isBrowse: true,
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
            sc: browseShard.sc,
            mp: browseShard.mp,
            tc: browseShard.tc,
            bm: browseShard.bm,
            fm: browseShard.fm,
            nm: browseShard.nm,
            lm: browseShard.lm
        )
        return decode(source: source, catalog: catalog, filter: filter)
    }

    static func decode(
        termsShard: HolidayV2TermsShard,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter = .none
    ) -> [HolidayOffer] {
        let source = ColumnarSource(
            origin: termsShard.origin,
            baseDay: termsShard.baseDay,
            count: termsShard.count,
            isBrowse: false,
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
            sc: termsShard.sc,
            mp: termsShard.mp,
            tc: nil,
            bm: nil,
            fm: nil,
            nm: nil,
            lm: nil
        )
        return decode(source: source, catalog: catalog, filter: filter)
    }

    static func reconstructOfferURL(
        sourceIndex: Int,
        hotelSlug: String,
        token: String
    ) -> URL? {
        guard let provider = HolidayProviderRegistry.provider(at: sourceIndex) else { return nil }
        let trimmedToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedToken.isEmpty,
              !trimmedToken.contains(where: \.isWhitespace),
              !trimmedToken.contains("#"),
              let rawURL = buildRawOfferURL(provider: provider, hotelSlug: hotelSlug, token: trimmedToken)
        else {
            return nil
        }
        return HolidayURLValidator.validatedOfferURL(rawURL)
    }

    static func calendarMetrics(from shard: HolidayV2CalendarShard) -> HolidayV2CalendarMetrics {
        mergeCalendarMetrics([shard])
    }

    static func mergeCalendarMetrics(_ shards: [HolidayV2CalendarShard]) -> HolidayV2CalendarMetrics {
        var counts: [String: Int] = [:]
        var minPrices: [String: Int] = [:]
        var minAiPrices: [String: Int] = [:]
        for shard in shards {
            accumulateCalendar(
                shard,
                counts: &counts,
                minPrices: &minPrices,
                minAiPrices: &minAiPrices
            )
        }
        return HolidayV2CalendarMetrics(
            dayCounts: counts,
            dayMinPrices: minPrices,
            dayMinAiPrices: minAiPrices
        )
    }

    private static func accumulateCalendar(
        _ shard: HolidayV2CalendarShard,
        counts: inout [String: Int],
        minPrices: inout [String: Int],
        minAiPrices: inout [String: Int]
    ) {
        for (day, entry) in shard.days {
            accumulateCalendarEntry(
                day: day,
                entry: entry,
                counts: &counts,
                minPrices: &minPrices,
                minAiPrices: &minAiPrices
            )
        }
    }

    private static func accumulateCalendarEntry(
        day: String,
        entry: HolidayV2CalendarDayEntry,
        counts: inout [String: Int],
        minPrices: inout [String: Int],
        minAiPrices: inout [String: Int]
    ) {
        guard entry.count > 0 else { return }
        counts[day, default: 0] += entry.count
        recordMinimumPrice(entry.minPrice, forDay: day, into: &minPrices)
        if let minAiPrice = entry.minAiPrice {
            recordMinimumPrice(minAiPrice, forDay: day, into: &minAiPrices)
        }
    }

    private static func recordMinimumPrice(
        _ price: Int,
        forDay day: String,
        into table: inout [String: Int]
    ) {
        guard price > 0 else { return }
        table[day] = min(table[day] ?? price, price)
    }

    private static func decode(
        source: ColumnarSource,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter
    ) -> [HolidayOffer] {
        guard let baseDate = HolidayISODate.parse(source.baseDay) else { return [] }
        let rowCount = resolvedRowCount(for: source)
        guard rowCount > 0, !isOriginRejectedUpFront(source: source, filter: filter) else { return [] }
        guard let preparedFilter = prepareFilter(filter, catalog: catalog) else { return [] }
        let baseEpochDays = baseDate.daysSinceEpoch
        let usesUnitScoreScale = detectUnitScoreScale(for: source)
        let validatedImages = buildValidatedImageTable(for: catalog.hotels)
        var dayCache: [Int: String] = [:]
        var seenOfferIDCounts: [String: Int] = [:]
        var offers: [HolidayOffer] = []
        let rowCap = preparedFilter.maxRows ?? Int.max
        let expectedCapacity = min(rowCount, rowCap)
        offers.reserveCapacity(expectedCapacity)
        seenOfferIDCounts.reserveCapacity(expectedCapacity)
        var index = 0
        while index < rowCount && offers.count < rowCap {
            appendDecodedRow(
                at: index,
                source: source,
                catalog: catalog,
                validatedImages: validatedImages,
                baseEpochDays: baseEpochDays,
                usesUnitScoreScale: usesUnitScoreScale,
                filter: preparedFilter,
                dayCache: &dayCache,
                seenOfferIDCounts: &seenOfferIDCounts,
                into: &offers
            )
            index += 1
        }
        return offers
    }

    static func detectUnitScoreScale(for source: ColumnarSource) -> Bool {
        guard let scores = source.sc, !scores.isEmpty else { return false }
        if scores.contains(where: { $0.isFinite && $0 > 100.0 }) {
            return false
        }
        if scores.contains(where: { $0.isFinite && $0.rounded() != $0 }) {
            return true
        }
        guard source.bm == nil, source.mp == nil else { return false }
        return scores.contains(where: { $0.isFinite && $0 > 0.0 })
    }

    private static func isOriginRejectedUpFront(
        source: ColumnarSource,
        filter: HolidayV2DecodeFilter
    ) -> Bool {
        guard source.or == nil,
              let allowed = filter.allowedOrigins,
              !allowed.isEmpty
        else {
            return false
        }
        return !allowed.contains(source.origin.uppercased())
    }

    private static func prepareFilter(
        _ filter: HolidayV2DecodeFilter,
        catalog: HolidayV2Catalog
    ) -> PreparedColumnarFilter? {
        let fromEpoch = filter.dateWindow.flatMap { HolidayISODate.parse($0.fromIso)?.daysSinceEpoch }
        let toEpoch = filter.dateWindow?.toIso.flatMap { HolidayISODate.parse($0)?.daysSinceEpoch }
        if filter.dateWindow != nil && fromEpoch == nil { return nil }
        if filter.dateWindow?.toIso != nil && toEpoch == nil { return nil }
        let originIndices = resolveAllowedOriginIndices(filter.allowedOrigins, catalogOrigins: catalog.origins)
        return PreparedColumnarFilter(
            fromEpoch: fromEpoch,
            toEpoch: toEpoch,
            matchReturnDate: filter.matchReturnDate,
            allowedOriginIndices: originIndices,
            allowedHotelIndices: filter.allowedHotelIndices,
            maxRows: filter.maxRows
        )
    }

    private static func resolveAllowedOriginIndices(
        _ allowedOrigins: Set<String>?,
        catalogOrigins: [String]
    ) -> Set<Int>? {
        guard let allowedOrigins, !allowedOrigins.isEmpty else { return nil }
        let normalized = Set(allowedOrigins.map { $0.uppercased() })
        return Set(
            catalogOrigins.enumerated().compactMap { index, code in
                normalized.contains(code.uppercased()) ? index : nil
            }
        )
    }

    private static func appendDecodedRow(
        at index: Int,
        source: ColumnarSource,
        catalog: HolidayV2Catalog,
        validatedImages: [URL?],
        baseEpochDays: Int,
        usesUnitScoreScale: Bool,
        filter: PreparedColumnarFilter,
        dayCache: inout [Int: String],
        seenOfferIDCounts: inout [String: Int],
        into offers: inout [HolidayOffer]
    ) {
        guard passesColumnarPreFilter(
            at: index,
            source: source,
            baseEpochDays: baseEpochDays,
            filter: filter
        ) else {
            return
        }
        guard let offer = decodeRow(
            at: index,
            source: source,
            catalog: catalog,
            validatedImages: validatedImages,
            baseEpochDays: baseEpochDays,
            usesUnitScoreScale: usesUnitScoreScale,
            dayCache: &dayCache,
            seenOfferIDCounts: &seenOfferIDCounts
        ) else {
            return
        }
        offers.append(offer)
    }

    private static func passesColumnarPreFilter(
        at index: Int,
        source: ColumnarSource,
        baseEpochDays: Int,
        filter: PreparedColumnarFilter
    ) -> Bool {
        if let allowedHotels = filter.allowedHotelIndices, !allowedHotels.contains(source.h[index]) {
            return false
        }
        let dayOffset = source.d[index]
        let nights = source.ni[index]
        guard validDayOffsetRange.contains(dayOffset),
              validNightsRange.contains(nights),
              source.z[index] > 0
        else {
            return false
        }
        guard matchesOriginIndex(at: index, source: source, filter: filter) else {
            return false
        }
        return matchesEpochWindow(depEpoch: baseEpochDays + dayOffset, nights: nights, filter: filter)
    }

    private static func matchesOriginIndex(
        at index: Int,
        source: ColumnarSource,
        filter: PreparedColumnarFilter
    ) -> Bool {
        guard let allowedOriginIndices = filter.allowedOriginIndices,
              let origins = source.or
        else {
            return true
        }
        return allowedOriginIndices.contains(origins[index])
    }

    private static func matchesEpochWindow(
        depEpoch: Int,
        nights: Int,
        filter: PreparedColumnarFilter
    ) -> Bool {
        if let fromEpoch = filter.fromEpoch, depEpoch < fromEpoch {
            return false
        }
        guard let toEpoch = filter.toEpoch else { return true }
        guard filter.matchReturnDate else { return depEpoch <= toEpoch }
        if let fromEpoch = filter.fromEpoch, toEpoch <= fromEpoch {
            return depEpoch == fromEpoch
        }
        return depEpoch + nights <= toEpoch
    }

    private static func buildValidatedImageTable(
        for hotels: [HolidayV2CatalogHotelTuple]
    ) -> [URL?] {
        hotels.map { HolidayURLValidator.validatedImageURL($0.imgPath) }
    }

    private static func resolvedRowCount(for source: ColumnarSource) -> Int {
        let baseLimit = min(
            source.count,
            source.h.count,
            source.src.count,
            source.d.count,
            source.ni.count,
            source.b.count
        )
        let requiredLimit = min(
            baseLimit,
            source.op.count,
            source.z.count,
            source.r.count,
            source.u.count,
            source.fl.count,
            source.oc.count
        )
        let optionalCounts = [
            source.or?.count,
            source.sc?.count,
            source.mp?.count,
            source.tc?.count,
            source.bm?.count,
            source.fm?.count,
            source.nm?.count,
            source.lm?.count,
        ].compactMap { $0 }
        let resolved = optionalCounts.reduce(requiredLimit, min)
        return max(0, resolved)
    }
}
