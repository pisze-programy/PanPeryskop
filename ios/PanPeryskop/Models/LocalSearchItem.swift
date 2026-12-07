import Foundation

struct LocalSearchItem: Codable, Sendable, Identifiable, Hashable {
    let id: String
    let ds: String
    let d: String
    let tm: [String]
    let tg: [String]
    let s: String?
    let th: String?
    let so: Int
    let rk: Double
    let fl: Int
    let sc: Int
    let fs: Double?
    let lu: String?
    let ar: String?

    private static let seededDayHourWarsaw = 6
    private static let showtimeGraceSeconds: TimeInterval = AppConstants.secondsPerHour
    private static let hexDigits: [UInt8] = Array("0123456789abcdef".utf8)

    private enum CodingKeys: String, CodingKey {
        case id, ds, d, tm, tg, s, th, so, rk, fl, sc, fs, lu, ar
    }

    init(
        id: String,
        ds: String,
        d: String,
        tm: [String] = [],
        tg: [String] = [],
        s: String? = nil,
        th: String? = nil,
        so: Int = 0,
        rk: Double = 0,
        fl: Int = 0,
        sc: Int = 1,
        fs: Double? = nil,
        lu: String? = nil,
        ar: String? = nil
    ) {
        self.id = id
        self.ds = ds
        self.d = d
        self.tm = tm
        self.tg = tg
        self.s = s
        self.th = th
        self.so = so
        self.rk = rk
        self.fl = fl
        self.sc = sc
        self.fs = fs
        self.lu = lu
        self.ar = ar
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        ds = try container.decode(String.self, forKey: .ds)
        d = try container.decode(String.self, forKey: .d)
        tm = try container.decodeIfPresent([String].self, forKey: .tm) ?? []
        tg = try container.decodeIfPresent([String].self, forKey: .tg) ?? []
        s = try container.decodeIfPresent(String.self, forKey: .s)
        th = try container.decodeIfPresent(String.self, forKey: .th)
        so = Self.decodeSoldOutFlag(from: container)
        rk = try container.decodeIfPresent(Double.self, forKey: .rk) ?? 0
        fl = try container.decodeIfPresent(Int.self, forKey: .fl) ?? 0
        sc = max(1, try container.decodeIfPresent(Int.self, forKey: .sc) ?? 1)
        fs = try container.decodeIfPresent(Double.self, forKey: .fs)
        lu = try container.decodeIfPresent(String.self, forKey: .lu)
        ar = try container.decodeIfPresent(String.self, forKey: .ar)
    }

    var isSoldOut: Bool { so != 0 }

    // Search index ships first_seen_at in Unix seconds, while Post uses milliseconds.
    var firstSeenAtMs: Double? {
        guard let fs, fs.isFinite, fs > 0 else { return nil }
        return fs * 1000
    }

    func toPreviewPost(baseURL: URL, todayIso: String? = nil, now: Date = Date()) -> Post {
        let activeTimes = todayIso.map { liveShowtimes(todayIso: $0, now: now) } ?? tm
        let firstSeenMs = firstSeenAtMs
        let badge = EventSignalBadge.resolve(
            badges: nil,
            rankScore: rk,
            signalFlags: fl,
            sourcesCount: sc,
            firstSeenAtMs: firstSeenMs,
            isSoldOut: isSoldOut,
            source: s,
            now: now
        )
        return Post(
            id: id,
            user_id: "search-index",
            type: .photo,
            lat: 0,
            lng: 0,
            description: ds,
            media_key: nil,
            thumb_key: nil,
            created_at: Self.warsawDayTimestampMs(d),
            likes_count: 0,
            views_count: 0,
            shares_count: 0,
            dislikes_count: 0,
            grid_cell_id: nil,
            liked: false,
            disliked: false,
            watched: false,
            author_name: s ?? "",
            media_url: nil,
            thumb_url: Self.resolvedThumbnailString(th, baseURL: baseURL),
            author_avatar_url: nil,
            is_sponsored: false,
            category: AppConstants.categoryEvents,
            link_url: nil,
            is_sold_out: isSoldOut,
            showtimes: activeTimes.isEmpty ? nil : activeTimes,
            showtime_booking: nil,
            travelPin: nil,
            tags: tg.isEmpty ? nil : tg,
            distinction: nil,
            source: s,
            meta: Self.encodedVenueMeta(lu),
            rankScore: rk,
            signalFlags: fl,
            badges: badge.map { [$0.rawValue] } ?? [],
            sourcesCount: sc,
            firstSeenAt: firstSeenMs
        )
    }

    func liveShowtimes(todayIso: String, now: Date = Date()) -> [String] {
        Self.liveShowtimes(tm, on: d, todayIso: todayIso, now: now)
    }

    func isLive(todayIso: String, now: Date) -> Bool {
        if d > todayIso { return true }
        if d < todayIso { return false }
        guard !tm.isEmpty else { return true }
        return tm.contains { Self.isShowtimeLive($0, on: d, now: now) }
    }

