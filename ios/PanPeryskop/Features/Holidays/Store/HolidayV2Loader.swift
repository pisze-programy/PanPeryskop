import Foundation

struct HolidayV2LoadOutcome: Sendable {
    let offers: [HolidayOffer]
    let succeeded: Bool
    let isCancelled: Bool
}

enum HolidayV2Loader: Sendable {
    private struct TermShardRequest: Sendable {
        let origin: String
        let key: String
    }

    private struct SingleLoadResult: Sendable {
        let offers: [HolidayOffer]
        let succeeded: Bool
        let isCancelled: Bool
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
                manifest: manifest,
                catalog: catalog,
                client: client,
                cache: cache,
                now: now
            )
        }
        return await loadBrowseOffers(
            origins: origins,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
    }

    static func loadBrowseOffers(
        origins: [String],
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2LoadOutcome {
        let results = await withTaskGroup(of: SingleLoadResult.self) { group in
            for origin in origins {
                let path = manifest.originEntry(for: origin)?.browsePath
                group.addTask {
                    await fetchSingleBrowse(
                        origin: origin,
                        gen: manifest.gen,
                        path: path,
                        catalog: catalog,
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
        return combineLoadResults(results, deduplicateMultiOrigin: origins.count > 1)
    }

    static func loadTermsOffers(
        origins: [String],
        dateWindow: HolidayDateWindow,
        manifest: HolidayV2Manifest,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> HolidayV2LoadOutcome {
        let requests = buildTermShardRequests(origins: origins, dateWindow: dateWindow, manifest: manifest)
        guard !requests.isEmpty else {
            return HolidayV2LoadOutcome(offers: [], succeeded: true, isCancelled: false)
        }
        let batchSize = HolidayV2ShardCache.maxInMemoryTermShards
        var allResults: [SingleLoadResult] = []
        var offset = 0
        while offset < requests.count {
            let end = min(offset + batchSize, requests.count)
            let batch = Array(requests[offset..<end])
            let batchResults = await loadTermsBatch(
                batch,
                dateWindow: dateWindow,
                gen: manifest.gen,
                catalog: catalog,
                client: client,
                cache: cache,
                now: now
            )
            allResults.append(contentsOf: batchResults)
            offset = end
        }
        return combineLoadResults(allResults, deduplicateMultiOrigin: origins.count > 1)
    }

    private static func buildTermShardRequests(
        origins: [String],
        dateWindow: HolidayDateWindow,
        manifest: HolidayV2Manifest
    ) -> [TermShardRequest] {
        let perOrigin = origins.map { origin in
            termShardRequests(forOrigin: origin, dateWindow: dateWindow, manifest: manifest)
        }
        guard dateWindow.toIso == nil else {
            return perOrigin.flatMap { $0 }
        }
        return interleaveTermShardRequests(
            perOrigin,
            limit: HolidayV2ShardCache.maxInMemoryTermShards
        )
    }

    private static func interleaveTermShardRequests(
        _ perOrigin: [[TermShardRequest]],
        limit: Int
    ) -> [TermShardRequest] {
        let maxDepth = perOrigin.map(\.count).max() ?? 0
        guard maxDepth > 0, limit > 0 else { return [] }
        let interleaved = (0..<maxDepth).flatMap { slot in
            perOrigin.compactMap { $0.indices.contains(slot) ? $0[slot] : nil }
        }
        return Array(interleaved.prefix(limit))
    }

    private static func termShardRequests(
        forOrigin origin: String,
        dateWindow: HolidayDateWindow,
        manifest: HolidayV2Manifest
    ) -> [TermShardRequest] {
        let available = manifest.originEntry(for: origin)?.termShards
        let keys = HolidayV2ShardDecoder.termShardKeys(
            forOrigin: origin,
            dateWindow: dateWindow,
            availableKeys: available
        )
        return keys.map { TermShardRequest(origin: origin, key: $0) }
    }

    private static func appendIfPresent<T>(_ value: T?, into list: inout [T]) {
        guard let value else { return }
        list.append(value)
    }

    private static func loadTermsBatch(
        _ batch: [TermShardRequest],
        dateWindow: HolidayDateWindow,
        gen: String,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> [SingleLoadResult] {
        await withTaskGroup(of: SingleLoadResult.self) { group in
            for request in batch {
                group.addTask {
                    await fetchSingleTermShard(
                        origin: request.origin,
                        key: request.key,
                        gen: gen,
                        dateWindow: dateWindow,
                        catalog: catalog,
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
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> SingleLoadResult {
        if let cached = await cache.loadBrowseOffers(origin: origin, gen: gen, catalog: catalog, now: now) {
            return SingleLoadResult(offers: cached, succeeded: true, isCancelled: false)
        }
        do {
            let response = try await APIClient.fetchHolidaysV2BrowseShard(
                origin: origin,
                gen: gen,
                path: path,
                using: client
            )
            guard let shard = response.shard else {
                return SingleLoadResult(offers: [], succeeded: false, isCancelled: false)
            }
            let decoded = HolidayV2ShardDecoder.decode(browseShard: shard, catalog: catalog)
            await cache.storeBrowsePayload(response.rawData, origin: origin, gen: gen, now: now)
            return SingleLoadResult(offers: decoded, succeeded: true, isCancelled: false)
        } catch {
            return SingleLoadResult(offers: [], succeeded: false, isCancelled: isCancellationError(error))
        }
    }

    private static func fetchSingleTermShard(
        origin: String,
        key: String,
        gen: String,
        dateWindow: HolidayDateWindow,
        catalog: HolidayV2Catalog,
        client: HTTPClient,
        cache: HolidayV2ShardCache,
        now: Date
    ) async -> SingleLoadResult {
        if let cached = await cache.loadTermShardOffers(
            origin: origin,
            key: key,
            gen: gen,
            catalog: catalog,
            now: now
        ) {
            let filtered = filterOffersByDateWindow(cached, dateWindow: dateWindow)
            return SingleLoadResult(offers: filtered, succeeded: true, isCancelled: false)
        }
        do {
            let response = try await APIClient.fetchHolidaysV2TermsShard(
                origin: origin,
                key: key,
                gen: gen,
                using: client
            )
            guard let shard = response.shard else {
                return SingleLoadResult(offers: [], succeeded: false, isCancelled: false)
            }
            let decoded = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog)
            await cache.storeTermShard(
                decodedOffers: decoded,
                rawData: response.rawData,
                origin: origin,
                key: key,
                gen: gen,
                now: now
            )
            let filtered = filterOffersByDateWindow(decoded, dateWindow: dateWindow)
            return SingleLoadResult(offers: filtered, succeeded: true, isCancelled: false)
        } catch {
            return SingleLoadResult(offers: [], succeeded: false, isCancelled: isCancellationError(error))
        }
    }

    private static func filterOffersByDateWindow(
        _ offers: [HolidayOffer],
        dateWindow: HolidayDateWindow
    ) -> [HolidayOffer] {
        offers.filter { offer in
            dateWindow.matches(departureIso: offer.departureDate, nights: offer.nights)
        }
    }

    private static func combineLoadResults(
        _ results: [SingleLoadResult],
        deduplicateMultiOrigin: Bool
    ) -> HolidayV2LoadOutcome {
        let anySucceeded = results.contains(where: \.succeeded)
        let allCancelled = !results.isEmpty && results.allSatisfy(\.isCancelled)
        guard anySucceeded else {
            return HolidayV2LoadOutcome(offers: [], succeeded: false, isCancelled: allCancelled)
        }
        let combined = results.filter(\.succeeded).flatMap(\.offers)
        let merged = deduplicateMultiOrigin
            ? HolidayFiltering.deduplicateMultiOriginOffers(combined)
            : combined
        return HolidayV2LoadOutcome(offers: merged, succeeded: true, isCancelled: false)
    }

    private static func isCancellationError(_ error: Error) -> Bool {
        if Task.isCancelled || error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }
}
