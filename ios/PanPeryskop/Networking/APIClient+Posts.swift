import Foundation

struct TagCountItem: Codable, Equatable {
    let tag: String
    let count: Int
}

struct TagCountsResponse: Codable, Equatable {
    let total: Int
    let counts: [TagCountItem]
}

struct StoriesFeedPage: Codable, Equatable {
    let stories: [Post]
    let nextCursor: String?
    let hasMore: Bool

    init(stories: [Post], nextCursor: String? = nil, hasMore: Bool = false) {
        self.stories = stories
        self.nextCursor = nextCursor
        self.hasMore = hasMore
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        stories = try container.decode([Post].self, forKey: .stories)
        nextCursor = try container.decodeIfPresent(String.self, forKey: .nextCursor)
        hasMore = try container.decodeIfPresent(Bool.self, forKey: .hasMore) ?? false
    }

    private enum CodingKeys: String, CodingKey {
        case stories
        case nextCursor = "next_cursor"
        case hasMore = "has_more"
    }
}

struct AvailableStoryDay: Codable, Equatable {
    let day: String
    let count: Int
}

struct AvailableStoryDaysResponse: Codable, Equatable {
    let days: [AvailableStoryDay]
}

private struct PostLikeResponse: Decodable {
    let liked: Bool
}

private struct PostDislikeResponse: Decodable {
    let disliked: Bool
}

extension APIClient {
    static func getTags() async throws -> TagsResponse {
        try await get("/stories/tags")
    }

    static func getTagCounts(
        city: String,
        day: String? = nil,
        from: String? = nil,
        to: String? = nil
    ) async throws -> TagCountsResponse {
        var params = ["city": city]
        if let day { params["day"] = day }
        if let from { params["from"] = from }
        if let to { params["to"] = to }
        return try await get("/stories/tag-counts", params: params)
    }

    static func getStories(
        bbox: MapBBox,
        day: String? = nil,
        category: String? = AppConstants.categoryEvents,
        tags: String? = nil,
        limit: Int = AppConstants.apiLimit
    ) async throws -> PostListResponse {
        var params = [
            "sw_lat": String(bbox.swLat),
            "sw_lng": String(bbox.swLng),
            "ne_lat": String(bbox.neLat),
            "ne_lng": String(bbox.neLng),
            "limit": String(limit),
        ]
        if let category { params["category"] = category }
        if let day { params["day"] = day }
        if let tags, !tags.isEmpty { params["tags"] = tags }
        return try await get("/stories", params: params)
    }

    static func getStoriesFeed(
        city: String,
        fromDay: String,
        toDay: String,
        tags: String? = nil,
        cursor: String? = nil,
        limit: Int = 60
    ) async throws -> StoriesFeedPage {
        var params = [
            "city": city,
            "from": fromDay,
            "to": toDay,
            "limit": String(limit),
        ]
        if let tags, !tags.isEmpty { params["tags"] = tags }
        if let cursor, !cursor.isEmpty { params["cursor"] = cursor }
        return try await get("/stories", params: params)
    }

    static func getAvailableStoryDays(
        city: String,
        fromDay: String,
        toDay: String,
        tags: String? = nil
    ) async throws -> [String: Int] {
        var params = [
            "city": city,
            "from": fromDay,
            "to": toDay,
        ]
        if let tags, !tags.isEmpty { params["tags"] = tags }
        let response: AvailableStoryDaysResponse = try await get("/stories/calendar", params: params)
        return Dictionary(response.days.map { ($0.day, $0.count) }, uniquingKeysWith: { _, latest in latest })
    }

    static func getPost(id: String) async throws -> Post {
        try await get("/posts/\(id)")
    }

    static func markPostWatched(id: String) async throws {
        try await postEmpty("/actions/\(id)/watched")
    }

    static func togglePostLike(id: String) async throws -> Bool {
        let response: PostLikeResponse = try await postEmptyBody("/actions/\(id)/like")
        return response.liked
    }

    static func togglePostDislike(id: String) async throws -> Bool {
        let response: PostDislikeResponse = try await postEmptyBody("/actions/\(id)/dislike")
        return response.disliked
    }

    static func sharePost(id: String) async throws {
        try await postEmpty("/actions/\(id)/share")
    }
}
