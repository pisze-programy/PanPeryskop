import Foundation

@MainActor
final class HolidayStore {
    static let shared = HolidayStore()

    let diskCache: HolidayDiskCache
    private let defaultsSuiteName: String?

    static let originPrefsKey = "holidays.origin"
    static let originsPrefsKey = "holidays.origins"
    static let dateRangePrefsKey = "holidays.dateRange"
    static let travelersPrefsKey = "holidays.travelers"
    static let manifestEnabledPrefsKey = "holidays.manifestEnabled"
    static let cachedOriginsPrefsKey = "holidays.cachedOrigins"
    static let pl15PresetMigratedPrefsKey = "holidays.pl15PresetMigrated"

    private static let fromKey = "from"
    private static let toKey = "to"
    private static let adultsKey = "adults"
    private static let childrenKey = "children"
    private static let legacyPolandPresetCodes: Set<String> = Set(
        HolidayCatalog.defaultAirports
            .filter { $0.country.uppercased() == "PL" }
            .map(\.code)
    )

    init(
        directoryURL: URL? = nil,
        defaultsSuiteName: String? = nil,
        maxCacheBytes: Int = HolidayDiskCache.defaultMaxBytes,
        cacheTTLSeconds: TimeInterval = HolidayDiskCache.defaultTTLSeconds
    ) {
        self.diskCache = HolidayDiskCache(
            directoryURL: directoryURL,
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
        await syncCachedOriginsIndex()
    }

    func saveManifestEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: Self.manifestEnabledPrefsKey)
    }

    func refreshCachedOriginsIndex() async {
        await syncCachedOriginsIndex()
    }

    func loadLastKnownManifestEnabled() -> Bool {
        defaults.bool(forKey: Self.manifestEnabledPrefsKey)
    }

    func hasCachedSnapshot(for originCode: String) -> Bool {
        cachedOriginsIndex().contains(HolidayDiskCache.normalizedOriginCode(originCode))
    }

    func loadSnapshot(for originCode: String, now: Date = Date()) async -> CachedHolidaySnapshot? {
        let loaded = await diskCache.loadSnapshot(for: originCode, now: now)
        if loaded == nil {
            removeOriginFromCachedIndex(originCode)
        }
        return loaded
    }

    func saveSnapshot(
        _ snapshot: HolidayOriginSnapshot,
        originCode: String,
        etag: String?,
        now: Date = Date()
    ) async {
        await diskCache.saveSnapshot(snapshot, originCode: originCode, etag: etag, now: now)
        await syncCachedOriginsIndex()
    }

    private func cachedOriginsIndex() -> Set<String> {
        guard let stored = defaults.array(forKey: Self.cachedOriginsPrefsKey) as? [String] else {
            return []
        }
        return Set(stored)
    }

    private func syncCachedOriginsIndex() async {
        let fileNames = await diskCache.cachedFileNames()
        let origins = fileNames.compactMap(HolidayDiskCache.originCode(fromSnapshotFileName:)).sorted()
        defaults.set(origins, forKey: Self.cachedOriginsPrefsKey)
    }

    private func removeOriginFromCachedIndex(_ originCode: String) {
        let key = HolidayDiskCache.normalizedOriginCode(originCode)
        var current = cachedOriginsIndex()
        guard current.remove(key) != nil else { return }
        defaults.set(Array(current).sorted(), forKey: Self.cachedOriginsPrefsKey)
    }

    func loadSavedOriginCodes() -> Set<String>? {
        if let rawList = defaults.array(forKey: Self.originsPrefsKey) as? [String] {
            return migrateOrParseSavedOriginList(rawList)
        }
        guard let legacy = loadSavedOriginCode() else { return nil }
        if legacy == HolidayCatalog.polandOriginCode {
            saveOriginCodes([])
            return []
        }
        return legacy == HolidayCatalog.allOriginCode ? [] : [legacy]
    }

    func saveOriginCodes(_ codes: Set<String>) {
        let normalized = HolidayCatalog.normalizedOriginSelection(codes)
        if normalized == Self.legacyPolandPresetCodes {
            defaults.set(true, forKey: Self.pl15PresetMigratedPrefsKey)
        }
        let ordered = Array(normalized).sorted()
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
        let upper = code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if HolidayCatalog.isAggregateOriginCode(upper) {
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
        guard fromIso >= todayIso else {
            clearSavedDateWindow()
            return nil
        }
        return HolidayDateWindow(fromIso: fromIso, toIso: nil)
    }

    private func migrateOrParseSavedOriginList(_ rawList: [String]) -> Set<String> {
        let upper = rawList.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }
        if upper.contains(HolidayCatalog.polandOriginCode) {
            saveOriginCodes([])
            return []
        }
        if upper.contains(HolidayCatalog.allOriginCode) {
            return []
        }
        let normalized = HolidayCatalog.normalizedOriginSelection(Set(upper))
        if shouldMigrateLegacyPolandPreset(normalized) {
            defaults.set(true, forKey: Self.pl15PresetMigratedPrefsKey)
            saveOriginCodes([])
            return []
        }
        if loadSavedOriginCode() == HolidayCatalog.polandOriginCode {
            saveOriginCodes(normalized)
        }
        return normalized
    }

    private func shouldMigrateLegacyPolandPreset(_ normalized: Set<String>) -> Bool {
        normalized == Self.legacyPolandPresetCodes
            && !defaults.bool(forKey: Self.pl15PresetMigratedPrefsKey)
    }

    private func loadBoundedDateWindow(fromIso: String, toIso: String, todayIso: String) -> HolidayDateWindow? {
        guard HolidayISODate.parse(toIso) != nil, toIso >= todayIso, toIso >= fromIso else {
            clearSavedDateWindow()
            return nil
        }
        let clampedFrom = max(fromIso, todayIso)
        if fromIso < toIso && clampedFrom >= toIso {
            clearSavedDateWindow()
            return nil
        }
        return HolidayDateWindow(fromIso: clampedFrom, toIso: toIso)
    }

    private func clearSavedDateWindow() {
        defaults.removeObject(forKey: Self.dateRangePrefsKey)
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

    func loadTravelers() -> HolidayTravelers {
        guard let payload = defaults.dictionary(forKey: Self.travelersPrefsKey),
              let adults = payload[Self.adultsKey] as? Int,
              let children = payload[Self.childrenKey] as? Int
        else {
            return .default
        }
        return HolidayTravelers(adults: adults, children: children)
    }

    func saveTravelers(_ travelers: HolidayTravelers) {
        guard !travelers.isDefault else {
            defaults.removeObject(forKey: Self.travelersPrefsKey)
            return
        }
        defaults.set(
            [Self.adultsKey: travelers.adults, Self.childrenKey: travelers.children],
            forKey: Self.travelersPrefsKey
        )
    }
}
