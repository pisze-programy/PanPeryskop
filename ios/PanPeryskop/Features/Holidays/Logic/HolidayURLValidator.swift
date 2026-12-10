import Foundation

enum HolidayURLValidator: Sendable {
    private static let allowedOfferHosts: Set<String> = [
        "www.wakacje.pl",
        "wakacje.pl",
        "www.tui.pl",
        "tui.pl",
    ]

    private static let allowedImageHosts: Set<String> = [
        "i.wakacje.pl",
        "r.cdn.redgalaxy.com",
    ]

    static func validatedImageURL(_ raw: String) -> URL? {
        guard let url = parseHTTPS(raw),
              let host = url.host?.lowercased(),
              allowedImageHosts.contains(host)
        else {
            return nil
        }
        return url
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
        guard let url = parseHTTPS(raw),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = components.host?.lowercased(),
              allowedOfferHosts.contains(host),
              components.query == nil,
              components.fragment == nil
        else {
            return nil
        }
        return url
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

    private static func parseHTTPS(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              url.scheme?.lowercased() == "https",
              let host = url.host,
              !host.isEmpty
        else {
            return nil
        }
        return url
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
