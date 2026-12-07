import Foundation
import CoreLocation

struct Post: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let user_id: String
    let type: MediaType
    let lat: Double
    let lng: Double
    let description: String
    let media_key: String?
    let thumb_key: String?
    let created_at: Int64
    let likes_count: Int
    let views_count: Int
    let shares_count: Int
    let dislikes_count: Int
    let grid_cell_id: String?
    let liked: Bool
    let disliked: Bool
    let watched: Bool
    let author_name: String
    let media_url: String?
    let thumb_url: String?
    let author_avatar_url: String?
    let is_sponsored: Bool?
    let category: String?
    let link_url: String?
    let is_sold_out: Bool?
    let showtimes: [String]?
    var showtime_booking: [ShowtimeBooking]? = nil
    /// Pin look for a travel event (team-colour gradient or run distance colour).
    var travelPin: TravelPinStyle? = nil

    /// Canonical event tags (ids from the /stories/tags catalog) — empty for untagged posts.
    let tags: [String]?
    /// Curated restaurant distinction: "1*" | "2*" | "3*" | "bib". Nil otherwise.
    let distinction: String?
    /// Seed source (external_id prefix: 'kupbilecik', 'going', …). Nil for user posts.
    let source: String?
    let meta: String?
    let rankScore: Double?
    let signalFlags: Int?
    let badges: [String]?
    let sourcesCount: Int?
    let firstSeenAt: Double?

    private enum CodingKeys: String, CodingKey {
        case id
        case user_id
        case type
        case lat
        case lng
        case description
        case media_key
        case thumb_key
        case created_at
        case likes_count
        case views_count
        case shares_count
        case dislikes_count
        case grid_cell_id
        case liked
        case disliked
        case watched
        case author_name
        case media_url
        case thumb_url
        case author_avatar_url
        case is_sponsored
        case category
        case link_url
        case is_sold_out
        case showtimes
        case showtime_booking
        case travelPin
        case tags
        case distinction
        case source
        case meta
        case rankScore = "rank_score"
        case signalFlags = "signal_flags"
        case badges
        case sourcesCount = "sources_count"
        case firstSeenAt = "first_seen_at"
    }

    init(
        id: String,
        user_id: String,
        type: MediaType,
        lat: Double,
        lng: Double,
        description: String,
        media_key: String?,
        thumb_key: String?,
        created_at: Int64,
        likes_count: Int,
        views_count: Int,
        shares_count: Int,
        dislikes_count: Int,
        grid_cell_id: String?,
        liked: Bool,
        disliked: Bool,
        watched: Bool,
        author_name: String,
        media_url: String?,
        thumb_url: String?,
        author_avatar_url: String?,
        is_sponsored: Bool?,
        category: String?,
        link_url: String?,
        is_sold_out: Bool?,
        showtimes: [String]?,
        showtime_booking: [ShowtimeBooking]? = nil,
        travelPin: TravelPinStyle? = nil,
        tags: [String]?,
        distinction: String?,
        source: String?,
        meta: String?,
        rankScore: Double? = nil,
        signalFlags: Int? = nil,
        badges: [String]? = nil,
        sourcesCount: Int? = nil,
        firstSeenAt: Double? = nil
    ) {
        self.id = id
        self.user_id = user_id
        self.type = type
        self.lat = lat
        self.lng = lng
        self.description = description
        self.media_key = media_key
        self.thumb_key = thumb_key
        self.created_at = created_at
        self.likes_count = likes_count
        self.views_count = views_count
        self.shares_count = shares_count
        self.dislikes_count = dislikes_count
        self.grid_cell_id = grid_cell_id
        self.liked = liked
        self.disliked = disliked
        self.watched = watched
        self.author_name = author_name
        self.media_url = media_url
        self.thumb_url = thumb_url
        self.author_avatar_url = author_avatar_url
        self.is_sponsored = is_sponsored
        self.category = category
        self.link_url = link_url
        self.is_sold_out = is_sold_out
        self.showtimes = showtimes
        self.showtime_booking = showtime_booking
        self.travelPin = travelPin
        self.tags = tags
        self.distinction = distinction
        self.source = source
        self.meta = meta
        self.rankScore = rankScore
        self.signalFlags = signalFlags
        self.badges = badges
        self.sourcesCount = sourcesCount
        self.firstSeenAt = firstSeenAt
    }

    var primarySignalBadge: EventSignalBadge? {
        primarySignalBadge(at: Date())
    }

    func primarySignalBadge(at now: Date) -> EventSignalBadge? {
        EventSignalBadge.resolve(
            badges: badges,
            rankScore: rankScore,
            signalFlags: signalFlags,
            sourcesCount: sourcesCount,
            firstSeenAtMs: firstSeenAt,
            isSoldOut: is_sold_out == true,
            source: source,
            now: now
        )
    }

    private static let eventInfoRegex = try! NSRegularExpression(
        pattern: #"^(.+?):\s*(\d{1,2}):(\d{2}),\s*(.+)$"#
    )
    private static let eventInfoCache = ValueCache<EventInfo>(limit: 4096)
    private static let clubNightCache = ValueCache<ClubNightMeta?>(limit: 512)
    private static let clubNightDecoder = LockedJSONDecoder()

    var clubNight: ClubNightMeta? {
        guard let meta else { return nil }
        return Self.clubNightCache.value(for: meta) { Self.decodeClubNight(meta) }
    }

    private static func decodeClubNight(_ meta: String) -> ClubNightMeta? {
        guard let data = meta.data(using: .utf8) else { return nil }
        return clubNightDecoder.decode(ClubNightMeta.self, from: data)
    }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: lat, longitude: lng)
    }

    var isEvent: Bool { category == AppConstants.categoryEvents }

    /// A running event from maratonypolskie — it gets the run mask.
    var isRun: Bool { source == "maratonypolskie" }

    /// The story draws its own dark photo mask (club night, run, restaurant).
    var usesPhotoMask: Bool { clubNight != nil || isRun || isRestaurant }

    /// The run city, parsed from the venue ("Gdańsk (5 km)" → "Gdańsk").
    var runCity: String {
        guard let venue = eventInfo.venue else { return "" }
        guard let open = venue.lastIndex(of: "(") else { return venue.trimmingCharacters(in: .whitespaces) }
        return String(venue[venue.startIndex..<open]).trimmingCharacters(in: .whitespaces)
    }

    /// The run distance, parsed from the venue ("Gdańsk (5 km)" → "5 km").
    var runDistance: String? {
        guard let venue = eventInfo.venue, let open = venue.lastIndex(of: "("),
              let close = venue.lastIndex(of: ")"), open < close else { return nil }
        return String(venue[venue.index(after: open)..<close]).trimmingCharacters(in: .whitespaces)
    }

    var eventInfo: EventInfo {
        Self.eventInfoCache.value(for: description) { Self.parseEventInfo(description) }
    }

    private static func parseEventInfo(_ description: String) -> EventInfo {
        let ns = description as NSString
        let range = NSRange(location: 0, length: ns.length)
        guard let match = eventInfoRegex.firstMatch(in: description, range: range) else {
            return EventInfo(title: description, time: nil, venue: nil)
        }
        let title = ns.substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespaces)
        let hh = Int(ns.substring(with: match.range(at: 2))) ?? 0
        let mm = Int(ns.substring(with: match.range(at: 3))) ?? 0
        let venue = ns.substring(with: match.range(at: 4)).trimmingCharacters(in: .whitespaces)
        let time = String(format: "%02d:%02d", hh, mm)
        return EventInfo(
            title: title.isEmpty ? description : title,
            time: time == AppConstants.unknownTime ? nil : time,
            venue: venue.isEmpty ? nil : venue
        )
    }

    static let ttlMs: Int64 = AppConstants.postTTLMs

    /// Server-side visibility window: [created_at, created_at + 24h].
    func isExpired(at now: Date) -> Bool {
        created_at < Int64(now.timeIntervalSince1970 * 1000) - Self.ttlMs
    }

    var isExpired: Bool {
        isExpired(at: Date())
    }

    func isFutureDated(at now: Date) -> Bool {
        created_at > Int64(now.timeIntervalSince1970 * 1000)
    }

    var isFutureDated: Bool {
        isFutureDated(at: Date())
    }

    func isStillValid(at now: Date) -> Bool {
        !isExpired(at: now) && !isFutureDated(at: now)
    }

    var isStillValid: Bool {
        isStillValid(at: Date())
    }

    // Seeded events use 06:00 Warsaw created_at, so allow same-day posts from 00:00.
    func isValidForTodayMap(now: Date = Date(), todayIso: String? = nil) -> Bool {
        guard !isExpired(at: now) else { return false }
        if !isFutureDated(at: now) { return true }
        let targetIso = todayIso ?? AppConstants.isoDayFormatter.string(from: now)
        let postDate = Date(timeIntervalSince1970: TimeInterval(created_at) / 1000)
        return AppConstants.isoDayFormatter.string(from: postDate) == targetIso
    }

    var resolvedMediaURL: URL? {
        if let url = media_url { return URL(string: url) }
        if let key = media_key { return URL(string: "\(APIClient.baseURL)/media/\(key)") }
        return nil
    }

    /// Derive the server thumbnail key for posts created before thumbnails existed
    /// (`posts/{id}/media.ext` → `posts/{id}/thumb.jpg` — the backend always stores thumb.jpg).
    private var derivedThumbKey: String? {
        guard let key = media_key, let lastSlash = key.lastIndex(of: "/") else { return nil }
        return String(key[key.startIndex..<lastSlash]) + "/thumb.jpg"
    }

    var resolvedThumbURL: URL? {
        if let distinct = distinctThumbURL() { return distinct }
        if let key = thumb_key { return URL(string: "\(APIClient.baseURL)/media/\(key)") }
        if let key = derivedThumbKey { return URL(string: "\(APIClient.baseURL)/media/\(key)") }
        if type == .photo { return resolvedMediaURL }
        return nil
    }

    private func distinctThumbURL() -> URL? {
        guard let rawThumb = thumb_url else { return nil }
        if hasSameTrimmedRawURL(rawThumb, media_url) { return nil }
        guard let parsedThumb = URL(string: rawThumb) else { return nil }
        guard parsedThumb != resolvedMediaURL else { return nil }
        return parsedThumb
    }

    private func hasSameTrimmedRawURL(_ lhs: String, _ rhs: String?) -> Bool {
        guard let rhs else { return false }
        return DiscoveryFeedPlanner.trimWhitespace(lhs) == DiscoveryFeedPlanner.trimWhitespace(rhs)
    }

    var hasThumb: Bool {
        resolvedThumbURL != nil
    }

    /// Deep booking/link for a chosen showtime, composed on the fly from the
    /// provider-specific booking identity. `nil` when the post has no bookable
    /// sessions (callers fall back to `link_url`).
    func bookingURL(for time: String) -> URL? {
        guard let booking = showtime_booking?.first(where: { $0.time == time }) else { return nil }
        switch booking.kind {
        case "helios":
            guard
                let screen = booking.params["screen"],
                let cinema = booking.params["cinema"],
                let itemId = booking.params["itemId"],
                let itemSourceId = booking.params["itemSourceId"],
                let back = link_url
            else { return nil }
            var comps = URLComponents(string: "https://bilety.helios.pl/screen/\(screen)")
            comps?.queryItems = [
                URLQueryItem(name: "cinemaId", value: cinema),
                URLQueryItem(name: "backUrl", value: back),
                URLQueryItem(name: "item_id", value: itemId),
                URLQueryItem(name: "item_source_id", value: itemSourceId),
            ]
            return comps?.url
        case "cinemacity":
            guard let order = booking.params["order"], let cinema = booking.params["cinema"] else { return nil }
            return URL(string: "https://tickets.cinema-city.pl/order/\(order)?lang=pl&x-cinema=\(cinema)")
        case "multikino":
            guard
                let cinemaId = booking.params["cinemaId"],
                let filmId = booking.params["filmId"],
                let sessionId = booking.params["sessionId"]
            else { return nil }
            return URL(string: "https://www.multikino.pl/rezerwacja-biletow/podsumowanie/\(cinemaId)/\(filmId)/\(sessionId)")
        case "link":
            // Generic per-showtime page URL (ticket providers such as ebilet /
            // kupbilecik whose showtimes live on separate pages). Opened as-is —
            // the same allow-list rules as link_url apply.
            guard let url = booking.params["url"] else { return nil }
            return Self.normalizedWebURL(url)
        default:
            return nil
        }
    }

    /// Rebuild a copy with mutated engagement/flags — single source for the
    /// otherwise-triplicated field-by-field rebuilds in MapViewModel.
    func with(
        watched: Bool? = nil,
        liked: Bool? = nil,
        disliked: Bool? = nil,
        likesCount: Int? = nil,
        dislikesCount: Int? = nil
    ) -> Post {
        Post(
            id: id, user_id: user_id, type: type,
            lat: lat, lng: lng, description: description,
            media_key: media_key, thumb_key: thumb_key, created_at: created_at,
            likes_count: likesCount ?? likes_count,
            views_count: views_count, shares_count: shares_count,
            dislikes_count: dislikesCount ?? dislikes_count,
            grid_cell_id: grid_cell_id,
            liked: liked ?? self.liked, disliked: disliked ?? self.disliked, watched: watched ?? self.watched,
            author_name: author_name, media_url: media_url, thumb_url: thumb_url,
            author_avatar_url: author_avatar_url,
            is_sponsored: is_sponsored, category: category, link_url: link_url, is_sold_out: is_sold_out, showtimes: showtimes, showtime_booking: showtime_booking, travelPin: travelPin, tags: tags, distinction: distinction, source: source, meta: meta,
            rankScore: rankScore, signalFlags: signalFlags, badges: badges, sourcesCount: sourcesCount, firstSeenAt: firstSeenAt
        )
    }

    /// True for a curated Michelin restaurant (map "restauracje" tag).
    var isRestaurant: Bool { tags?.contains("restauracje") == true }

    /// Michelin star count 1–3. 0 for Bib Gourmand or a non-restaurant post.
    var restaurantStars: Int {
        guard isRestaurant else { return 0 }
        switch distinction {
        case "1*": return 1
        case "2*": return 2
        case "3*": return 3
        default: return 0
        }
    }

    /// Short distinction label for the card. Nil outside restaurants.
    var restaurantAwardLabel: String? {
        switch restaurantStars {
        case 1: return "1 gwiazdka"
        case 2: return "2 gwiazdki"
        case 3: return "3 gwiazdki"
        default: return distinction == "bib" ? "Wyróżnienie" : nil
        }
    }

    /// Restaurant fields parsed from the description ("Name — cuisine · address").
    var restaurantInfo: (name: String, cuisine: String, address: String) {
        let head = description.components(separatedBy: " — ")
        guard head.count == 2 else { return (description, "", "") }
        let tail = head[1].components(separatedBy: " · ")
        return (head[0], tail.first ?? "", tail.count > 1 ? tail[1] : "")
    }

    enum MediaType: String, Codable {
        case photo
    }

    private final class LockedJSONDecoder: @unchecked Sendable {
        private let lock = NSLock()
        private let decoder = JSONDecoder()

        func decode<T: Decodable>(_ type: T.Type, from data: Data) -> T? {
            lock.lock()
            defer { lock.unlock() }
            return try? decoder.decode(type, from: data)
        }
    }

    private final class ValueCache<Value: Sendable>: @unchecked Sendable {
        private struct Entry: Sendable {
            let value: Value
        }

        private let lock = NSLock()
        private let limit: Int
        private var entries: [String: Entry] = [:]
        private var order: [String] = []
        private var cursor = 0

        init(limit: Int = 1024) {
            self.limit = max(1, limit)
        }

        func value(for key: String, compute: () -> Value) -> Value {
            if let hit = cached(for: key) {
                return hit
            }
            let computed = compute()
            return insertIfAbsent(computed, for: key)
        }

        private func cached(for key: String) -> Value? {
            lock.lock()
            defer { lock.unlock() }
            return entries[key]?.value
        }

        private func insertIfAbsent(_ value: Value, for key: String) -> Value {
            lock.lock()
            defer { lock.unlock() }
            if let existing = entries[key] {
                return existing.value
            }
            evictSlotIfFull(replacingWith: key)
            entries[key] = Entry(value: value)
            return value
        }

        private func evictSlotIfFull(replacingWith key: String) {
            guard order.count >= limit else {
                order.append(key)
                return
            }
            let victim = order[cursor]
            entries.removeValue(forKey: victim)
            order[cursor] = key
            cursor = (cursor + 1) % limit
        }
    }
}

/// Per-showtime booking identity. Cinema kinds let the app compose a deep booking
/// URL; kind "link" carries a FINAL per-showtime page URL that is opened as-is.
/// The backend never stores final links except via the "link" kind's params.url.
struct ShowtimeBooking: Codable, Equatable {
    let time: String
    let kind: String
    let params: [String: String]
}

struct PostListResponse: Codable {
    let stories: [Post]
}

/// Canonical event tag offered by the map filter chips (backend order).
struct TagPill: Codable, Equatable, Identifiable {
    let id: String
    let label: String
}

struct TagsResponse: Codable {
    let tags: [TagPill]
}

struct EventInfo: Equatable {
    let title: String
    let time: String?
    let venue: String?
}


