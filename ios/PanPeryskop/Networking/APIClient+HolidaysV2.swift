import Foundation

extension APIClient {
    static let defaultHolidaysV2BaseURL = "https://holidays-cdn.panperyskop.app"
    private static let holidaysV2EnvKey = "HOLIDAYS_CDN_BASE_URL"
    private static let holidaysV2InfoPlistKey = "HolidaysCDNBaseURL"
    private static let holidaysV2ManifestTimeout: TimeInterval = 8
    private static let holidaysV2PayloadTimeout: TimeInterval = 15

    static var holidaysV2BaseURL: String {
        resolvedHolidaysV2BaseURL()
    }

    static var holidaysV2HTTP: HTTPClient {
        HTTPClient(baseURL: holidaysV2BaseURL, session: .shared)
    }

    static func resolvedHolidaysV2BaseURL(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        infoDictionary: [String: Any]? = Bundle.main.infoDictionary
    ) -> String {
        if let envValue = normalizedBaseURL(environment[holidaysV2EnvKey]) {
            return envValue
        }
        if let plistValue = normalizedBaseURL(infoDictionary?[holidaysV2InfoPlistKey] as? String) {
            return plistValue
        }
        return defaultHolidaysV2BaseURL
    }

    static func fetchHolidaysV2Manifest(
        ifNoneMatch: String? = nil,
        ignoreLocalCache: Bool = false,
        using client: HTTPClient = holidaysV2HTTP
    ) async throws -> (manifest: HolidayV2Manifest?, rawData: Data?, etag: String?) {
        let result = try await client.getPublicData(
            "/manifest.json",
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysV2ManifestTimeout,
            ignoreLocalCache: ignoreLocalCache
        )
        guard let data = result.data else {
            return (manifest: nil, rawData: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayV2Manifest.self, from: data)
        guard decoded.v == 2 else { throw APIError.invalidResponse }
        return (manifest: decoded, rawData: data, etag: result.etag)
    }

    static func fetchHolidaysV2Catalog(
        path: String,
        ifNoneMatch: String? = nil,
        using client: HTTPClient = holidaysV2HTTP
    ) async throws -> (catalog: HolidayV2Catalog?, rawData: Data?, etag: String?) {
        let normalizedPath = try validatedV2Path(path)
        let result = try await client.getPublicData(
            normalizedPath,
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysV2PayloadTimeout
        )
        guard let data = result.data else {
            return (catalog: nil, rawData: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayV2Catalog.self, from: data)
        guard decoded.v == 2 else { throw APIError.invalidResponse }
        return (catalog: decoded, rawData: data, etag: result.etag)
    }

    static func fetchHolidaysV2BrowseShard(
        origin: String,
        gen: String,
        path: String? = nil,
        ifNoneMatch: String? = nil,
        using client: HTTPClient = holidaysV2HTTP
    ) async throws -> (shard: HolidayV2BrowseShard?, rawData: Data?, etag: String?) {
        let resolvedPath = try resolveV2OriginResourcePath(
            explicitPath: path,
            section: "browse",
            origin: origin,
            gen: gen
        )
        let result = try await client.getPublicData(
            resolvedPath,
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysV2PayloadTimeout
        )
        guard let data = result.data else {
            return (shard: nil, rawData: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: data)
        guard decoded.v == 2 else { throw APIError.invalidResponse }
        return (shard: decoded, rawData: data, etag: result.etag)
    }

    static func fetchHolidaysV2CalendarShard(
        origin: String,
        gen: String,
        path: String? = nil,
        ifNoneMatch: String? = nil,
        using client: HTTPClient = holidaysV2HTTP
    ) async throws -> (shard: HolidayV2CalendarShard?, rawData: Data?, etag: String?) {
        let resolvedPath = try resolveV2OriginResourcePath(
            explicitPath: path,
            section: "calendar",
            origin: origin,
            gen: gen
        )
        let result = try await client.getPublicData(
            resolvedPath,
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysV2PayloadTimeout
        )
        guard let data = result.data else {
            return (shard: nil, rawData: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayV2CalendarShard.self, from: data)
        guard decoded.v == 2 else { throw APIError.invalidResponse }
        return (shard: decoded, rawData: data, etag: result.etag)
    }

    static func fetchHolidaysV2TermsShard(
        origin: String,
        key: String,
        gen: String,
        ifNoneMatch: String? = nil,
        using client: HTTPClient = holidaysV2HTTP
    ) async throws -> (shard: HolidayV2TermsShard?, rawData: Data?, etag: String?) {
        let code = origin.uppercased()
        guard isValidHolidayOriginCode(code),
              isValidV2ShardKey(key),
              isValidV2Token(gen)
        else {
            throw APIError.invalidResponse
        }
        let path = "/v2/terms/\(code)/\(key).\(gen).json"
        let result = try await client.getPublicData(
            path,
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysV2PayloadTimeout
        )
        guard let data = result.data else {
            return (shard: nil, rawData: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayV2TermsShard.self, from: data)
        guard decoded.v == 2 else { throw APIError.invalidResponse }
        return (shard: decoded, rawData: data, etag: result.etag)
    }

    private static func resolveV2OriginResourcePath(
        explicitPath: String?,
        section: String,
        origin: String,
        gen: String
    ) throws -> String {
        if let explicitPath, !explicitPath.isEmpty {
            return try validatedV2Path(explicitPath)
        }
        let code = origin.uppercased()
        guard isValidHolidayOriginCode(code), isValidV2Token(gen) else {
            throw APIError.invalidResponse
        }
        return "/v2/\(section)/\(code).\(gen).json"
    }

    private static func validatedV2Path(_ raw: String) throws -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed.hasPrefix("/") ? trimmed : "/\(trimmed)"
        guard normalized.hasPrefix("/v2/"),
              !normalized.contains(".."),
              !normalized.contains("?"),
              !normalized.contains("#"),
              normalized.unicodeScalars.allSatisfy(isSafeV2PathScalar)
        else {
            throw APIError.invalidResponse
        }
        return normalized
    }

    private static func isValidV2Token(_ token: String) -> Bool {
        guard !token.isEmpty, token.count <= 64, !token.contains("..") else { return false }
        return token.unicodeScalars.allSatisfy(isSafeV2TokenScalar)
    }

    private static func isValidV2ShardKey(_ key: String) -> Bool {
        if key.count == 7 {
            return isYearMonthPrefix(key)
        }
        guard key.count == 10 else { return false }
        let prefix = String(key.prefix(7))
        let suffix = String(key.suffix(3))
        return isYearMonthPrefix(prefix) && (suffix == "-d1" || suffix == "-d2" || suffix == "-d3")
    }

    private static func isYearMonthPrefix(_ value: String) -> Bool {
        let parts = value.split(separator: "-")
        guard parts.count == 2,
              parts[0].count == 4,
              parts[1].count == 2,
              let year = Int(parts[0]),
              let month = Int(parts[1])
        else {
            return false
        }
        return (2000...2100).contains(year) && (1...12).contains(month)
    }

    private static func isSafeV2PathScalar(_ scalar: UnicodeScalar) -> Bool {
        isSafeV2TokenScalar(scalar) || scalar.value == 47
    }

    private static func isSafeV2TokenScalar(_ scalar: UnicodeScalar) -> Bool {
        let v = scalar.value
        let isAlphaNum = (65...90).contains(v) || (97...122).contains(v) || (48...57).contains(v)
        return isAlphaNum || v == 45 || v == 46 || v == 95
    }

    private static func normalizedBaseURL(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty,
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              let host = components.host,
              !host.isEmpty
        else {
            return nil
        }
        return trimmed
    }
}