    static func liveShowtimes(
        _ showtimes: [String],
        on eventDayIso: String,
        todayIso: String,
        now: Date = Date()
    ) -> [String] {
        guard eventDayIso == todayIso, !showtimes.isEmpty else { return showtimes }
        return showtimes.filter { isShowtimeLive($0, on: eventDayIso, now: now) }
    }

    private static func decodeSoldOutFlag(from container: KeyedDecodingContainer<CodingKeys>) -> Int {
        if let intValue = try? container.decodeIfPresent(Int.self, forKey: .so) {
            return intValue
        }
        if let boolValue = try? container.decodeIfPresent(Bool.self, forKey: .so) {
            return boolValue ? 1 : 0
        }
        return 0
    }

    static func resolvedThumbnailURL(_ raw: String?, baseURL: URL) -> URL? {
        guard let string = resolvedThumbnailString(raw, baseURL: baseURL) else { return nil }
        return URL(string: string)
    }

    static func resolvedThumbnailString(_ raw: String?, baseURL: URL) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            return trimmed
        }
        return URL(string: trimmed, relativeTo: baseURL)?.absoluteString
    }

    private static func encodedVenueMeta(_ venue: String?) -> String? {
        guard let venue else { return nil }
        let trimmed = DiscoveryFeedPlanner.trimWhitespace(venue)
        guard !trimmed.isEmpty else { return nil }
        return #"{"venue":""# + escapeJSONString(trimmed) + #""}"#
    }

    private static func escapeJSONString(_ value: Substring) -> String {
        guard value.utf8.contains(where: needsJSONEscape) else {
            return String(value)
        }
        var bytes: [UInt8] = []
        bytes.reserveCapacity(value.utf8.count + 8)
        for byte in value.utf8 {
            appendJSONEscapedByte(byte, into: &bytes)
        }
        return String(decoding: bytes, as: UTF8.self)
    }

    @inline(__always)
    private static func needsJSONEscape(_ byte: UInt8) -> Bool {
        byte < 0x20 || byte == 0x22 || byte == 0x5C
    }

    @inline(__always)
    private static func appendJSONEscapedByte(_ byte: UInt8, into output: inout [UInt8]) {
        switch byte {
        case 0x22: output.append(contentsOf: [0x5C, 0x22])
        case 0x5C: output.append(contentsOf: [0x5C, 0x5C])
        case 0x08: output.append(contentsOf: [0x5C, 0x62])
        case 0x0C: output.append(contentsOf: [0x5C, 0x66])
        case 0x0A: output.append(contentsOf: [0x5C, 0x6E])
        case 0x0D: output.append(contentsOf: [0x5C, 0x72])
        case 0x09: output.append(contentsOf: [0x5C, 0x74])
        case 0x00..<0x20: appendControlHexEscape(byte, into: &output)
        default: output.append(byte)
        }
    }

    @inline(__always)
    private static func appendControlHexEscape(_ byte: UInt8, into output: inout [UInt8]) {
        let high = hexDigits[Int(byte >> 4)]
        let low = hexDigits[Int(byte & 0x0F)]
        output.append(contentsOf: [0x5C, 0x75, 0x30, 0x30, high, low])
    }

    // Seeded events use 06:00 Warsaw time so day grouping stays stable across DST transitions.
    private static func warsawDayTimestampMs(_ isoDay: String) -> Int64 {
        guard let date = warsawDate(day: isoDay, hour: seededDayHourWarsaw, minute: 0) else { return 0 }
        return Int64(date.timeIntervalSince1970 * 1000)
    }

    private static func isShowtimeLive(_ time: String, on isoDay: String, now: Date) -> Bool {
        if time == AppConstants.unknownTime { return true }
        guard let parsed = parseHourMinute(time) else { return false }
        guard let start = warsawDate(day: isoDay, hour: parsed.hour, minute: parsed.minute) else { return false }
        return start.addingTimeInterval(showtimeGraceSeconds) > now
    }

    private static func parseHourMinute(_ raw: String) -> (hour: Int, minute: Int)? {
        let parts = raw.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, let hour = Int(parts[0]), let minute = Int(parts[1]) else { return nil }
        guard (0...23).contains(hour), (0...59).contains(minute) else { return nil }
        return (hour, minute)
    }

    private static func warsawDate(day isoDay: String, hour: Int, minute: Int) -> Date? {
        let parts = isoDay.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2])
        else { return nil }
        var components = DateComponents()
        components.calendar = AppConstants.warsawCalendar
        components.timeZone = AppConstants.warsawTimeZone
        components.year = year
        components.month = month
        components.day = day
        components.hour = hour
        components.minute = minute
        components.second = 0
        return AppConstants.warsawCalendar.date(from: components)
    }
}

struct LocalSearchIndexResponse: Codable, Sendable {
    let city: String
    let v: Int
    let generatedAt: Int64
    let count: Int
    let items: [LocalSearchItem]
}

struct LocalHighlightsResponse: Codable, Sendable {
    let city: String
    let featured: [Post]
    let newest: [Post]
    let generatedAt: Int64
}

struct LocalStoriesByIDsResponse: Codable, Sendable {
    let stories: [Post]
}
