import Foundation

enum HolidayLoadFailureKind: Equatable, Sendable {
    case offline
    case timeout
    case server
    case generic

    var polishMessage: String {
        switch self {
        case .offline:
            return "Brak połączenia z internetem. Sprawdź sieć i spróbuj ponownie."
        case .timeout:
            return "Przekroczono czas połączenia. Spróbuj ponownie za chwilę."
        case .server:
            return "Serwer ofert chwilowo nie odpowiada. Spróbuj ponownie za chwilę."
        case .generic:
            return "Nie udało się pobrać ofert wycieczek."
        }
    }

    static func classify(_ error: Error) -> HolidayLoadFailureKind {
        if let apiError = error as? APIError {
            return classifyAPIError(apiError)
        }
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain {
            return classifyURLErrorCode(nsError.code)
        }
        return .generic
    }

    static func dominantFailure(in kinds: [HolidayLoadFailureKind]) -> HolidayLoadFailureKind? {
        if kinds.contains(.offline) { return .offline }
        if kinds.contains(.timeout) { return .timeout }
        if kinds.contains(.server) { return .server }
        return kinds.first
    }

    private static func classifyAPIError(_ error: APIError) -> HolidayLoadFailureKind {
        switch error {
        case .server(let statusCode, _):
            return statusCode == 408 ? .timeout : .server
        case .cooldown, .invalidResponse:
            return .server
        }
    }

    private static func classifyURLErrorCode(_ code: Int) -> HolidayLoadFailureKind {
        switch code {
        case NSURLErrorNotConnectedToInternet,
             NSURLErrorNetworkConnectionLost,
             NSURLErrorDataNotAllowed,
             NSURLErrorInternationalRoamingOff:
            return .offline
        case NSURLErrorTimedOut:
            return .timeout
        default:
            return .generic
        }
    }
}

struct HolidayV2LoadOutcome: Sendable {
    let offers: [HolidayOffer]
    let succeeded: Bool
    let isPartialFailure: Bool
    let isCancelled: Bool
    let isTruncated: Bool
    let failureKind: HolidayLoadFailureKind?

    init(
        offers: [HolidayOffer],
        succeeded: Bool,
        isPartialFailure: Bool = false,
        isCancelled: Bool = false,
        isTruncated: Bool = false,
        failureKind: HolidayLoadFailureKind? = nil
    ) {
        self.offers = offers
        self.succeeded = succeeded
        self.isPartialFailure = isPartialFailure
        self.isCancelled = isCancelled
        self.isTruncated = isTruncated
        self.failureKind = failureKind
    }

    static let cancelled = HolidayV2LoadOutcome(
        offers: [],
        succeeded: false,
        isPartialFailure: false,
        isCancelled: true,
        isTruncated: false,
        failureKind: nil
    )
}

enum HolidayV2Loader: Sendable {
    static let maxTermShardsPerLoad = 18
    static let maxDecodedOffersPerLoad = 25_000
    static let maxLazyHotelTermShards = 12

    private struct TermShardRequest: Sendable, Hashable {
        let origin: String
        let key: String
    }

    private struct SingleLoadResult: Sendable {
        let offers: [HolidayOffer]
        let succeeded: Bool
        let isCancelled: Bool
        let failureKind: HolidayLoadFailureKind?
    }

    private struct TermBatchContext: Sendable {
        let dateWindow: HolidayDateWindow?
        let matchReturnDate: Bool
        let allowedOrigins: Set<String>?
        let allowedHotelIndices: Set<Int>?
        let gen: String
        let catalog: HolidayV2Catalog
        let client: HTTPClient
        let cache: HolidayV2ShardCache
        let now: Date
    }

