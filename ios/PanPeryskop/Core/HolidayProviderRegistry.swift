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

    static func isBlockedHolidayURL(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), !host.isEmpty else { return false }
        if isBlockedHost(host) { return true }
        guard isHolidayDomain(host) else { return false }
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return true
        }
        return hasBlockedPath(components.percentEncodedPath)
    }

    static func hasBlockedPath(_ rawPath: String) -> Bool {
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
}
