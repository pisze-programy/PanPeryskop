import Foundation

enum HolidayURLValidator: Sendable {
    static let defaultChildAgeYears = 7
    static let defaultAdultBirthDateISO = "1990-01-01"

    private struct QueryParamRule: Sendable {
        let value: QueryValueRule
        let maxOccurrences: Int

        init(value: QueryValueRule, maxOccurrences: Int = 1) {
            self.value = value
            self.maxOccurrences = maxOccurrences
        }
    }

    private enum QueryValueRule: Sendable {
        case token(maxLength: Int)
        case base64Token(maxLength: Int)
        case iataAirport
        case isoDate
        case durationNights
        case durationDays
        case boardCode
        case rainbowBoardSlug
        case tourOperator
        case adultsCount
        case childAgesList
        case roomsCount
        case binaryFlag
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
                return HolidayURLValidator.isIntegerInRange(value, range: 1...60)
            case .durationDays:
                return HolidayURLValidator.isIntegerInRange(value, range: 1...61)
            case .boardCode:
                return HolidayURLValidator.matchesScalarRule(value, min: 1, max: 24, predicate: HolidayURLValidator.isBoardScalar)
            case .rainbowBoardSlug:
                return HolidayURLValidator.matchesScalarRule(value, min: 2, max: 32, predicate: HolidayURLValidator.isLowerSlugScalar)
            case .tourOperator:
                return HolidayURLValidator.matchesScalarRule(value, min: 2, max: 16, predicate: HolidayURLValidator.isUpperTokenScalar)
            case .adultsCount:
                return HolidayURLValidator.isIntegerInRange(value, range: HolidayTravelers.adultsRange)
            case .childAgesList:
                return HolidayURLValidator.isChildAgesList(value)
            case .roomsCount:
                return HolidayURLValidator.isIntegerInRange(value, range: 1...6)
            case .binaryFlag:
                return value == "0" || value == "1"
            case .booleanFlag:
                return value == "true" || value == "false"
            }
        }
    }

    private static let rainbowQueryRules: [String: QueryParamRule] = [
        "unikalnyKluczOferty": QueryParamRule(value: .base64Token(maxLength: 200)),
        "data": QueryParamRule(value: .isoDate),
        "dlugoscPobytu": QueryParamRule(value: .durationDays),
        "iataWyjazdu": QueryParamRule(value: .iataAirport),
        "wyzywienie": QueryParamRule(value: .rainbowBoardSlug),
        "liczbaPokoi": QueryParamRule(value: .roomsCount),
        "czyCenaZaWszystkich": QueryParamRule(value: .binaryFlag),
        "wiek": QueryParamRule(value: .isoDate, maxOccurrences: 10),
    ]

    private static let dreamtoursQueryRules: [String: QueryParamRule] = [
        "dateF": QueryParamRule(value: .isoDate),
        "dateT": QueryParamRule(value: .isoDate),
        "durF": QueryParamRule(value: .durationNights),
        "durT": QueryParamRule(value: .durationNights),
        "dep": QueryParamRule(value: .iataAirport),
        "board": QueryParamRule(value: .boardCode),
        "adl": QueryParamRule(value: .adultsCount),
        "chd": QueryParamRule(value: .childAgesList),
        "drawer": QueryParamRule(value: .booleanFlag),
        "departureAirports": QueryParamRule(value: .iataAirport),
        "duration": QueryParamRule(value: .durationNights),
        "TO": QueryParamRule(value: .tourOperator),
        "offerId": QueryParamRule(value: .token(maxLength: 80)),
    ]

    private static let flyQueryRules: [String: QueryParamRule] = [
        "operator": QueryParamRule(value: .tourOperator),
        "adults": QueryParamRule(value: .adultsCount),
        "children": QueryParamRule(value: .isoDate, maxOccurrences: 6),
    ]

    private static let legacyDreamtoursPrefixes: Set<String> = [
        "wakacje",
        "oferty",
        "hotele",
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

    private static let wakacjeAirportTokenSet: Set<String> = Set(wakacjeAirportTokens.values)

    private static let wakacjeBoardTokenSet: Set<String> = [
        "all-inclusive",
        "HB",
        "BB",
        "wlasne",
        "ZO",
        "FB",
    ]

    private static let wakacjeAdultsTokenSet: Set<String> = [
        "dla-singli",
        "2dorosle",
        "3dorosle",
        "4dorosle",
        "5doroslych",
        "6doroslych",
    ]

    private static let wakacjeFamilyAdultsTokenSet: Set<String> = wakacjeAdultsTokenSet.union([
        "1dorosla",
    ])

    static func isBlockedHolidayURL(_ url: URL) -> Bool {
        HolidayProviderRegistry.isBlockedHolidayURL(url)
    }

    static func validatedImageURL(_ raw: String) -> URL? {
        guard let components = parseSafeHTTPSComponents(raw),
              let host = components.host?.lowercased(),
              !HolidayProviderRegistry.hasBlockedPath(components.percentEncodedPath),
              isAllowedImageHost(host)
        else {
            return nil
        }
        return components.url
    }

    static func launchURL(for offer: HolidayOffer, adults: Int = 2) -> URL {
        launchURL(for: offer, travelers: HolidayTravelers(adults: adults, children: 0))
    }

    static func launchURL(
        for offer: HolidayOffer,
        travelers: HolidayTravelers,
        todayIso: String = HolidayFormatters.todayIso()
    ) -> URL {
        let canonicalHost = HolidayProviderRegistry.provider(forOfferHost: offer.sourceHost)?.host
            ?? offer.sourceHost.lowercased()
        switch canonicalHost {
        case "wakacje.pl":
            return wakacjeLaunchURL(for: offer, travelers: travelers, todayIso: todayIso)
        case "dreamtours.pl":
            return dreamtoursLaunchURL(for: offer, travelers: travelers)
        case "r.pl":
            return rainbowLaunchURL(for: offer, travelers: travelers, todayIso: todayIso)
        case "fly.pl":
            return flyLaunchURL(for: offer, travelers: travelers, todayIso: todayIso)
        default:
            return offer.offerURL
        }
    }

    static func validatedOfferURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.contains("#"),
              let components = parseSafeHTTPSComponents(trimmed),
              let host = components.host?.lowercased(),
              components.fragment == nil,
              !HolidayProviderRegistry.isBlockedHost(host),
              !HolidayProviderRegistry.hasBlockedPath(components.percentEncodedPath)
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

    private static func wakacjeLaunchURL(
        for offer: HolidayOffer,
        travelers: HolidayTravelers,
        todayIso: String
    ) -> URL {
        guard (1...60).contains(offer.nights),
              HolidayISODate.parse(offer.departureDate) != nil,
              let airportToken = wakacjeAirportTokens[offer.originCode.uppercased()],
              var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false)
        else {
            return offer.offerURL
        }
        let boardToken = wakacjeBoardToken(for: offer.boardGroup)
        var parts = [
            "od-\(offer.departureDate)",
            "\(offer.nights)-dni",
            boardToken,
            airportToken,
        ]
        if let occupancy = wakacjeOccupancyToken(for: travelers, todayIso: todayIso) {
            parts.append(occupancy)
        }
        components.percentEncodedQuery = parts.joined(separator: ",")
        components.fragment = nil
        return components.url ?? offer.offerURL
    }

    private static func wakacjeOccupancyToken(
        for travelers: HolidayTravelers,
        todayIso: String
    ) -> String? {
        guard !travelers.isDefault else { return nil }
        let adultsToken = wakacjeAdultsToken(for: travelers.adults)
        guard travelers.children > 0, let dob = defaultChildBirthDate(from: todayIso) else {
            return adultsToken
        }
        let childCountToken = travelers.children == 1 ? "1dziecko" : "\(travelers.children)dzieci"
        let dobCompact = compactDateString(dob)
        let birthDates = Array(repeating: dobCompact, count: travelers.children).joined(separator: "-")
        return "\(adultsToken)-\(childCountToken)-\(birthDates)"
    }

    private static func wakacjeAdultsToken(for adults: Int) -> String {
        switch adults {
        case 1: return "dla-singli"
        case 2: return "2dorosle"
        case 3: return "3dorosle"
        case 4: return "4dorosle"
        case 5: return "5doroslych"
        default: return "6doroslych"
        }
    }

    private static func dreamtoursLaunchURL(
        for offer: HolidayOffer,
        travelers: HolidayTravelers
    ) -> URL {
        guard var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false) else {
            return offer.offerURL
        }
        components.path = migratedDreamtoursPath(
            components.path,
            catalogHotelId: offer.catalogHotelId
        )
        if let queryItems = dreamtoursQueryItems(for: offer, travelers: travelers) {
            components.queryItems = queryItems
        }
        components.fragment = nil
        return components.url ?? offer.offerURL
    }

    private static func rainbowLaunchURL(
        for offer: HolidayOffer,
        travelers: HolidayTravelers,
        todayIso: String
    ) -> URL {
        guard (1...60).contains(offer.nights),
              HolidayISODate.parse(offer.departureDate) != nil,
              var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false)
        else {
            return offer.offerURL
        }
        var items: [URLQueryItem] = [
            URLQueryItem(name: "data", value: offer.departureDate),
            URLQueryItem(name: "dlugoscPobytu", value: String(offer.nights + 1)),
        ]
        let originUpper = offer.originCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if isConcreteIATAAirport(originUpper) {
            items.append(URLQueryItem(name: "iataWyjazdu", value: originUpper))
        }
        if let boardSlug = rainbowBoardSlug(for: offer.boardGroup) {
            items.append(URLQueryItem(name: "wyzywienie", value: boardSlug))
        }
        items.append(URLQueryItem(name: "liczbaPokoi", value: "1"))
        items.append(URLQueryItem(name: "czyCenaZaWszystkich", value: "1"))
        items.append(contentsOf: repeatElement(
            URLQueryItem(name: "wiek", value: defaultAdultBirthDateISO),
            count: travelers.adults
        ))
        if let childDOB = defaultChildBirthDate(from: todayIso)?.isoString {
            items.append(contentsOf: repeatElement(
                URLQueryItem(name: "wiek", value: childDOB),
                count: travelers.children
            ))
        }
        components.queryItems = items
        components.fragment = nil
        return components.url ?? offer.offerURL
    }

    private static func flyLaunchURL(
        for offer: HolidayOffer,
        travelers: HolidayTravelers,
        todayIso: String
    ) -> URL {
        guard var components = URLComponents(url: offer.offerURL, resolvingAgainstBaseURL: false) else {
            return offer.offerURL
        }
        var items: [URLQueryItem] = []
        if let operatorCode = validFlyOperatorCode(from: components.queryItems) {
            items.append(URLQueryItem(name: "operator", value: operatorCode))
        }
        items.append(URLQueryItem(name: "adults", value: String(travelers.adults)))
        if let childDOB = defaultChildBirthDate(from: todayIso)?.isoString {
            items.append(contentsOf: repeatElement(
                URLQueryItem(name: "children", value: childDOB),
                count: travelers.children
            ))
        }
        components.queryItems = items
        components.fragment = nil
        return components.url ?? offer.offerURL
    }

    private static func validFlyOperatorCode(from items: [URLQueryItem]?) -> String? {
        guard let raw = items?.first(where: { $0.name == "operator" })?.value else {
            return nil
        }
        let upper = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return QueryValueRule.tourOperator.matches(upper) ? upper : nil
    }

    private static func migratedDreamtoursPath(_ path: String, catalogHotelId: String?) -> String {
        let segments = path.split(separator: "/", omittingEmptySubsequences: true)
        guard let prefix = segments.first?.lowercased(),
              legacyDreamtoursPrefixes.contains(prefix),
              let parsed = parseLegacyDreamtoursSegments(segments)
        else {
            return path
        }
        let resolvedToken = resolveDreamtoursToken(parsed.rawToken, catalogHotelId: catalogHotelId)
        return "/\(parsed.slug),\(resolvedToken)"
    }

    private static func parseLegacyDreamtoursSegments(
        _ segments: [Substring]
    ) -> (slug: String, rawToken: String)? {
        if segments.count == 3 {
            let slug = stripTrailingDreamtoursToken(String(segments[1]))
            let rawToken = String(segments[2])
            guard !slug.isEmpty, isDreamtoursRawToken(rawToken) else { return nil }
            return (slug, rawToken)
        }
        guard segments.count == 4 else { return nil }
        return parseLegacyDreamtoursFourSegments(segments)
    }

    private static func parseLegacyDreamtoursFourSegments(
        _ segments: [Substring]
    ) -> (slug: String, rawToken: String)? {
        let first = String(segments[1])
        let second = String(segments[2])
        let last = String(segments[3])
        guard !first.isEmpty, !second.isEmpty, !last.isEmpty else { return nil }
        if isDreamtoursRawToken(last) {
            return ("\(first),\(second)", last)
        }
        guard let split = splitTrailingDreamtoursToken(from: last) else { return nil }
        return ("\(first),\(second),\(split.prefix)", split.rawToken)
    }

    private static func splitTrailingDreamtoursToken(
        from segment: String
    ) -> (prefix: String, rawToken: String)? {
        let lower = segment.lowercased()
        let hasMerlinSuffix = lower.hasSuffix("-m")
        let base = hasMerlinSuffix ? String(segment.dropLast(2)) : segment
        guard let dashIdx = base.lastIndex(of: "-") else { return nil }
        let prefix = String(base[..<dashIdx])
        let digits = String(base[base.index(after: dashIdx)...])
        guard !prefix.isEmpty, isDigitsOnly(digits) else { return nil }
        let token = hasMerlinSuffix ? "\(digits)-m" : digits
        return (prefix, token)
    }

    private static func stripTrailingDreamtoursToken(_ slug: String) -> String {
        guard let commaIdx = slug.lastIndex(of: ",") else { return slug }
        let tail = String(slug[slug.index(after: commaIdx)...])
        guard isDreamtoursRawToken(tail) else { return slug }
        let head = String(slug[..<commaIdx])
        return head.isEmpty ? slug : head
    }

    private static func isDreamtoursRawToken(_ value: String) -> Bool {
        let lower = value.lowercased()
        if lower.hasSuffix("-m") {
            return isDigitsOnly(String(lower.dropLast(2)))
        }
        return isDigitsOnly(lower)
    }

    private static func resolveDreamtoursToken(_ rawToken: String, catalogHotelId: String?) -> String {
        let lowerToken = rawToken.lowercased()
        if lowerToken.hasSuffix("-m") {
            return lowerToken
        }
        let normalizedCatalogID = catalogHotelId?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        if normalizedCatalogID == "giata:\(lowerToken)" {
            return lowerToken
        }
        return "\(lowerToken)-m"
    }

    private static func dreamtoursQueryItems(
        for offer: HolidayOffer,
        travelers: HolidayTravelers
    ) -> [URLQueryItem]? {
        guard (1...60).contains(offer.nights),
              let departure = HolidayISODate.parse(offer.departureDate)
        else {
            return nil
        }
        let returnDate = HolidayISODate.fromDaysSinceEpoch(departure.daysSinceEpoch + offer.nights).isoString
        let nightsText = String(offer.nights)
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
        items.append(URLQueryItem(name: "adl", value: String(travelers.adults)))
        if travelers.children > 0 {
            let ages = Array(repeating: String(defaultChildAgeYears), count: travelers.children)
                .joined(separator: ",")
            items.append(URLQueryItem(name: "chd", value: ages))
        }
        items.append(URLQueryItem(name: "drawer", value: "true"))
        return items
    }

    private static func defaultChildBirthDate(from todayIso: String) -> HolidayISODate? {
        let base = HolidayISODate.parse(todayIso) ?? HolidayISODate.parse(HolidayFormatters.todayIso())
        guard let base else { return nil }
        let birthYear = base.year - defaultChildAgeYears
        let clampedDay = (base.month == 2 && base.day == 29 && !isLeapYear(birthYear)) ? 28 : base.day
        return HolidayISODate(year: birthYear, month: base.month, day: clampedDay)
    }

    private static func compactDateString(_ date: HolidayISODate) -> String {
        String(format: "%04d%02d%02d", date.year, date.month, date.day)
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

    private static func rainbowBoardSlug(for board: HolidayBoardGroup) -> String? {
        switch board {
        case .allInclusive: return "all-inclusive"
        case .fb: return "3-posilki"
        case .hb: return "2-posilki"
        case .bb: return "sniadania"
        case .ro: return "bez-wyzywienia"
        case .prog: return nil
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

    private static func queryRules(for canonicalHost: String) -> [String: QueryParamRule]? {
        switch canonicalHost {
        case "r.pl": return rainbowQueryRules
        case "dreamtours.pl": return dreamtoursQueryRules
        case "fly.pl": return flyQueryRules
        default: return nil
        }
    }

    private static func isAllowedQuery(in rawURL: String, canonicalHost: String) -> Bool {
        guard let queryStart = rawURL.firstIndex(of: "?") else { return true }
        let rawQuery = String(rawURL[rawURL.index(after: queryStart)...])
        guard !rawQuery.isEmpty, !rawQuery.contains("?") else { return false }
        if canonicalHost == "wakacje.pl" {
            return isAllowedWakacjeQuery(rawQuery)
        }
        guard let rules = queryRules(for: canonicalHost) else { return false }
        var keyCounts: [String: Int] = [:]
        let segments = rawQuery.split(separator: "&", omittingEmptySubsequences: false)
        guard segments.allSatisfy({ isAllowedQuerySegment($0, rules: rules, keyCounts: &keyCounts) }) else {
            return false
        }
        return satisfiesRequiredQueryKeys(keyCounts, for: canonicalHost)
    }

    private static func satisfiesRequiredQueryKeys(
        _ keyCounts: [String: Int],
        for canonicalHost: String
    ) -> Bool {
        guard canonicalHost == "fly.pl" else { return true }
        return keyCounts["adults", default: 0] == 1
    }

    private static func isAllowedWakacjeQuery(_ rawQuery: String) -> Bool {
        guard !rawQuery.contains("="), !rawQuery.contains("&") else { return false }
        let tokens = rawQuery.split(separator: ",", omittingEmptySubsequences: false)
        guard (4...5).contains(tokens.count) else { return false }
        let dateToken = String(tokens[0])
        let nightsToken = String(tokens[1])
        guard dateToken.hasPrefix("od-"),
              isISODatePattern(String(dateToken.dropFirst(3))),
              nightsToken.hasSuffix("-dni"),
              isIntegerInRange(String(nightsToken.dropLast(4)), range: 1...60),
              wakacjeBoardTokenSet.contains(String(tokens[2])),
              wakacjeAirportTokenSet.contains(String(tokens[3]))
        else {
            return false
        }
        guard tokens.count == 5 else { return true }
        return isValidWakacjeOccupancyToken(String(tokens[4]))
    }

    private static func isValidWakacjeOccupancyToken(_ token: String) -> Bool {
        if wakacjeAdultsTokenSet.contains(token) { return true }
        guard let remainder = stripWakacjeAdultsPrefix(from: token) else { return false }
        let parts = remainder.split(separator: "-", omittingEmptySubsequences: false)
        guard let countToken = parts.first,
              let childCount = wakacjeChildCount(from: String(countToken)),
              parts.count == childCount + 1
        else {
            return false
        }
        return parts.dropFirst().allSatisfy { isCompactDatePattern(String($0)) }
    }

    private static func stripWakacjeAdultsPrefix(from token: String) -> String? {
        guard let matched = wakacjeFamilyAdultsTokenSet.first(where: { token.hasPrefix("\($0)-") }) else {
            return nil
        }
        return String(token.dropFirst(matched.count + 1))
    }

    private static func wakacjeChildCount(from token: String) -> Int? {
        switch token {
        case "1dziecko": return 1
        case "2dzieci": return 2
        case "3dzieci": return 3
        case "4dzieci": return 4
        default: return nil
        }
    }

    private static func isAllowedQuerySegment(
        _ segment: Substring,
        rules: [String: QueryParamRule],
        keyCounts: inout [String: Int]
    ) -> Bool {
        guard let eqIdx = segment.firstIndex(of: "="), eqIdx > segment.startIndex else {
            return false
        }
        let key = String(segment[..<eqIdx])
        guard let rule = rules[key] else { return false }
        let nextCount = keyCounts[key, default: 0] + 1
        guard nextCount <= rule.maxOccurrences else { return false }
        let rawValue = String(segment[segment.index(after: eqIdx)...])
        guard let decoded = decodeQueryValueSinglePass(rawValue), rule.value.matches(decoded) else {
            return false
        }
        keyCounts[key] = nextCount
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
        guard digitPositions.allSatisfy({ (48...57).contains(bytes[$0]) }),
              let parsed = HolidayISODate.parse(value)
        else {
            return false
        }
        return isValidCalendarDate(year: parsed.year, month: parsed.month, day: parsed.day)
    }

    private static func isCompactDatePattern(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == 8, bytes.allSatisfy({ (48...57).contains($0) }) else {
            return false
        }
        guard let year = Int(value.prefix(4)),
              let month = Int(value.dropFirst(4).prefix(2)),
              let day = Int(value.suffix(2))
        else {
            return false
        }
        return isValidCalendarDate(year: year, month: month, day: day)
    }

    private static func isValidCalendarDate(year: Int, month: Int, day: Int) -> Bool {
        guard (1900...2100).contains(year), (1...12).contains(month) else { return false }
        return (1...daysInMonth(year: year, month: month)).contains(day)
    }

    private static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 2: return isLeapYear(year) ? 29 : 28
        case 4, 6, 9, 11: return 30
        default: return 31
        }
    }

    private static func isLeapYear(_ year: Int) -> Bool {
        year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
    }

    private static func isIntegerInRange(_ value: String, range: ClosedRange<Int>) -> Bool {
        guard !value.isEmpty,
              !(value.count > 1 && value.hasPrefix("0")),
              value.unicodeScalars.allSatisfy(isASCIIDigit),
              let number = Int(value)
        else {
            return false
        }
        return range.contains(number)
    }

    private static func isChildAgesList(_ value: String) -> Bool {
        let parts = value.split(separator: ",", omittingEmptySubsequences: false)
        guard (1...6).contains(parts.count) else { return false }
        return parts.allSatisfy { isIntegerInRange(String($0), range: 0...17) }
    }

    private static func isASCIIUpper(_ scalar: UnicodeScalar) -> Bool {
        (65...90).contains(scalar.value)
    }

    private static func isASCIILower(_ scalar: UnicodeScalar) -> Bool {
        (97...122).contains(scalar.value)
    }

    private static func isASCIIDigit(_ scalar: UnicodeScalar) -> Bool {
        (48...57).contains(scalar.value)
    }

    private static func isASCIILetter(_ scalar: UnicodeScalar) -> Bool {
        isASCIIUpper(scalar) || isASCIILower(scalar)
    }

    private static func isBoardScalar(_ scalar: UnicodeScalar) -> Bool {
        isASCIILetter(scalar) || isASCIIDigit(scalar) || scalar.value == 95 || scalar.value == 45
    }

    private static func isLowerSlugScalar(_ scalar: UnicodeScalar) -> Bool {
        isASCIILower(scalar) || isASCIIDigit(scalar) || scalar.value == 45
    }

    private static func isUpperTokenScalar(_ scalar: UnicodeScalar) -> Bool {
        isASCIIUpper(scalar) || isASCIIDigit(scalar) || scalar.value == 95 || scalar.value == 45
    }

    private static func isDigitsOnly(_ value: String) -> Bool {
        !value.isEmpty && value.unicodeScalars.allSatisfy(isASCIIDigit)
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
