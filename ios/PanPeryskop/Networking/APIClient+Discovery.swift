import Foundation

extension APIClient {
    private static let maxStoriesPerBatch = 30

    static func fetchHighlights(cityId: String) async throws -> LocalHighlightsResponse {
        try await fetchHighlights(cityId: cityId, using: http)
    }

    static func fetchHighlights(cityId: String, using client: HTTPClient) async throws -> LocalHighlightsResponse {
        try await client.getPublic("/stories/highlights", params: ["city": cityId])
    }

    static func fetchSearchIndex(
        cityId: String,
        ifNoneMatch: String? = nil
    ) async throws -> (response: LocalSearchIndexResponse?, etag: String?) {
        try await fetchSearchIndex(cityId: cityId, ifNoneMatch: ifNoneMatch, using: http)
    }

    static func fetchSearchIndex(
        cityId: String,
        ifNoneMatch: String? = nil,
        using client: HTTPClient
    ) async throws -> (response: LocalSearchIndexResponse?, etag: String?) {
        let result = try await client.getPublicData(
            "/stories/search-index",
            params: ["city": cityId],
            ifNoneMatch: ifNoneMatch
        )
        guard let data = result.data else {
            return (response: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(LocalSearchIndexResponse.self, from: data)
        return (response: decoded, etag: result.etag)
    }

    static func fetchStoriesByIDs(_ ids: [String]) async throws -> [Post] {
        try await fetchStoriesByIDs(ids, using: http)
    }

    static func fetchStoriesByIDs(_ ids: [String], using client: HTTPClient) async throws -> [Post] {
        let unique = deduplicatedIDs(ids)
        guard !unique.isEmpty else { return [] }
        var posts: [Post] = []
        for start in stride(from: 0, to: unique.count, by: maxStoriesPerBatch) {
            let end = min(start + maxStoriesPerBatch, unique.count)
            let batch = Array(unique[start..<end])
            let response: LocalStoriesByIDsResponse = try await client.getPublic(
                "/stories/by-ids",
                params: ["ids": batch.joined(separator: ",")]
            )
            posts.append(contentsOf: response.stories)
        }
        return posts
    }

    private static func deduplicatedIDs(_ ids: [String]) -> [String] {
        var seen: Set<String> = []
        var result: [String] = []
        for raw in ids {
            appendUniqueID(raw, seen: &seen, into: &result)
        }
        return result
    }

    private static func appendUniqueID(_ raw: String, seen: inout Set<String>, into result: inout [String]) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, seen.insert(trimmed).inserted else { return }
        result.append(trimmed)
    }
}
