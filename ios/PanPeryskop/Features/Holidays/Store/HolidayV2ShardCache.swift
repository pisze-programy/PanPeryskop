import Foundation

struct CachedHolidayV2Manifest: Codable, Sendable {
    let manifest: HolidayV2Manifest
    let etag: String?
    let savedAt: Date
}

actor HolidayV2ShardCache {
    static let maxInMemoryTermShards = 4

    private let diskCache: HolidayDiskCache
    private let maxTermShards: Int

    private var activeCatalog: HolidayV2Catalog?
    private var activeCatalogGen: String?
    private var decodedTermShards: [String: [HolidayOffer]] = [:]
    private var termShardAccessOrder: [String] = []

    init(
        diskCache: HolidayDiskCache,
        maxTermShards: Int = HolidayV2ShardCache.maxInMemoryTermShards
    ) {
        self.diskCache = diskCache
        self.maxTermShards = max(1, maxTermShards)
    }

    var inMemoryTermShardCount: Int {
        decodedTermShards.count
    }

    var inMemoryTermShardKeys: [String] {
        termShardAccessOrder
    }

    var currentCatalog: HolidayV2Catalog? {
        activeCatalog
    }

    func invalidateForNewGeneration(_ gen: String) {
        guard activeCatalogGen != gen else { return }
        activeCatalog = nil
        activeCatalogGen = nil
        decodedTermShards.removeAll()
        termShardAccessOrder.removeAll()
    }

    func clearMemory() {
        activeCatalog = nil
        activeCatalogGen = nil
        decodedTermShards.removeAll()
        termShardAccessOrder.removeAll()
    }

    func loadCachedManifest(now: Date = Date()) async -> CachedHolidayV2Manifest? {
        let cached = await diskCache.loadV2Manifest(now: now)
        if let gen = cached?.manifest.gen {
            await diskCache.pinV2Catalog(gen: gen)
        }
        return cached
    }

    func saveManifest(_ manifest: HolidayV2Manifest, etag: String?, now: Date = Date()) async {
        await diskCache.saveV2Manifest(manifest, etag: etag, now: now)
    }

    func clearCachedManifest() async {
        await diskCache.removeV2Manifest()
    }

    func loadCatalog(forGen gen: String, now: Date = Date()) async -> HolidayV2Catalog? {
        await diskCache.pinV2Catalog(gen: gen)
        if activeCatalogGen == gen, let activeCatalog {
            return activeCatalog
        }
        let diskKey = Self.catalogDiskKey(gen: gen)
        guard let rawData = await diskCache.loadV2Payload(key: diskKey, now: now) else {
            return nil
        }
        guard let decoded = try? JSONDecoder().decode(HolidayV2Catalog.self, from: rawData),
              decoded.v == 2,
              decoded.gen == gen
        else {
            await diskCache.removeV2Payload(key: diskKey)
            return nil
        }
        setActiveCatalog(decoded)
        return decoded
    }

    func storeCatalog(
        _ catalog: HolidayV2Catalog,
        rawData: Data? = nil,
        now: Date = Date()
    ) async {
        setActiveCatalog(catalog)
        await diskCache.pinV2Catalog(gen: catalog.gen)
        let payload = rawData ?? (try? JSONEncoder().encode(catalog))
        guard let payload else { return }
        await diskCache.saveV2Payload(payload, key: Self.catalogDiskKey(gen: catalog.gen), now: now)
    }

    func loadBrowseOffers(
        origin: String,
        gen: String,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter = .none,
        now: Date = Date()
    ) async -> [HolidayOffer]? {
        let diskKey = Self.browseDiskKey(origin: origin, gen: gen)
        guard let rawData = await diskCache.loadV2Payload(key: diskKey, now: now) else {
            return nil
        }
        guard let shard = try? JSONDecoder().decode(HolidayV2BrowseShard.self, from: rawData),
              shard.v == 2,
              shard.gen == gen
        else {
            await diskCache.removeV2Payload(key: diskKey)
            return nil
        }
        return HolidayV2ShardDecoder.decode(browseShard: shard, catalog: catalog, filter: filter)
    }

    func storeBrowsePayload(
        _ rawData: Data?,
        origin: String,
        gen: String,
        now: Date = Date()
    ) async {
        guard let rawData else { return }
        await diskCache.saveV2Payload(rawData, key: Self.browseDiskKey(origin: origin, gen: gen), now: now)
    }

    func loadCalendar(
        origin: String,
        gen: String,
        now: Date = Date()
    ) async -> HolidayV2CalendarShard? {
        let diskKey = Self.calendarDiskKey(origin: origin, gen: gen)
        guard let rawData = await diskCache.loadV2Payload(key: diskKey, now: now) else {
            return nil
        }
        guard let shard = try? JSONDecoder().decode(HolidayV2CalendarShard.self, from: rawData),
              shard.v == 2,
              shard.gen == gen
        else {
            await diskCache.removeV2Payload(key: diskKey)
            return nil
        }
        return shard
    }

    func storeCalendarPayload(
        _ rawData: Data?,
        origin: String,
        gen: String,
        now: Date = Date()
    ) async {
        guard let rawData else { return }
        await diskCache.saveV2Payload(rawData, key: Self.calendarDiskKey(origin: origin, gen: gen), now: now)
    }

    func cachedTermShardOffers(origin: String, key: String, gen: String) -> [HolidayOffer]? {
        let memoryKey = Self.termMemoryKey(origin: origin, key: key, gen: gen)
        guard let offers = decodedTermShards[memoryKey] else { return nil }
        touchTermShardKey(memoryKey)
        return offers
    }

    func hasTermShardInMemoryOrDisk(origin: String, key: String, gen: String) async -> Bool {
        let memoryKey = Self.termMemoryKey(origin: origin, key: key, gen: gen)
        if decodedTermShards[memoryKey] != nil { return true }
        let fileName = HolidayDiskCache.v2PayloadFileName(for: Self.termsDiskKey(origin: origin, key: key, gen: gen))
        let files = await diskCache.cachedFileNames()
        return files.contains(fileName)
    }

    func loadTermShardOffers(
        origin: String,
        key: String,
        gen: String,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter = .none,
        now: Date = Date()
    ) async -> [HolidayOffer]? {
        if filter.isUnrestricted,
           let memoryHit = cachedTermShardOffers(origin: origin, key: key, gen: gen)
        {
            return memoryHit
        }
        let diskKey = Self.termsDiskKey(origin: origin, key: key, gen: gen)
        guard let rawData = await diskCache.loadV2Payload(key: diskKey, now: now) else {
            return filterCachedMemoryOffersIfPresent(
                origin: origin,
                key: key,
                gen: gen,
                catalog: catalog,
                filter: filter
            )
        }
        guard let shard = try? JSONDecoder().decode(HolidayV2TermsShard.self, from: rawData),
              shard.v == 2,
              shard.gen == gen
        else {
            await diskCache.removeV2Payload(key: diskKey)
            return nil
        }
        let decoded = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog, filter: filter)
        if filter.isUnrestricted {
            insertTermShardInMemory(decoded, origin: origin, key: key, gen: gen)
        }
        return decoded
    }

    func storeTermShard(
        decodedOffers: [HolidayOffer],
        rawData: Data? = nil,
        origin: String,
        key: String,
        gen: String,
        now: Date = Date()
    ) async {
        insertTermShardInMemory(decodedOffers, origin: origin, key: key, gen: gen)
        await storeTermShardPayload(rawData, origin: origin, key: key, gen: gen, now: now)
    }

    func storeTermShardPayload(
        _ rawData: Data?,
        origin: String,
        key: String,
        gen: String,
        now: Date = Date()
    ) async {
        guard let rawData else { return }
        await diskCache.saveV2Payload(
            rawData,
            key: Self.termsDiskKey(origin: origin, key: key, gen: gen),
            now: now
        )
    }

    private func filterCachedMemoryOffersIfPresent(
        origin: String,
        key: String,
        gen: String,
        catalog: HolidayV2Catalog,
        filter: HolidayV2DecodeFilter
    ) -> [HolidayOffer]? {
        guard let memoryHit = cachedTermShardOffers(origin: origin, key: key, gen: gen) else {
            return nil
        }
        let allowedHotelIds = resolveAllowedHotelIds(filter.allowedHotelIndices, catalog: catalog)
        let filtered = memoryHit.filter { offer in
            matchesMemoryOffer(offer, filter: filter, allowedHotelIds: allowedHotelIds)
        }
        guard let maxRows = filter.maxRows else { return filtered }
        return Array(filtered.prefix(maxRows))
    }

    private func resolveAllowedHotelIds(
        _ indices: Set<Int>?,
        catalog: HolidayV2Catalog
    ) -> Set<String>? {
        guard let indices else { return nil }
        return Set(indices.compactMap { catalog.hotels.indices.contains($0) ? catalog.hotels[$0].hotelId : nil })
    }

    private func matchesMemoryOffer(
        _ offer: HolidayOffer,
        filter: HolidayV2DecodeFilter,
        allowedHotelIds: Set<String>?
    ) -> Bool {
        if let allowedHotelIds, let hotelId = offer.catalogHotelId, !allowedHotelIds.contains(hotelId) {
            return false
        }
        if let allowedOrigins = filter.allowedOrigins,
           !allowedOrigins.isEmpty,
           !allowedOrigins.contains(offer.originCode.uppercased())
        {
            return false
        }
        return matchesDateWindow(offer, window: filter.dateWindow, matchReturnDate: filter.matchReturnDate)
    }

    private func matchesDateWindow(
        _ offer: HolidayOffer,
        window: HolidayDateWindow?,
        matchReturnDate: Bool
    ) -> Bool {
        guard let window else { return true }
        if matchReturnDate {
            return window.matches(departureIso: offer.departureDate, nights: offer.nights)
        }
        guard offer.departureDate >= window.fromIso else { return false }
        guard let toIso = window.toIso else { return true }
        return offer.departureDate <= toIso
    }

    private func setActiveCatalog(_ catalog: HolidayV2Catalog) {
        if activeCatalogGen != catalog.gen {
            decodedTermShards.removeAll()
            termShardAccessOrder.removeAll()
        }
        activeCatalog = catalog
        activeCatalogGen = catalog.gen
    }

    private func insertTermShardInMemory(
        _ offers: [HolidayOffer],
        origin: String,
        key: String,
        gen: String
    ) {
        let memoryKey = Self.termMemoryKey(origin: origin, key: key, gen: gen)
        if decodedTermShards[memoryKey] != nil {
            decodedTermShards[memoryKey] = offers
            touchTermShardKey(memoryKey)
            return
        }
        evictOldestTermShardsIfNeeded()
        decodedTermShards[memoryKey] = offers
        termShardAccessOrder.append(memoryKey)
    }

    private func evictOldestTermShardsIfNeeded() {
        while decodedTermShards.count >= maxTermShards, !termShardAccessOrder.isEmpty {
            let evicted = termShardAccessOrder.removeFirst()
            decodedTermShards.removeValue(forKey: evicted)
        }
    }

    private func touchTermShardKey(_ memoryKey: String) {
        if let existingIndex = termShardAccessOrder.firstIndex(of: memoryKey) {
            termShardAccessOrder.remove(at: existingIndex)
        }
        termShardAccessOrder.append(memoryKey)
    }

    nonisolated static func termMemoryKey(origin: String, key: String, gen: String) -> String {
        "\(gen)|\(origin.uppercased())|\(key)"
    }

    private static func catalogDiskKey(gen: String) -> String {
        "catalog_\(gen)"
    }

    private static func browseDiskKey(origin: String, gen: String) -> String {
        "browse_\(origin.uppercased())_\(gen)"
    }

    private static func calendarDiskKey(origin: String, gen: String) -> String {
        "calendar_\(origin.uppercased())_\(gen)"
    }

    private static func termsDiskKey(origin: String, key: String, gen: String) -> String {
        "terms_\(origin.uppercased())_\(key)_\(gen)"
    }
}
