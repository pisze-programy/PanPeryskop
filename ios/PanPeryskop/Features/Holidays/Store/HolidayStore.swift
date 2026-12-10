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

@MainActor
final class HolidayStore {
    static let shared = HolidayStore()

    private let directoryURL: URL
    private let defaultsSuiteName: String?

    static let originPrefsKey = "holidays.origin"
    static let originsPrefsKey = "holidays.origins"
    static let dateRangePrefsKey = "holidays.dateRange"
    static let manifestEnabledPrefsKey = "holidays.manifestEnabled"

    private static let fromKey = "from"
    private static let toKey = "to"

    init(directoryURL: URL? = nil, defaultsSuiteName: String? = nil) {
        self.directoryURL = directoryURL ?? Self.defaultDirectoryURL()
        self.defaultsSuiteName = defaultsSuiteName
    }

    private var defaults: UserDefaults {
        guard let defaultsSuiteName, let suite = UserDefaults(suiteName: defaultsSuiteName) else {
            return .standard
        }
        return suite
    }

    func loadCachedManifest() -> CachedHolidayManifest? {
        readJSON(CachedHolidayManifest.self, fileName: "manifest.json")
    }

    func saveManifest(_ manifest: HolidayManifest, etag: String?, now: Date = Date()) {
        let entry = CachedHolidayManifest(manifest: manifest, etag: etag, savedAt: now)
        writeJSON(entry, fileName: "manifest.json")
        defaults.set(manifest.enabled, forKey: Self.manifestEnabledPrefsKey)
    }

    func loadLastKnownManifestEnabled() -> Bool {
        guard defaults.bool(forKey: Self.manifestEnabledPrefsKey),
              let cached = loadCachedManifest()
        else {
            return false
        }
        return cached.manifest.enabled
    }

    func hasCachedSnapshot(for originCode: String) -> Bool {
        let url = directoryURL.appendingPathComponent(snapshotFileName(for: originCode))
        return FileManager.default.fileExists(atPath: url.path)
    }

    func loadSnapshot(for originCode: String) -> CachedHolidaySnapshot? {
        readJSON(CachedHolidaySnapshot.self, fileName: snapshotFileName(for: originCode))
    }

    func saveSnapshot(_ snapshot: HolidayOriginSnapshot, originCode: String, etag: String?, now: Date = Date()) {
        let entry = CachedHolidaySnapshot(snapshot: snapshot, etag: etag, savedAt: now)
        writeJSON(entry, fileName: snapshotFileName(for: originCode))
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

    private func snapshotFileName(for originCode: String) -> String {
        let safe = originCode.uppercased().filter { $0.isLetter || $0.isNumber }
        return "origin_\(safe.isEmpty ? HolidayCatalog.allOriginCode : safe).json"
    }

    private func readJSON<T: Decodable>(_ type: T.Type, fileName: String) -> T? {
        let url = directoryURL.appendingPathComponent(fileName)
        guard let data = try? Data(contentsOf: url) else { return nil }
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
    }

    private func writeJSON<T: Encodable>(_ value: T, fileName: String) {
        let manager = FileManager.default
        try? manager.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(value) else { return }
        let url = directoryURL.appendingPathComponent(fileName)
        try? data.write(to: url, options: [.atomic])
    }

    private static func defaultDirectoryURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base
            .appendingPathComponent("PanPeryskop", isDirectory: true)
            .appendingPathComponent("holidays", isDirectory: true)
    }
}
