import Foundation

extension APIClient {
    private static let holidaysTimeout: TimeInterval = 12

    static func fetchHolidaysManifest(
        ifNoneMatch: String? = nil,
        ignoreLocalCache: Bool = false,
        using client: HTTPClient = http
    ) async throws -> (manifest: HolidayManifest?, etag: String?) {
        let result = try await client.getPublicData(
            "/holidays/manifest",
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysTimeout,
            ignoreLocalCache: ignoreLocalCache
        )
        guard let data = result.data else {
            return (manifest: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayManifest.self, from: data)
        return (manifest: decoded, etag: result.etag)
    }

    static func isValidHolidayOriginCode(_ code: String) -> Bool {
        guard (2...4).contains(code.count) else { return false }
        return code.unicodeScalars.allSatisfy(isASCIIUpperOrDigit)
    }

    static func fetchHolidaysOriginSnapshot(
        originCode: String,
        gen: String? = nil,
        ifNoneMatch: String? = nil,
        using client: HTTPClient = http
    ) async throws -> (snapshot: HolidayOriginSnapshot?, etag: String?) {
        let code = originCode.uppercased()
        guard isValidHolidayOriginCode(code) else {
            throw APIError.invalidResponse
        }
        var params: [String: String] = [:]
        if let gen, !gen.isEmpty {
            params["gen"] = gen
        }
        let result = try await client.getPublicData(
            "/holidays/origins/\(code)",
            params: params,
            ifNoneMatch: ifNoneMatch,
            timeout: holidaysTimeout
        )
        guard let data = result.data else {
            return (snapshot: nil, etag: result.etag)
        }
        let decoded = try JSONDecoder().decode(HolidayOriginSnapshot.self, from: data)
        return (snapshot: decoded, etag: result.etag)
    }

    private static func isASCIIUpperOrDigit(_ scalar: UnicodeScalar) -> Bool {
        let value = scalar.value
        return (65...90).contains(value) || (48...57).contains(value)
    }
}
