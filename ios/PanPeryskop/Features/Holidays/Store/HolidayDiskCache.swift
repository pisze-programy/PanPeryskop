import Foundation

struct CachedHolidayManifest: Codable, Sendable {
    let manifest: HolidayManifest
    let etag: String?
    let savedAt: Date
}

struct CachedHolidaySnapshot: Codable, Sendable {
    let snapshot: HolidayOriginSnapshot
    let etag: String?
    let savedAt: Date
}

actor HolidayDiskCache {
    static let defaultMaxBytes = 32 * 1024 * 1024
    static let defaultTTLSeconds: TimeInterval = 30 * 24 * 60 * 60
    static let manifestFileName = "manifest.json"
    static let v2ManifestFileName = "v2_manifest.json"
    static let lzfseMagic = Data([0x50, 0x50, 0x4C, 0x5A])

    private struct CacheFileEntry {
        let url: URL
        let fileName: String
        let sizeBytes: Int
        let modifiedAt: Date
    }

    let directoryURL: URL
    private let maxBytes: Int
    private let ttlSeconds: TimeInterval
    private var activeV2CatalogFileName: String?

    init(
        directoryURL: URL? = nil,
        maxBytes: Int = HolidayDiskCache.defaultMaxBytes,
        ttlSeconds: TimeInterval = HolidayDiskCache.defaultTTLSeconds
    ) {
        self.directoryURL = directoryURL ?? Self.defaultDirectoryURL()
        self.maxBytes = max(1, maxBytes)
        self.ttlSeconds = max(1, ttlSeconds)
    }

    nonisolated static func defaultDirectoryURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base
            .appendingPathComponent("PanPeryskop", isDirectory: true)
            .appendingPathComponent("holidays", isDirectory: true)
    }

    nonisolated static func snapshotFileName(for originCode: String) -> String {
        let safe = normalizedOriginCode(originCode)
        return "origin_\(safe).json"
    }

    nonisolated static func normalizedOriginCode(_ originCode: String) -> String {
        let safe = originCode.uppercased().filter { $0.isLetter || $0.isNumber }
        return safe.isEmpty ? HolidayCatalog.allOriginCode : safe
    }

    nonisolated static func originCode(fromSnapshotFileName fileName: String) -> String? {
        if fileName.hasPrefix("origin_"), fileName.hasSuffix(".json") {
            let code = String(fileName.dropFirst(7).dropLast(5))
            return code.isEmpty ? nil : code
        }
        return v2BrowseOriginCode(fromFileName: fileName)
    }

    nonisolated static func v2BrowseOriginCode(fromFileName fileName: String) -> String? {
        guard fileName.hasPrefix("v2_browse_"), fileName.hasSuffix(".json") else { return nil }
        let body = String(fileName.dropFirst(10).dropLast(5))
        guard let originPart = body.split(separator: "_").first, !originPart.isEmpty else {
            return nil
        }
        return String(originPart)
    }

    nonisolated static func v2PayloadFileName(for key: String) -> String {
        let safe = key.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
        return "v2_\(safe.isEmpty ? "payload" : safe).json"
    }

    nonisolated static func v2CatalogFileName(forGen gen: String) -> String {
        v2PayloadFileName(for: "catalog_\(gen)")
    }

    nonisolated static func snapshotURL(for originCode: String, in directoryURL: URL) -> URL {
        directoryURL.appendingPathComponent(snapshotFileName(for: originCode))
    }

    nonisolated static func compressPayload(_ raw: Data) -> Data {
        guard !raw.isEmpty,
              let compressed = try? (raw as NSData).compressed(using: .lzfse) as Data
        else {
            return raw
        }
        var framed = Data(capacity: lzfseMagic.count + compressed.count)
        framed.append(lzfseMagic)
        framed.append(compressed)
        return framed
    }

    nonisolated static func decompressPayload(_ stored: Data) -> Data? {
        guard stored.starts(with: lzfseMagic) else { return stored }
        let body = Data(stored.dropFirst(lzfseMagic.count))
        return try? (body as NSData).decompressed(using: .lzfse) as Data
    }

    func pinV2Catalog(gen: String) {
        activeV2CatalogFileName = Self.v2CatalogFileName(forGen: gen)
    }

    func loadManifest(now: Date = Date()) -> CachedHolidayManifest? {
        guard let entry: CachedHolidayManifest = readJSON(
            CachedHolidayManifest.self,
            fileName: Self.manifestFileName,
            now: now
        ) else {
            return nil
        }
        guard !isExpired(entry.savedAt, now: now) else {
            removeFile(named: Self.manifestFileName)
            return nil
        }
        return entry
    }

    func saveManifest(_ manifest: HolidayManifest, etag: String?, now: Date = Date()) {
        let entry = CachedHolidayManifest(manifest: manifest, etag: etag, savedAt: now)
        writeJSON(entry, fileName: Self.manifestFileName, now: now)
    }

    func loadSnapshot(for originCode: String, now: Date = Date()) -> CachedHolidaySnapshot? {
        let fileName = Self.snapshotFileName(for: originCode)
        guard let entry: CachedHolidaySnapshot = readJSON(
            CachedHolidaySnapshot.self,
            fileName: fileName,
            now: now
        ) else {
            return nil
        }
        guard !isExpired(entry.savedAt, now: now) else {
            removeFile(named: fileName)
            return nil
        }
        return entry
    }

    func saveSnapshot(
        _ snapshot: HolidayOriginSnapshot,
        originCode: String,
        etag: String?,
        now: Date = Date()
    ) {
        let entry = CachedHolidaySnapshot(snapshot: snapshot, etag: etag, savedAt: now)
        writeJSON(entry, fileName: Self.snapshotFileName(for: originCode), now: now)
    }

    func loadV2Manifest(now: Date = Date()) -> CachedHolidayV2Manifest? {
        guard let entry: CachedHolidayV2Manifest = readJSON(
            CachedHolidayV2Manifest.self,
            fileName: Self.v2ManifestFileName,
            now: now
        ) else {
            return nil
        }
        guard !isExpired(entry.savedAt, now: now) else {
            removeFile(named: Self.v2ManifestFileName)
            return nil
        }
        pinV2Catalog(gen: entry.manifest.gen)
        return entry
    }

    func saveV2Manifest(_ manifest: HolidayV2Manifest, etag: String?, now: Date = Date()) {
        pinV2Catalog(gen: manifest.gen)
        let entry = CachedHolidayV2Manifest(manifest: manifest, etag: etag, savedAt: now)
        writeJSON(entry, fileName: Self.v2ManifestFileName, now: now)
    }

    func removeV2Manifest() {
        activeV2CatalogFileName = nil
        removeFile(named: Self.v2ManifestFileName)
    }

    func loadV2Payload(key: String, now: Date = Date()) -> Data? {
        let fileName = Self.v2PayloadFileName(for: key)
        let url = directoryURL.appendingPathComponent(fileName)
        guard !isFileModificationExpired(at: url, now: now) else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        guard let raw = try? Data(contentsOf: url) else { return nil }
        guard let decoded = Self.decompressPayload(raw) else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        touchFile(at: url, date: now)
        return decoded
    }

    func saveV2Payload(_ data: Data, key: String, now: Date = Date()) {
        let fileName = Self.v2PayloadFileName(for: key)
        if key.hasPrefix("catalog_") {
            activeV2CatalogFileName = fileName
        }
        writeRawData(data, fileName: fileName, now: now)
    }

    func removeV2Payload(key: String) {
        removeFile(named: Self.v2PayloadFileName(for: key))
    }

    func prune(now: Date = Date()) {
        enforceLimits(now: now, protectedFileName: nil)
    }

    func totalSizeBytes() -> Int {
        collectEntries().reduce(0) { $0 + $1.sizeBytes }
    }

    func cachedFileNames() -> [String] {
        collectEntries().map(\.fileName).sorted()
    }

    private func readJSON<T: Decodable>(_ type: T.Type, fileName: String, now: Date) -> T? {
        let url = directoryURL.appendingPathComponent(fileName)
        guard !isFileModificationExpired(at: url, now: now) else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        guard let raw = try? Data(contentsOf: url) else { return nil }
        guard let data = Self.decompressPayload(raw) else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        do {
            let decoded = try JSONDecoder().decode(type, from: data)
            touchFile(at: url, date: now)
            return decoded
        } catch {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
    }

    private func writeJSON<T: Encodable>(_ value: T, fileName: String, now: Date) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        writeRawData(data, fileName: fileName, now: now)
    }

    private func writeRawData(_ data: Data, fileName: String, now: Date) {
        try? FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        let url = directoryURL.appendingPathComponent(fileName)
        let encoded = Self.compressPayload(data)
        do {
            try encoded.write(to: url, options: [.atomic])
            touchFile(at: url, date: now)
        } catch {
            return
        }
        enforceLimits(now: now, protectedFileName: fileName)
    }

    private func removeFile(named fileName: String) {
        let url = directoryURL.appendingPathComponent(fileName)
        try? FileManager.default.removeItem(at: url)
    }

    private func touchFile(at url: URL, date: Date) {
        try? FileManager.default.setAttributes([.modificationDate: date], ofItemAtPath: url.path)
    }

    private func isExpired(_ savedAt: Date, now: Date) -> Bool {
        now.timeIntervalSince(savedAt) > ttlSeconds
    }

    private func isFileModificationExpired(at url: URL, now: Date) -> Bool {
        let values = try? url.resourceValues(forKeys: [.contentModificationDateKey])
        guard let modifiedAt = values?.contentModificationDate else { return false }
        return isExpired(modifiedAt, now: now)
    }

    private func enforceLimits(now: Date, protectedFileName: String?) {
        resolvePinnedCatalogFromDiskIfNeeded()
        let entries = collectEntries()
        let liveEntries = removeExpiredEntries(entries, now: now)
        evictOverflowEntries(liveEntries, protectedFileName: protectedFileName)
    }

    private func resolvePinnedCatalogFromDiskIfNeeded() {
        guard activeV2CatalogFileName == nil else { return }
        let url = directoryURL.appendingPathComponent(Self.v2ManifestFileName)
        guard let raw = try? Data(contentsOf: url),
              let data = Self.decompressPayload(raw),
              let entry = try? JSONDecoder().decode(CachedHolidayV2Manifest.self, from: data)
        else {
            return
        }
        activeV2CatalogFileName = Self.v2CatalogFileName(forGen: entry.manifest.gen)
    }

    private func isPinnedFileName(_ fileName: String) -> Bool {
        if fileName == Self.v2ManifestFileName { return true }
        return fileName == activeV2CatalogFileName
    }

    private func removeExpiredEntries(_ entries: [CacheFileEntry], now: Date) -> [CacheFileEntry] {
        entries.filter { keepOrRemoveExpiredEntry($0, now: now) }
    }

    private func keepOrRemoveExpiredEntry(_ entry: CacheFileEntry, now: Date) -> Bool {
        guard isExpired(entry.modifiedAt, now: now) else { return true }
        try? FileManager.default.removeItem(at: entry.url)
        return false
    }

    private func evictOverflowEntries(_ entries: [CacheFileEntry], protectedFileName: String?) {
        var totalBytes = entries.reduce(0) { $0 + $1.sizeBytes }
        guard totalBytes > maxBytes else { return }
        let evictable = entries
            .filter { !isPinnedFileName($0.fileName) }
            .sorted { lhs, rhs in
                compareEvictionPriority(lhs, rhs, protectedFileName: protectedFileName)
            }
        var index = 0
        while index < evictable.count && totalBytes > maxBytes {
            let entry = evictable[index]
            try? FileManager.default.removeItem(at: entry.url)
            totalBytes -= entry.sizeBytes
            index += 1
        }
    }

    private func compareEvictionPriority(
        _ lhs: CacheFileEntry,
        _ rhs: CacheFileEntry,
        protectedFileName: String?
    ) -> Bool {
        let leftProtected = lhs.fileName == protectedFileName
        let rightProtected = rhs.fileName == protectedFileName
        if leftProtected != rightProtected { return !leftProtected }
        if lhs.modifiedAt != rhs.modifiedAt { return lhs.modifiedAt < rhs.modifiedAt }
        return lhs.fileName < rhs.fileName
    }

    private func collectEntries() -> [CacheFileEntry] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let urls = try? FileManager.default.contentsOfDirectory(
            at: directoryURL,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }
        return urls.compactMap { makeCacheFileEntry(for: $0, keys: Set(keys)) }
    }

    private func makeCacheFileEntry(for url: URL, keys: Set<URLResourceKey>) -> CacheFileEntry? {
        guard let values = try? url.resourceValues(forKeys: keys),
              values.isRegularFile == true
        else {
            return nil
        }
        return CacheFileEntry(
            url: url,
            fileName: url.lastPathComponent,
            sizeBytes: values.fileSize ?? 0,
            modifiedAt: values.contentModificationDate ?? .distantPast
        )
    }
}
