import Foundation

struct HolidayProviderSpec: Sendable, Hashable {
    let host: String
    let sourceIndex: Int
    let idPrefix: String
    let canonicalOrigin: String
    let offerHosts: Set<String>
    let imageHosts: Set<String>
}

enum HolidayProviderRegistry: Sendable {
    static let flySourceIndex = 0
    static let redirectPath = "/r/s"

    static let providers: [HolidayProviderSpec] = [
        HolidayProviderSpec(
            host: "fly.pl",
            sourceIndex: 0,
            idPrefix: "fly",
            canonicalOrigin: "https://fly.pl",
            offerHosts: ["fly.pl", "www.fly.pl"],
            imageHosts: ["fly.pl", "www.fly.pl", "cdn.fly.pl", "static.fly.pl"]
        ),
        HolidayProviderSpec(
            host: "dreamtours.pl",
            sourceIndex: 1,
            idPrefix: "dt",
            canonicalOrigin: "https://dreamtours.pl",
            offerHosts: ["dreamtours.pl", "www.dreamtours.pl"],
            imageHosts: ["dreamtours.pl", "www.dreamtours.pl", "cdn.dreamtours.pl", "media.dreamtours.pl"]
        ),
        HolidayProviderSpec(
            host: "r.pl",
            sourceIndex: 2,
            idPrefix: "rpl",
            canonicalOrigin: "https://r.pl",
            offerHosts: ["r.pl", "www.r.pl"],
            imageHosts: [
                "r.pl",
                "www.r.pl",
                "img.r.pl",
                "media.r.pl",
                "static.r.pl",
                "grafiki.r.pl",
                "dist-cdn.r.pl",
                "ir.r.pl",
            ]
        ),
        HolidayProviderSpec(
            host: "wakacje.pl",
            sourceIndex: 3,
            idPrefix: "wk",
            canonicalOrigin: "https://www.wakacje.pl",
            offerHosts: ["wakacje.pl", "www.wakacje.pl"],
            imageHosts: ["i.wakacje.pl", "wakacje.pl", "www.wakacje.pl"]
        ),
        HolidayProviderSpec(
            host: "urlop.pl",
            sourceIndex: 4,
            idPrefix: "urlop",
            canonicalOrigin: "https://www.urlop.pl",
            offerHosts: ["urlop.pl", "www.urlop.pl"],
            imageHosts: ["urlop.pl", "www.urlop.pl", "cdn.urlop.pl", "img.urlop.pl", "static.urlop.pl"]
        ),
        HolidayProviderSpec(
            host: "tui.pl",
            sourceIndex: 5,
            idPrefix: "tui",
            canonicalOrigin: "https://www.tui.pl",
            offerHosts: ["tui.pl", "www.tui.pl"],
            imageHosts: ["r.cdn.redgalaxy.com", "r.dcs.redcdn.pl", "tui.pl", "www.tui.pl"]
        ),
    ]

    static let registrableHosts: Set<String> = Set(providers.map(\.host))

    static let allowedOfferHosts: Set<String> = providers.reduce(into: Set<String>()) { result, spec in
        result.formUnion(spec.offerHosts)
    }

    static let allowedImageHosts: Set<String> = providers.reduce(into: Set<String>()) { result, spec in
        result.formUnion(spec.imageHosts)
    }

    static let allowedImageDomainSuffixes: [String] = [
        "merlinx.pl",
        "merlinx.eu",
        "giata.com",
        "giata.de",
        "giata-xml.com",
    ]

    static let allowedRedirectHosts: Set<String> = [
        "panperyskop.app",
        "www.panperyskop.app",
        "api.panperyskop.app",
    ]

    static let blockedHosts: Set<String> = [
        "fbsmaster.fly.pl",
    ]

    static func provider(at sourceIndex: Int) -> HolidayProviderSpec? {
        guard providers.indices.contains(sourceIndex) else { return nil }
        return providers[sourceIndex]
    }

    static func provider(forOfferHost host: String) -> HolidayProviderSpec? {
        let lower = host.lowercased()
        return providers.first { $0.offerHosts.contains(lower) }
    }

    static func isBlockedHost(_ host: String) -> Bool {
        let lower = host.lowercased()
        return blockedHosts.contains { matchesDomain(lower, domain: $0) }
    }

    static func isHolidayDomain(_ host: String) -> Bool {
        let lower = host.lowercased()
        return registrableHosts.contains { matchesDomain(lower, domain: $0) }
    }

    static func matchesDomain(_ host: String, domain: String) -> Bool {
        host == domain || host.hasSuffix(".\(domain)")
    }
}