    static func loadCatalog(
        manifest: HolidayV2Manifest,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async throws -> HolidayV2Catalog {
        if let cached = await cache.loadCatalog(forGen: manifest.gen, now: now) {
            return cached
        }
        let response = try await APIClient.fetchHolidaysV2Catalog(
            path: manifest.catalogPath,
            using: client
        )
        guard let catalog = response.catalog else {
            throw APIError.invalidResponse
        }
        await cache.storeCatalog(catalog, rawData: response.rawData, now: now)
        return catalog
    }

    static func loadCalendarMetrics(
        origins: [String],
        manifest: HolidayV2Manifest,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2CalendarMetrics? {
        let shards = await withTaskGroup(of: HolidayV2CalendarShard?.self) { group in
            for origin in origins {
                let path = manifest.originEntry(for: origin)?.calendarPath
                group.addTask {
                    await fetchSingleCalendar(
                        origin: origin,
                        gen: manifest.gen,
                        path: path,
                        client: client,
                        cache: cache,
                        now: now
                    )
                }
            }
            var collected: [HolidayV2CalendarShard] = []
            for await shard in group {
                appendIfPresent(shard, into: &collected)
            }
            return collected
        }
        guard !shards.isEmpty else { return nil }
        let merged = HolidayV2ShardDecoder.mergeCalendarMetrics(shards)
        return merged.isEmpty ? nil : merged
    }

    static func loadOffers(
        origins: [String],
        dateWindow: HolidayDateWindow?,
        matchReturnDate: Bool = true,
        allowedOrigins: Set<String>? = nil,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2LoadOutcome {
        if let dateWindow {
            return await loadTermsOffers(
                origins: origins,
                dateWindow: dateWindow,
                matchReturnDate: matchReturnDate,
                allowedOrigins: allowedOrigins,
                manifest: manifest,
                catalog: catalog,
                client: client,
                cache: cache,
                now: now
            )
        }
        return await loadBrowseOffers(
            origins: origins,
            allowedOrigins: allowedOrigins,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
    }

    static func loadBrowseOffers(
        origins: [String],
        allowedOrigins: Set<String>? = nil,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2LoadOutcome {
        let filter = HolidayV2DecodeFilter(
            dateWindow: nil,
            matchReturnDate: true,
            allowedOrigins: allowedOrigins,
            allowedHotelIndices: nil,
            maxRows: nil
        )
        let results = await withTaskGroup(of: SingleLoadResult.self) { group in
            for origin in origins {
                let path = manifest.originEntry(for: origin)?.browsePath
                group.addTask {
                    await fetchSingleBrowse(
                        origin: origin,
                        gen: manifest.gen,
                        path: path,
                        catalog: catalog,
                        filter: filter,
                        client: client,
                        cache: cache,
                        now: now
                    )
                }
            }
            var collected: [SingleLoadResult] = []
            for await item in group {
                collected.append(item)
            }
            return collected
        }
        return combineLoadResults(
            results,
            deduplicateMultiOrigin: origins.count > 1,
            maxOffers: nil,
            isTruncated: false
        )
    }

    static func loadTermsOffers(
        origins: [String],
        dateWindow: HolidayDateWindow,
        matchReturnDate: Bool = true,
        allowedOrigins: Set<String>? = nil,
        maxShards: Int = HolidayV2Loader.maxTermShardsPerLoad,
        maxOffers: Int = HolidayV2Loader.maxDecodedOffersPerLoad,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2LoadOutcome {
        let planned = buildTermShardPlan(
            origins: origins,
            dateWindow: dateWindow,
            matchReturnDate: matchReturnDate,
            maxShards: maxShards,
            manifest: manifest
        )
        guard !planned.requests.isEmpty else {
            return HolidayV2LoadOutcome(offers: [], succeeded: true)
        }
        let context = TermBatchContext(
            dateWindow: dateWindow,
            matchReturnDate: matchReturnDate,
            allowedOrigins: allowedOrigins,
            allowedHotelIndices: nil,
            gen: manifest.gen,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
        return await executeTermShardBatches(
            requests: planned.requests,
            initiallyTruncated: planned.wasTruncated,
            maxOffers: maxOffers,
            deduplicateMultiOrigin: origins.count > 1,
            context: context
        )
    }

    static func loadHotelTerms(
        for group: HolidayHotelGroup,
        origins: [String],
        allowedOrigins: Set<String>? = nil,
        todayIso: String,
        dateWindow: HolidayDateWindow? = nil,
        matchReturnDate: Bool = true,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> [HolidayOffer] {
        let hotelIndices = matchingHotelIndices(for: group.primaryOffer, in: catalog)
        guard !hotelIndices.isEmpty else { return group.terms }
        let requests = prioritizedHotelTermRequests(
            for: group.primaryOffer,
            origins: origins,
            todayIso: todayIso,
            dateWindow: dateWindow,
            matchReturnDate: matchReturnDate,
            manifest: manifest
        )
        guard !requests.isEmpty else { return group.terms }
        let context = TermBatchContext(
            dateWindow: dateWindow,
            matchReturnDate: matchReturnDate,
            allowedOrigins: allowedOrigins,
            allowedHotelIndices: hotelIndices,
            gen: manifest.gen,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
        let outcome = await executeTermShardBatches(
            requests: requests,
            initiallyTruncated: false,
            maxOffers: maxDecodedOffersPerLoad,
            deduplicateMultiOrigin: origins.count > 1,
            context: context
        )
        return outcome.offers.isEmpty ? group.terms : outcome.offers
    }

    private static func executeTermShardBatches(
        requests: [TermShardRequest],
        initiallyTruncated: Bool,
        maxOffers: Int,
        deduplicateMultiOrigin: Bool,
        context: TermBatchContext
    ) async -> HolidayV2LoadOutcome {
        let batchSize = HolidayV2ShardCache.maxInMemoryTermShards
        var allResults: [SingleLoadResult] = []
        var accumulatedOffers = 0
        var offset = 0
        while offset < requests.count && !Task.isCancelled && accumulatedOffers < maxOffers {
            let end = min(offset + batchSize, requests.count)
            let batch = Array(requests[offset..<end])
            let perShardCap = perShardRowBudget(
                remainingOffers: maxOffers - accumulatedOffers,
                batchCount: batch.count
            )
            let batchResults = await loadTermsBatch(batch, perShardMaxRows: perShardCap, context: context)
            accumulatedOffers += batchResults.reduce(0) { $0 + $1.offers.count }
            allResults.append(contentsOf: batchResults)
            offset = end
        }
        if Task.isCancelled { return .cancelled }
        let hitOfferCap = offset < requests.count && accumulatedOffers >= maxOffers
        return combineLoadResults(
            allResults,
            deduplicateMultiOrigin: deduplicateMultiOrigin,
            maxOffers: maxOffers,
            isTruncated: initiallyTruncated || hitOfferCap
        )
    }

    private static func perShardRowBudget(remainingOffers: Int, batchCount: Int) -> Int {
        let safeBatch = max(1, batchCount)
        return max(1, (remainingOffers + safeBatch - 1) / safeBatch)
    }

    private static func buildTermShardPlan(
        origins: [String],
        dateWindow: HolidayDateWindow,
        matchReturnDate: Bool,
        maxShards: Int,
        manifest: HolidayV2Manifest
    ) -> (requests: [TermShardRequest], wasTruncated: Bool) {
        let perOrigin = origins.map { origin in
            termShardRequests(
                forOrigin: origin,
                dateWindow: dateWindow,
                matchReturnDate: matchReturnDate,
                manifest: manifest
            )
        }
        let interleaved = interleaveTermShardRequests(perOrigin)
        let cap = max(1, maxShards)
        let wasTruncated = interleaved.count > cap
        return (Array(interleaved.prefix(cap)), wasTruncated)
    }

    private static func interleaveTermShardRequests(_ perOrigin: [[TermShardRequest]]) -> [TermShardRequest] {
        let maxDepth = perOrigin.map(\.count).max() ?? 0
        guard maxDepth > 0 else { return [] }
        return (0..<maxDepth).flatMap { slot in
            perOrigin.compactMap { $0.indices.contains(slot) ? $0[slot] : nil }
        }
    }

    private static func termShardRequests(
        forOrigin origin: String,
        dateWindow: HolidayDateWindow,
        matchReturnDate: Bool,
        manifest: HolidayV2Manifest
    ) -> [TermShardRequest] {
        let available = manifest.originEntry(for: origin)?.termShards
        let keys = HolidayV2ShardDecoder.termShardKeys(
            forOrigin: origin,
            dateWindow: dateWindow,
            availableKeys: available,
            matchReturnDate: matchReturnDate
        )
        return keys.map { TermShardRequest(origin: origin, key: $0) }
    }

    private static func matchingHotelIndices(
        for offer: HolidayOffer,
        in catalog: HolidayV2Catalog
    ) -> Set<Int> {
        let targetGroupKey = HolidayHotelGroup.groupKey(for: offer)
        let targetHotelId = offer.catalogHotelId
        return Set(
            catalog.hotels.enumerated().compactMap { index, tuple in
                matchesCatalogHotel(tuple, targetHotelId: targetHotelId, targetGroupKey: targetGroupKey, catalog: catalog)
                    ? index
                    : nil
            }
        )
    }

    private static func matchesCatalogHotel(
        _ tuple: HolidayV2CatalogHotelTuple,
        targetHotelId: String?,
        targetGroupKey: String,
        catalog: HolidayV2Catalog
    ) -> Bool {
        if let targetHotelId, tuple.hotelId == targetHotelId {
            return true
        }
        guard catalog.countries.indices.contains(tuple.countryIdx),
              catalog.regions.indices.contains(tuple.regionIdx)
        else {
            return false
        }
        let country = PolishFuzzyMatcher.normalize(catalog.countries[tuple.countryIdx])
        let region = PolishFuzzyMatcher.normalize(catalog.regions[tuple.regionIdx])
        let name = PolishFuzzyMatcher.normalize(tuple.name)
        return "\(country)|\(region)|\(name)" == targetGroupKey
    }

    private static func prioritizedHotelTermRequests(
        for offer: HolidayOffer,
        origins: [String],
        todayIso: String,
        dateWindow: HolidayDateWindow?,
        matchReturnDate: Bool,
        manifest: HolidayV2Manifest
    ) -> [TermShardRequest] {
        let effectiveWindow = dateWindow ?? HolidayDateWindow(fromIso: todayIso, toIso: nil)
        let perOrigin = origins.map { origin in
            prioritizedOriginRequests(
                origin: origin,
                departureIso: offer.departureDate,
                dateWindow: effectiveWindow,
                matchReturnDate: matchReturnDate,
                manifest: manifest
            )
        }
        return Array(interleaveTermShardRequests(perOrigin).prefix(maxLazyHotelTermShards))
    }

    private static func prioritizedOriginRequests(
        origin: String,
        departureIso: String,
        dateWindow: HolidayDateWindow,
        matchReturnDate: Bool,
        manifest: HolidayV2Manifest
    ) -> [TermShardRequest] {
        let all = termShardRequests(
            forOrigin: origin,
            dateWindow: dateWindow,
            matchReturnDate: matchReturnDate,
            manifest: manifest
        )
        guard let primaryKey = HolidayV2ShardDecoder.shardKey(
            forDepartureIso: departureIso,
            aggregate: HolidayV2ShardDecoder.isAggregateOrigin(origin)
        ) else {
            return all
        }
        let primary = all.filter { $0.key == primaryKey }
        let rest = all.filter { $0.key != primaryKey }
        return primary + rest
    }

    private static func appendIfPresent<T>(_ value: T?, into list: inout [T]) {
        guard let value else { return }
        list.append(value)
    }

    private static func loadTermsBatch(
        _ batch: [TermShardRequest],
        perShardMaxRows: Int,
        context: TermBatchContext
    ) async -> [SingleLoadResult] {
        let filter = HolidayV2DecodeFilter(
            dateWindow: context.dateWindow,
            matchReturnDate: context.matchReturnDate,
            allowedOrigins: context.allowedOrigins,
            allowedHotelIndices: context.allowedHotelIndices,
            maxRows: perShardMaxRows
        )
        return await withTaskGroup(of: SingleLoadResult.self) { group in
            for request in batch {
                group.addTask {
                    await fetchSingleTermShard(
                        origin: request.origin,
                        key: request.key,
                        filter: filter,
                        context: context
                    )
                }
            }
            var collected: [SingleLoadResult] = []
            for await item in group {
                collected.append(item)
            }
            return collected
        }
    }

    private static func fetchSingleCalendar(
        origin: String,
        gen: String,
        path: String?,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2CalendarShard? {
        if let cached = await cache.loadCalendar(origin: origin, gen: gen, now: now) {
            return cached
        }
        do {
            let response = try await APIClient.fetchHolidaysV2CalendarShard(
                origin: origin,
                gen: gen,
                path: path,
                using: client
            )
            guard let shard = response.shard else { return nil }
            await cache.storeCalendarPayload(response.rawData, origin: origin, gen: gen, now: now)
            return shard
        } catch {
            return nil
        }
    }

    private static func fetchSingleBrowse(
        origin: String,
        gen: String,
        path: String?,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> SingleLoadResult {
        if let cached = await cache.loadBrowseOffers(
            origin: origin,
            gen: gen,
            catalog: catalog,
            filter: filter,
            now: now
        ) {
            return SingleLoadResult(offers: cached, succeeded: true, isCancelled: false, failureKind: nil)
        }
        do {
            let response = try await APIClient.fetchHolidaysV2BrowseShard(
                origin: origin,
                gen: gen,
                path: path,
                using: client
            )
            guard let shard = response.shard else {
                return SingleLoadResult(offers: [], succeeded: false, isCancelled: false, failureKind: .server)
            }
            let decoded = HolidayV2ShardDecoder.decode(browseShard: shard, catalog: catalog, filter: filter)
            await cache.storeBrowsePayload(response.rawData, origin: origin, gen: gen, now: now)
            return SingleLoadResult(offers: decoded, succeeded: true, isCancelled: false, failureKind: nil)
        } catch {
            let cancelled = isCancellationError(error)
            return SingleLoadResult(
                offers: [],
                succeeded: false,
                isCancelled: cancelled,
                failureKind: cancelled ? nil : HolidayLoadFailureKind.classify(error)
            )
        }
    }

    private static func fetchSingleTermShard(
        origin: String,
        key: String,
        filter: HolidayV2DecodeFilter,
        context: TermBatchContext
    ) async -> SingleLoadResult {
        if let cached = await context.cache.loadTermShardOffers(
            origin: origin,
            key: key,
            gen: context.gen,
            catalog: context.catalog,
            filter: filter,
            now: context.now
        ) {
            return SingleLoadResult(offers: cached, succeeded: true, isCancelled: false, failureKind: nil)
        }
        do {
            let response = try await APIClient.fetchHolidaysV2TermsShard(
                origin: origin,
                key: key,
                gen: context.gen,
                using: context.client
            )
            guard let shard = response.shard else {
                return SingleLoadResult(offers: [], succeeded: false, isCancelled: false, failureKind: .server)
            }
            let decoded = HolidayV2ShardDecoder.decode(
                termsShard: shard,
                catalog: context.catalog,
                filter: filter
            )
            await context.cache.storeTermShardPayload(
                response.rawData,
                origin: origin,
                key: key,
                gen: context.gen,
                now: context.now
            )
            return SingleLoadResult(offers: decoded, succeeded: true, isCancelled: false, failureKind: nil)
        } catch {
            let cancelled = isCancellationError(error)
            return SingleLoadResult(
                offers: [],
                succeeded: false,
                isCancelled: cancelled,
                failureKind: cancelled ? nil : HolidayLoadFailureKind.classify(error)
            )
        }
    }

    private static func combineLoadResults(
        _ results: [SingleLoadResult],
        deduplicateMultiOrigin: Bool,
        maxOffers: Int?,
        isTruncated: Bool
    ) -> HolidayV2LoadOutcome {
        if Task.isCancelled { return .cancelled }
        let allCancelled = !results.isEmpty && results.allSatisfy(\.isCancelled)
        if allCancelled { return .cancelled }
        let succeededResults = results.filter(\.succeeded)
        guard !succeededResults.isEmpty else {
            let dominant = HolidayLoadFailureKind.dominantFailure(in: results.compactMap(\.failureKind)) ?? .generic
            return HolidayV2LoadOutcome(offers: [], succeeded: false, failureKind: dominant)
        }
        let hasFailure = succeededResults.count < results.count
        let combined = succeededResults.flatMap(\.offers)
        let merged = deduplicateMultiOrigin
            ? HolidayFiltering.deduplicateMultiOriginOffers(combined)
            : combined
        let capped = capOffers(merged, maxOffers: maxOffers)
        return HolidayV2LoadOutcome(
            offers: capped.offers,
            succeeded: !hasFailure,
            isPartialFailure: hasFailure,
            isCancelled: false,
            isTruncated: isTruncated || capped.wasCapped
        )
    }

    private static func capOffers(
        _ offers: [HolidayOffer],
        maxOffers: Int?
    ) -> (offers: [HolidayOffer], wasCapped: Bool) {
        guard let maxOffers, offers.count > maxOffers else {
            return (offers, false)
        }
        return (Array(offers.prefix(maxOffers)), true)
    }

    private static func isCancellationError(_ error: Error) -> Bool {
        if Task.isCancelled || error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }
}
