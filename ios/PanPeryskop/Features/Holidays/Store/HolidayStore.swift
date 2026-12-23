import Foundation

@MainActor
final class HolidayStore {
    static let shared = HolidayStore()

    let diskCache: HolidayDiskCache
    private let directoryURL: URL
    private let defaultsSuiteName: String?

    static let originPrefsKey = "holidays.origin"
    static let originsPrefsKey = "holidays.origins"
    static let dateRangePrefsKey = "holidays.dateRange"
    static let manifestEnabledPrefsKey = "holidays.manifestEnabled"

    private static let fromKey = "from"
    private static let toKey = "to"

    init(
        directoryURL: URL? = nil,
        defaultsSuiteName: String? = nil,
        maxCacheBytes: Int = HolidayDiskCache.defaultMaxBytes,
        cacheTTLSeconds: TimeInterval = HolidayDiskCache.defaultTTLSeconds
    ) {
        let resolvedDirectory = directoryURL ?? HolidayDiskCache.defaultDirectoryURL()
        self.directoryURL = resolvedDirectory
        self.diskCache = HolidayDiskCache(
            directoryURL: resolvedDirectory,
            maxBytes: maxCacheBytes,
            ttlSeconds: cacheTTLSeconds
        )
        self.defaultsSuiteName = defaultsSuiteName
    }

    private var defaults: UserDefaults {
        guard let defaultsSuiteName, let suite = UserDefaults(suiteName: defaultsSuiteName) else {
            return .standard
        }
        return suite
    }

    func loadCachedManifest(now: Date = Date()) async -> CachedHolidayManifest? {
        await diskCache.loadManifest(now: now)
    }

    func saveManifest(_ manifest: HolidayManifest, etag: String?, now: Date = Date()) async {
        defaults.set(manifest.enabled, forKey: Self.manifestEnabledPrefsKey)
        await diskCache.saveManifest(manifest, etag: etag, now: now)
    }

    func loadLastKnownManifestEnabled() -> Bool {
        defaults.bool(forKey: Self.manifestEnabledPrefsKey)
    }

    func hasCachedSnapshot(for originCode: String) -> Bool {
        let url = HolidayDiskCache.snapshotURL(for: originCode, in: directoryURL)
        return FileManager.default.fileExists(atPath: url.path)
    }

    func loadSnapshot(for originCode: String, now: Date = Date()) async -> CachedHolidaySnapshot? {
        await diskCache.loadSnapshot(for: originCode, now: now)
    }

    func saveSnapshot(
        _ snapshot: HolidayOriginSnapshot,
        originCode: String,
        etag: String?,
        now: Date = Date()
    ) async {
        await diskCache.saveSnapshot(snapshot, originCode: originCode, etag: etag, now: now)
    }

    func loadSavedOriginCodes() -> Set<String>? {
        if let rawList = defaults.array(forKey: Self.originsPrefsKey) as? [String] {
            return parseSavedOriginList(rawList)
        }
        guard let legacy = loadSavedOriginCode() else { return nil }
        return legacy == HolidayCatalog.allOriginCode ? [] : [legacy]
    }

    func saveOriginCodes(_ codes: Set<String>) {
        let normalized = codes
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }
            .filter { $0 != HolidayCatalog.allOriginCode && APIClient.isValidHolidayOriginCode($0) }
        let ordered = Array(Set(normalized)).sorted()
        defaults.set(ordered, forKey: Self.originsPrefsKey)
        defaults.set(ordered.first ?? HolidayCatalog.allOriginCode, forKey: Self.originPrefsKey)
    }

    func clearSavedOriginCodes() {
        defaults.removeObject(forKey: Self.originsPrefsKey)
        defaults.removeObject(forKey: Self.originPrefsKey)
    }

    func loadSavedOriginCode() -> String? {
        guard let raw = defaults.string(forKey: Self.originPrefsKey)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased(),
              APIClient.isValidHolidayOriginCode(raw)
        else {
            return nil
        }
        return raw
    }

    func saveOriginCode(_ code: String) {
        let upper = code.uppercased()
        if upper == HolidayCatalog.allOriginCode {
            saveOriginCodes([])
            return
        }
        saveOriginCodes([upper])
    }

    func loadDateWindow(todayIso: String) -> HolidayDateWindow? {
        guard let payload = defaults.dictionary(forKey: Self.dateRangePrefsKey) as? [String: String],
              let fromIso = payload[Self.fromKey],
              HolidayISODate.parse(fromIso) != nil
        else {
            return nil
        }
        if let toIso = payload[Self.toKey] {
            return loadBoundedDateWindow(fromIso: fromIso, toIso: toIso, todayIso: todayIso)
        }
        guard fromIso >= todayIso else { return nil }
        return HolidayDateWindow(fromIso: fromIso, toIso: nil)
    }

    private func parseSavedOriginList(_ rawList: [String]) -> Set<String> {
        let upper = rawList.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }
        if upper.contains(HolidayCatalog.allOriginCode) { return [] }
        let valid = upper.filter { APIClient.isValidHolidayOriginCode($0) }
        return Set(valid)
    }

    private func loadBoundedDateWindow(fromIso: String, toIso: String, todayIso: String) -> HolidayDateWindow? {
        guard HolidayISODate.parse(toIso) != nil, toIso >= todayIso, toIso >= fromIso else {
            return nil
        }
        return HolidayDateWindow(fromIso: max(fromIso, todayIso), toIso: toIso)
    }

    func saveDateWindow(_ window: HolidayDateWindow?) {
        guard let window else {
            defaults.removeObject(forKey: Self.dateRangePrefsKey)
            return
        }
        var payload = [Self.fromKey: window.fromIso]
        if let toIso = window.toIso {
            payload[Self.toKey] = toIso
        }
        defaults.set(payload, forKey: Self.dateRangePrefsKey)
    }
}
