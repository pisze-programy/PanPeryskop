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
