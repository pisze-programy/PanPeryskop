import Foundation

enum HolidayURLValidator: Sendable {
    private static let allowedOfferHosts: Set<String> = [
        "www.wakacje.pl",
        "wakacje.pl",
        "www.tui.pl",
        "tui.pl",
        "www.fly.pl",
        "fly.pl",
        "www.dreamtours.pl",
        "dreamtours.pl",
        "www.r.pl",
        "r.pl",
        "www.urlop.pl",
        "urlop.pl",
    ]

    private static let allowedRedirectHosts: Set<String> = [
        "panperyskop.app",
        "www.panperyskop.app",
        "api.panperyskop.app",
    ]

    private static let blockedHosts: Set<String> = [
        "fbsmaster.fly.pl",
    ]

    private static let allowedImageHosts: Set<String> = [
        "i.wakacje.pl",
        "wakacje.pl",
        "www.wakacje.pl",
        "r.cdn.redgalaxy.com",
        "r.dcs.redcdn.pl",
        "tui.pl",
        "www.tui.pl",
        "fly.pl",
        "www.fly.pl",
        "cdn.fly.pl",
        "static.fly.pl",
        "dreamtours.pl",
        "www.dreamtours.pl",
        "cdn.dreamtours.pl",
        "media.dreamtours.pl",
        "r.pl",
        "www.r.pl",
        "img.r.pl",
        "media.r.pl",
        "static.r.pl",
        "grafiki.r.pl",
        "dist-cdn.r.pl",
        "ir.r.pl",
        "urlop.pl",
        "www.urlop.pl",
        "cdn.urlop.pl",
        "img.urlop.pl",
        "static.urlop.pl",
    ]

    private static let allowedImageDomainSuffixes: [String] = [
        "merlinx.pl",
        "merlinx.eu",
        "giata.com",
        "giata.de",
        "giata-xml.com",
    ]

    private static let redirectPath = "/r/s"

    static func validatedImageURL(_ raw: String) -> URL? {
        guard let components = parseSafeHTTPSComponents(raw),
              let host = components.host?.lowercased(),
              !hasBlockedPath(components.path),
              isAllowedImageHost(host)
        else {
            return nil
        }
        return components.url
    }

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

    static func launchURL(for offer: HolidayOffer) -> URL {
        guard offer.sourceHost.lowercased() == "wakacje.pl",
              offer.nights > 0,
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

    static func validatedOfferURL(_ raw: String) -> URL? {
        guard let components = parseSafeHTTPSComponents(raw),
              let host = components.host?.lowercased(),
              components.fragment == nil,
              !isBlockedHost(host),
              !hasBlockedPath(components.path)
        else {
            return nil
        }
        if allowedRedirectHosts.contains(host) {
            return components.path == Self.redirectPath ? components.url : nil
        }
        guard allowedOfferHosts.contains(host),
              components.query == nil,
              hasNonRootPath(components.path)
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

    private static func isBlockedHost(_ host: String) -> Bool {
        blockedHosts.contains { matchesDomain(host, suffix: $0) }
    }

    private static func isAllowedImageHost(_ host: String) -> Bool {
        guard !isBlockedHost(host) else { return false }
        if allowedImageHosts.contains(host) { return true }
        if isFlyCDNHost(host) || isRainbowCDNHost(host) { return true }
        return allowedImageDomainSuffixes.contains { matchesDomain(host, suffix: $0) }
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

    private static func matchesDomain(_ host: String, suffix: String) -> Bool {
        host == suffix || host.hasSuffix(".\(suffix)")
    }

    private static func hasBlockedPath(_ path: String) -> Bool {
        let lower = path.lowercased()
        return lower.contains("/tester/") || lower.hasSuffix("/tester")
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
