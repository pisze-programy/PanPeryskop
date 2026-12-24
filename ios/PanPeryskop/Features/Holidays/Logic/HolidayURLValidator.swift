import Foundation

enum HolidayURLValidator: Sendable {
    private enum QueryValueRule: Sendable {
        case token(maxLength: Int)
        case base64Token(maxLength: Int)
        case iataAirport
        case isoDate
        case durationNights
        case boardCode
        case tourOperator
        case adultsCount
        case booleanFlag

        func matches(_ value: String) -> Bool {
            switch self {
            case .token(let maxLength):
                return HolidayURLValidator.matchesScalarRule(value, min: 1, max: maxLength, predicate: HolidayURLValidator.isTokenScalar)
            case .base64Token(let maxLength):
                return HolidayURLValidator.matchesScalarRule(value, min: 1, max: maxLength, predicate: HolidayURLValidator.isBase64TokenScalar)
            case .iataAirport:
                return HolidayURLValidator.matchesScalarRule(value, min: 3, max: 3, predicate: HolidayURLValidator.isASCIIUpper)
            case .isoDate:
                return HolidayURLValidator.isISODatePattern(value)
            case .durationNights:
                return HolidayURLValidator.isDurationPattern(value)
            case .boardCode:
                return HolidayURLValidator.matchesScalarRule(value, min: 1, max: 24, predicate: HolidayURLValidator.isBoardScalar)
            case .tourOperator:
                return HolidayURLValidator.matchesScalarRule(value, min: 2, max: 16, predicate: HolidayURLValidator.isUpperTokenScalar)
            case .adultsCount:
                return HolidayURLValidator.isAdultsPattern(value)
            case .booleanFlag:
                return value == "true" || value == "false"
            }
        }
    }

    private static let rainbowQueryRules: [String: QueryValueRule] = [
        "unikalnyKluczOferty": .base64Token(maxLength: 200),
    ]

    private static let dreamtoursQueryRules: [String: QueryValueRule] = [
        "dateF": .isoDate,
        "dateT": .isoDate,
        "durF": .durationNights,
        "durT": .durationNights,
        "dep": .iataAirport,
        "board": .boardCode,
        "adl": .adultsCount,
        "drawer": .booleanFlag,
        "departureAirports": .iataAirport,
        "duration": .durationNights,
        "TO": .tourOperator,
        "offerId": .token(maxLength: 80),
    ]

    private static let wakacjeAirportTokens: [String: String] = [
        "WAW": "z-warszawy-chopin",
        "WMI": "z-warszawy-modlin",
        "RDO": "z-warszawy-radom",
        "SZZ": "ze-szczecina",
        "KTW": "z-katowic",
        "GDN": "z-gdanska",
        "KRK": "z-krakowa",
        "WRO": "z-wroclawia",
        "POZ": "z-poznania",
        "BER": "z-berlina",
        "RZE": "z-rzeszowa",
        "LCJ": "z-lodzi",
        "LUZ": "z-lublina",
        "BZG": "z-bydgoszczy",
        "PRG": "z-pragi",
        "IEG": "z-zielonej-gory",
        "SZY": "z-olsztyna",
    ]

