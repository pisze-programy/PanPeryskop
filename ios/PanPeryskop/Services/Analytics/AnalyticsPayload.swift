import Foundation

struct AnalyticsEventPayload {
    let name: String
    let parameters: [String: Any]
}

enum AnalyticsPayload {
    static let maxValueLength = 100
    static let maxKeyLength = 40

    private static let blockedKeys: Set<String> = [
        "user_id",
        "device_id",
        "email",
        "phone",
        "ip",
        "idfa",
        "idfv"
    ]

    private static let contentReservedKeys: Set<String> = [
        "content_kind",
        "content_id",
        "content_name"
    ]

    static func sanitize(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let collapsed = raw
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        guard !collapsed.isEmpty else { return nil }
        return String(collapsed.prefix(maxValueLength))
    }

    static func sanitizeRequired(_ raw: String) -> String {
        sanitize(raw) ?? "unknown"
    }

    static func isValidParameterKey(_ key: String) -> Bool {
        guard !key.isEmpty, key.count <= maxKeyLength, let first = key.first else { return false }
        guard isASCIIAlpha(first) else { return false }
        return key.allSatisfy(isASCIIIdentifierChar)
    }

    static func authFailed(reason: String) -> AnalyticsEventPayload {
        AnalyticsEventPayload(
            name: "auth_error",
            parameters: [
                "method": "apple",
                "reason": sanitizeRequired(reason)
            ]
        )
    }

    static func contentOpened(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        extra: [String: String] = [:]
    ) -> AnalyticsEventPayload {
        var params = baseContentParameters(kind: kind, id: id, name: name)
        appendExtra(extra, to: &params, reserved: contentReservedKeys)
        return AnalyticsEventPayload(name: "content_open", parameters: params)
    }

    static func holidayOfferExtra(
        country: String?,
        origin: String?,
        source: String?
    ) -> [String: String] {
        var extra: [String: String] = [:]
        setIfNonEmpty(country, forKey: "country", in: &extra)
        setIfNonEmpty(origin, forKey: "origin", in: &extra)
        setIfNonEmpty(source, forKey: "source", in: &extra)
        return extra
    }

    static func bookingTapped(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        extra: [String: String] = [:]
    ) -> AnalyticsEventPayload {
        var params = baseContentParameters(kind: kind, id: id, name: name)
        appendExtra(extra, to: &params, reserved: contentReservedKeys)
        return AnalyticsEventPayload(name: "booking_tap", parameters: params)
    }

    static func outboundExtra(
        partnerHost: String,
        customId: String?,
        extra: [String: String]
    ) -> [String: String] {
        guard customId != nil, extra["host"] == nil else { return extra }
        var merged = extra
        merged["host"] = partnerHost
        return merged
    }

    static func shareTapped(
        kind: ContentKind,
        id: String,
        name: String? = nil,
        surface: String? = nil
    ) -> AnalyticsEventPayload {
        var params = baseContentParameters(kind: kind, id: id, name: name)
        if let cleanSurface = sanitize(surface) {
            params["surface"] = cleanSurface
        }
        return AnalyticsEventPayload(name: "share_tap", parameters: params)
    }

    static func pinTapped(
        kind: String,
        id: String,
        name: String? = nil
    ) -> AnalyticsEventPayload {
        var params: [String: Any] = [
            "pin_kind": sanitizeRequired(kind),
            "content_id": sanitizeRequired(id)
        ]
        if let cleanName = sanitize(name) {
            params["content_name"] = cleanName
        }
        return AnalyticsEventPayload(name: "pin_tap", parameters: params)
    }

    static func placesOpened(kind: String, day: String) -> AnalyticsEventPayload {
        AnalyticsEventPayload(
            name: "place_sheet_open",
            parameters: [
                "place_kind": sanitizeRequired(kind),
                "day": sanitizeRequired(day)
            ]
        )
    }

    static func search(
        surface: String,
        queryLength: Int,
        resultsCount: Int
    ) -> AnalyticsEventPayload {
        let clampedLength = max(0, queryLength)
        let clampedResults = max(0, resultsCount)
        return AnalyticsEventPayload(
            name: "search_used",
            parameters: [
                "surface": sanitizeRequired(surface),
                "query_length": clampedLength,
                "results_count": clampedResults,
                "has_results": clampedResults > 0 ? 1 : 0
            ]
        )
    }

    static func filterChanged(
        surface: String,
        filter: String,
        value: String
    ) -> AnalyticsEventPayload {
        AnalyticsEventPayload(
            name: "filter_change",
            parameters: [
                "surface": sanitizeRequired(surface),
                "filter": sanitizeRequired(filter),
                "value": sanitizeRequired(value)
            ]
        )
    }

    static func screen(_ name: String) -> AnalyticsEventPayload? {
        guard let cleanName = sanitize(name) else { return nil }
        return AnalyticsEventPayload(
            name: "screen_view",
            parameters: [
                "screen_name": cleanName,
                "screen_class": cleanName
            ]
        )
    }

    private static func baseContentParameters(
        kind: ContentKind,
        id: String,
        name: String?
    ) -> [String: Any] {
        var params: [String: Any] = [
            "content_kind": kind.rawValue,
            "content_id": sanitizeRequired(id)
        ]
        if let cleanName = sanitize(name) {
            params["content_name"] = cleanName
        }
        return params
    }

    private static func appendExtra(
        _ extra: [String: String],
        to parameters: inout [String: Any],
        reserved: Set<String>
    ) {
        for (key, value) in extra {
            applyExtraEntry(key: key, value: value, to: &parameters, reserved: reserved)
        }
    }

    private static func applyExtraEntry(
        key: String,
        value: String,
        to parameters: inout [String: Any],
        reserved: Set<String>
    ) {
        guard isAllowedExtraKey(key, reserved: reserved) else { return }
        guard let cleanValue = sanitize(value) else { return }
        parameters[key] = cleanValue
    }

    private static func isAllowedExtraKey(_ key: String, reserved: Set<String>) -> Bool {
        guard isValidParameterKey(key) else { return false }
        guard !reserved.contains(key), !blockedKeys.contains(key.lowercased()) else { return false }
        return true
    }

    private static func setIfNonEmpty(_ raw: String?, forKey key: String, in target: inout [String: String]) {
        guard let clean = sanitize(raw) else { return }
        target[key] = clean
    }

    private static func isASCIIAlpha(_ character: Character) -> Bool {
        guard let scalar = character.unicodeScalars.first, character.unicodeScalars.count == 1 else {
            return false
        }
        return (65...90).contains(scalar.value) || (97...122).contains(scalar.value)
    }

    private static func isASCIIIdentifierChar(_ character: Character) -> Bool {
        guard let scalar = character.unicodeScalars.first, character.unicodeScalars.count == 1 else {
            return false
        }
        let value = scalar.value
        return (65...90).contains(value)
            || (97...122).contains(value)
            || (48...57).contains(value)
            || value == 95
    }
}