    static func isBlockedHolidayURL(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), !host.isEmpty else { return false }
        if HolidayProviderRegistry.isBlockedHost(host) { return true }
        guard HolidayProviderRegistry.isHolidayDomain(host) else { return false }
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return true
        }
        return hasBlockedPath(components.percentEncodedPath)
    }

    static func validatedImageURL(_ raw: String) -> URL? {
        guard let components = parseSafeHTTPSComponents(raw),
              let host = components.host?.lowercased(),
              !hasBlockedPath(components.percentEncodedPath),
              isAllowedImageHost(host)
        else {
            return nil
        }
        return components.url
    }

    static func launchURL(for offer: HolidayOffer, adults: Int = 2) -> URL {
        let sourceHost = offer.sourceHost.lowercased()
        if sourceHost == "wakacje.pl" {
            return wakacjeLaunchURL(for: offer)
        }
        if sourceHost == "dreamtours.pl" || sourceHost == "www.dreamtours.pl" {
            return dreamtoursLaunchURL(for: offer, adults: adults)
        }
        return offer.offerURL
    }

    static func validatedOfferURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.contains("#"),
              let components = parseSafeHTTPSComponents(trimmed),
              let host = components.host?.lowercased(),
              components.fragment == nil,
              !HolidayProviderRegistry.isBlockedHost(host),
              !hasBlockedPath(components.percentEncodedPath)
        else {
            return nil
        }
        if HolidayProviderRegistry.allowedRedirectHosts.contains(host) {
            return components.path == HolidayProviderRegistry.redirectPath ? components.url : nil
        }
        guard let provider = HolidayProviderRegistry.provider(forOfferHost: host),
              hasNonRootPath(components.path),
              isAllowedQuery(in: trimmed, canonicalHost: provider.host)
        else {
            return nil
        }
        return components.url
    }

    static func heroBannerImageURL(from url: URL) -> URL {
        guard let host = url.host?.lowercased(),
              host == "r.cdn.redgalaxy.com",
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else {
            return url
        }
        var items = components.queryItems ?? []
        items = replacingQueryItem(items, name: "dstw", value: "720")
        items = replacingQueryItem(items, name: "dsth", value: "540")
        components.queryItems = items
        return components.url ?? url
    }

    private static func wakacjeLaunchURL(for offer: HolidayOffer) -> URL {
        guard offer.nights > 0,
              HolidayISODate.parse(offer.departureDate) != nil,
              let airportToken = wakacjeAirportTokens[offer.originCode.uppercased()],
              var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false)
        else {
            return offer.offerURL
        }
        let boardToken = wakacjeBoardToken(for: offer.boardGroup)
        components.percentEncodedQuery = "od-\(offer.departureDate),\(offer.nights)-dni,\(boardToken),\(airportToken)"
        return components.url ?? offer.offerURL
    }

    private static func dreamtoursLaunchURL(for offer: HolidayOffer, adults: Int) -> URL {
        guard var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false) else {
            return offer.offerURL
        }
        components.path = migratedDreamtoursPath(
            components.path,
            catalogHotelId: offer.catalogHotelId
        )
        if let queryItems = dreamtoursQueryItems(for: offer, adults: adults) {
            components.queryItems = queryItems
        }
        return components.url ?? offer.offerURL
    }

    private static func migratedDreamtoursPath(_ path: String, catalogHotelId: String?) -> String {
        let segments = path.split(separator: "/", omittingEmptySubsequences: true)
        guard segments.count == 3, segments[0].lowercased() == "wakacje" else {
            return path
        }
        let slug = String(segments[1])
        let rawToken = String(segments[2])
        guard !slug.isEmpty, isDigitsOnly(rawToken) else {
            return path
        }
        let isMerlinX = catalogHotelId?.lowercased().contains("merlinx:") == true
        let resolvedToken = isMerlinX ? "\(rawToken)-m" : rawToken
        return "/\(slug),\(resolvedToken)"
    }

    private static func dreamtoursQueryItems(for offer: HolidayOffer, adults: Int) -> [URLQueryItem]? {
        guard offer.nights > 0, let departure = HolidayISODate.parse(offer.departureDate) else {
            return nil
        }
        let returnDate = HolidayISODate.fromDaysSinceEpoch(departure.daysSinceEpoch + offer.nights).isoString
        let nightsText = String(offer.nights)
        let clampedAdults = min(6, max(1, adults))
        var items: [URLQueryItem] = [
            URLQueryItem(name: "dateF", value: offer.departureDate),
            URLQueryItem(name: "dateT", value: returnDate),
            URLQueryItem(name: "durF", value: nightsText),
            URLQueryItem(name: "durT", value: nightsText),
        ]
        let originUpper = offer.originCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if isConcreteIATAAirport(originUpper) {
            items.append(URLQueryItem(name: "dep", value: originUpper))
        }
        items.append(URLQueryItem(name: "board", value: dreamtoursBoardToken(for: offer.boardGroup)))
        items.append(URLQueryItem(name: "adl", value: String(clampedAdults)))
        items.append(URLQueryItem(name: "drawer", value: "true"))
        return items
    }

    private static func isConcreteIATAAirport(_ code: String) -> Bool {
        guard code != HolidayCatalog.allOriginCode,
              code != HolidayCatalog.polandOriginCode
        else {
            return false
        }
        return matchesScalarRule(code, min: 3, max: 3, predicate: isASCIIUpper)
    }

    private static func dreamtoursBoardToken(for board: HolidayBoardGroup) -> String {
        switch board {
        case .allInclusive: return "AI"
        case .fb: return "FB"
        case .hb: return "HB"
        case .bb: return "BB"
        case .ro: return "RO"
        case .prog: return "PROG"
        }
    }

    private static func wakacjeBoardToken(for board: HolidayBoardGroup) -> String {
        switch board {
        case .allInclusive: return "all-inclusive"
        case .hb: return "HB"
        case .bb: return "BB"
        case .ro: return "wlasne"
        case .prog: return "ZO"
        case .fb: return "FB"
        }
    }

    private static func queryRules(for canonicalHost: String) -> [String: QueryValueRule]? {
        switch canonicalHost {
        case "r.pl": return rainbowQueryRules
        case "dreamtours.pl": return dreamtoursQueryRules
        default: return nil
        }
    }

    private static func isAllowedQuery(in rawURL: String, canonicalHost: String) -> Bool {
        guard let queryStart = rawURL.firstIndex(of: "?") else { return true }
        let rawQuery = String(rawURL[rawURL.index(after: queryStart)...])
        guard let rules = queryRules(for: canonicalHost),
              !rawQuery.isEmpty,
              !rawQuery.contains("?")
        else {
            return false
        }
        var seenKeys: Set<String> = []
        let segments = rawQuery.split(separator: "&", omittingEmptySubsequences: false)
        return segments.allSatisfy { isAllowedQuerySegment($0, rules: rules, seenKeys: &seenKeys) }
    }

    private static func isAllowedQuerySegment(
        _ segment: Substring,
        rules: [String: QueryValueRule],
        seenKeys: inout Set<String>
    ) -> Bool {
        guard let eqIdx = segment.firstIndex(of: "="), eqIdx > segment.startIndex else {
            return false
        }
        let key = String(segment[..<eqIdx])
        guard !seenKeys.contains(key), let rule = rules[key] else {
            return false
        }
        let rawValue = String(segment[segment.index(after: eqIdx)...])
        guard let decoded = decodeQueryValueSinglePass(rawValue), rule.matches(decoded) else {
            return false
        }
        seenKeys.insert(key)
        return true
    }

    private static func decodeQueryValueSinglePass(_ raw: String) -> String? {
        guard !raw.isEmpty, !raw.contains("="), hasOnlyValidPercentEscapes(raw) else {
            return nil
        }
        return raw.removingPercentEncoding
    }

    private static func hasOnlyValidPercentEscapes(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        var index = 0
        var isValid = true
        while index < bytes.count && isValid {
            isValid = stepPercentValidation(bytes: bytes, index: &index)
        }
        return isValid
    }

    private static func stepPercentValidation(bytes: [UInt8], index: inout Int) -> Bool {
        guard bytes[index] == 0x25 else {
            index += 1
            return true
        }
        guard index + 2 < bytes.count,
              isHexByte(bytes[index + 1]),
              isHexByte(bytes[index + 2])
        else {
            return false
        }
        index += 3
        return true
    }

    private static func hasBlockedPath(_ rawPath: String) -> Bool {
        if containsTesterSegment(rawPath) { return true }
        let pass1 = decodePercentOnce(rawPath)
        if containsTesterSegment(pass1) { return true }
        if pass1 == rawPath { return false }
        return containsTesterSegment(decodePercentOnce(pass1))
    }

    private static func containsTesterSegment(_ path: String) -> Bool {
        path.split(separator: "/").contains { $0.lowercased() == "tester" }
    }

    private static func decodePercentOnce(_ value: String) -> String {
        let bytes = Array(value.utf8)
        var output: [UInt8] = []
        output.reserveCapacity(bytes.count)
        var index = 0
        while index < bytes.count {
            appendNextDecodedChunk(from: bytes, index: &index, into: &output)
        }
        return String(decoding: output, as: UTF8.self)
    }

    private static func appendNextDecodedChunk(
        from bytes: [UInt8],
        index: inout Int,
        into output: inout [UInt8]
    ) {
        let runEnd = scanPercentRun(in: bytes, from: index)
        guard runEnd > index else {
            output.append(bytes[index])
            index += 1
            return
        }
        let encoded = String(decoding: bytes[index..<runEnd], as: UTF8.self)
        let decoded = encoded.removingPercentEncoding ?? encoded
        output.append(contentsOf: decoded.utf8)
        index = runEnd
    }

    private static func scanPercentRun(in bytes: [UInt8], from start: Int) -> Int {
        var cursor = start
        while cursor + 2 < bytes.count,
              bytes[cursor] == 0x25,
              isHexByte(bytes[cursor + 1]),
              isHexByte(bytes[cursor + 2])
        {
            cursor += 3
        }
        return cursor
    }

    private static func isHexByte(_ byte: UInt8) -> Bool {
        (48...57).contains(byte) || (65...70).contains(byte) || (97...102).contains(byte)
    }

    private static func isAllowedImageHost(_ host: String) -> Bool {
        guard !HolidayProviderRegistry.isBlockedHost(host) else { return false }
        if HolidayProviderRegistry.allowedImageHosts.contains(host) { return true }
        if isFlyCDNHost(host) || isRainbowCDNHost(host) { return true }
        return HolidayProviderRegistry.allowedImageDomainSuffixes.contains {
            HolidayProviderRegistry.matchesDomain(host, domain: $0)
        }
    }

    private static func isFlyCDNHost(_ host: String) -> Bool {
        guard host.hasPrefix("cdn-"), host.hasSuffix(".fly.pl") else { return false }
        let label = host.dropFirst(4).dropLast(7)
        return !label.isEmpty && label.allSatisfy(\.isNumber)
    }

    private static func isRainbowCDNHost(_ host: String) -> Bool {
        guard host.hasSuffix(".r.pl") else { return false }
        let prefix = host.dropLast(5)
        if prefix.hasPrefix("cdn.") { return prefix.count > 4 }
        if prefix.hasPrefix("cdn-") {
            let suffix = prefix.dropFirst(4)
            return !suffix.isEmpty && suffix.allSatisfy(\.isNumber)
        }
        guard prefix.hasPrefix("cdn") else { return false }
        let digits = prefix.dropFirst(3)
        return digits.isEmpty || digits.allSatisfy(\.isNumber)
    }

    private static func hasNonRootPath(_ path: String) -> Bool {
        !path.isEmpty && path != "/"
    }

    private static func parseSafeHTTPSComponents(_ raw: String) -> URLComponents? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "https",
              let host = components.host,
              !host.isEmpty,
              components.user == nil,
              components.password == nil,
              components.port == nil
        else {
            return nil
        }
        return components
    }

    private static func matchesScalarRule(
        _ value: String,
        min: Int,
        max: Int,
        predicate: (UnicodeScalar) -> Bool
    ) -> Bool {
        guard (min...max).contains(value.unicodeScalars.count) else { return false }
        return value.unicodeScalars.allSatisfy(predicate)
    }

    private static func isISODatePattern(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == 10, bytes[4] == 45, bytes[7] == 45 else { return false }
        let digitPositions = [0, 1, 2, 3, 5, 6, 8, 9]
        return digitPositions.allSatisfy { (48...57).contains(bytes[$0]) }
    }

    private static func isDurationPattern(_ value: String) -> Bool {
        guard (1...2).contains(value.unicodeScalars.count),
              !value.hasPrefix("0"),
              value.unicodeScalars.allSatisfy(isASCIIDigit),
              let number = Int(value)
        else {
            return false
        }
        return (1...60).contains(number)
    }

    private static func isASCIIUpper(_ scalar: UnicodeScalar) -> Bool {
        (65...90).contains(scalar.value)
    }

    private static func isASCIIDigit(_ scalar: UnicodeScalar) -> Bool {
        (48...57).contains(scalar.value)
    }

    private static func isASCIILetter(_ scalar: UnicodeScalar) -> Bool {
        isASCIIUpper(scalar) || (97...122).contains(scalar.value)
    }

    private static func isBoardScalar(_ scalar: UnicodeScalar) -> Bool {
        isASCIILetter(scalar) || isASCIIDigit(scalar) || scalar.value == 95 || scalar.value == 45
    }

    private static func isUpperTokenScalar(_ scalar: UnicodeScalar) -> Bool {
        isASCIIUpper(scalar) || isASCIIDigit(scalar) || scalar.value == 95 || scalar.value == 45
    }

    private static func isDigitsOnly(_ value: String) -> Bool {
        !value.isEmpty && value.unicodeScalars.allSatisfy(isASCIIDigit)
    }

    private static func isAdultsPattern(_ value: String) -> Bool {
        guard value.unicodeScalars.count == 1,
              let scalar = value.unicodeScalars.first
        else {
            return false
        }
        return (49...54).contains(scalar.value)
    }

    private static func isBase64TokenScalar(_ scalar: UnicodeScalar) -> Bool {
        isTokenScalar(scalar) || scalar.value == 43 || scalar.value == 47 || scalar.value == 61
    }

    private static func isTokenScalar(_ scalar: UnicodeScalar) -> Bool {
        isBoardScalar(scalar) || scalar.value == 46 || scalar.value == 58
    }

    private static func replacingQueryItem(
        _ items: [URLQueryItem],
        name: String,
        value: String
    ) -> [URLQueryItem] {
        var filtered = items.filter { $0.name.lowercased() != name.lowercased() }
        filtered.append(URLQueryItem(name: name, value: value))
        return filtered
    }
}
