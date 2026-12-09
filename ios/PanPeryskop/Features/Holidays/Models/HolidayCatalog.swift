import Foundation

struct HolidayAirportOption: Identifiable, Hashable, Sendable {
    let code: String
    let city: String
    let name: String
    let country: String
    let tier: Int
    let offerCount: Int?

    var id: String { code }
    var isAllAirports: Bool { code == HolidayCatalog.allOriginCode }
    var isCrossBorder: Bool { country != "PL" && !isAllAirports }
}

enum HolidayDestinationGroup: String, CaseIterable, Identifiable, Sendable {
    case top5 = "TOP5"
    case topExotic = "TOP Egzotyka"
    case popular = "Popularne"

    var id: String { rawValue }
    var title: String { rawValue }
}

enum HolidayCatalog: Sendable {
    static let allOriginCode = "ALL"
    static let maxHorizonOffset = 365
    static let budgetStepsPLN: [Int] = Array(stride(from: 1_000, through: 12_000, by: 1_000))

    static let top5Countries: [String] = [
        "Egipt",
        "Grecja",
        "Hiszpania",
        "Portugalia",
        "Turcja",
    ]

    static let exoticCountries: Set<String> = [
        "Dominikana",
        "Emiraty Arabskie",
        "Jamajka",
        "Kenia",
        "Kuba",
        "Madagaskar",
        "Malediwy",
        "Mauritius",
        "Meksyk",
        "Oman",
        "Seszele",
        "Sri Lanka",
        "Tajlandia",
        "Tanzania",
        "Wietnam",
        "Wyspy Zielonego Przylądka",
        "Zanzibar",
        "Ziel. Przylądek",
    ]

    static let defaultAirports: [HolidayAirportOption] = [
        HolidayAirportOption(code: "WAW", city: "Warszawa", name: "Warszawa - Chopin", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "KTW", city: "Katowice", name: "Katowice", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "GDN", city: "Gdańsk", name: "Gdańsk", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "KRK", city: "Kraków", name: "Kraków", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "WRO", city: "Wrocław", name: "Wrocław", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "POZ", city: "Poznań", name: "Poznań", country: "PL", tier: 1, offerCount: nil),
        HolidayAirportOption(code: "WMI", city: "Warszawa-Modlin", name: "Warszawa - Modlin", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "RZE", city: "Rzeszów", name: "Rzeszów", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "LCJ", city: "Łódź", name: "Łódź", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "LUZ", city: "Lublin", name: "Lublin", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "RDO", city: "Warszawa-Radom", name: "Warszawa - Radom", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "BZG", city: "Bydgoszcz", name: "Bydgoszcz", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "SZZ", city: "Szczecin", name: "Szczecin", country: "PL", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "IEG", city: "Zielona Góra", name: "Zielona Góra", country: "PL", tier: 3, offerCount: nil),
        HolidayAirportOption(code: "SZY", city: "Olsztyn", name: "Olsztyn - Mazury", country: "PL", tier: 3, offerCount: nil),
        HolidayAirportOption(code: "BER", city: "Berlin", name: "Berlin", country: "DE", tier: 2, offerCount: nil),
        HolidayAirportOption(code: "PRG", city: "Praga", name: "Praga", country: "CZ", tier: 2, offerCount: nil),
    ]

    static let allAirportsOption = HolidayAirportOption(
        code: allOriginCode,
        city: "Wszystkie lotniska",
        name: "Wszystkie lotniska",
        country: "ALL",
        tier: 0,
        offerCount: nil
    )

    private static let cityIdToOriginCode: [String: String] = [
        "warszawa": "WAW",
        "warsaw": "WAW",
        "katowice": "KTW",
        "gdansk": "GDN",
        "trojmiasto": "GDN",
        "krakow": "KRK",
        "wroclaw": "WRO",
        "poznan": "POZ",
        "rzeszow": "RZE",
        "lodz": "LCJ",
        "lublin": "LUZ",
        "radom": "RDO",
        "bydgoszcz": "BZG",
        "szczecin": "SZZ",
        "zielona-gora": "IEG",
        "olsztyn": "SZY",
        "berlin": "BER",
        "praga": "PRG",
        "prague": "PRG",
    ]

    static func originCode(forCityId cityId: String) -> String {
        let key = PolishFuzzyMatcher.normalize(cityId)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: " ", with: "-")
        return cityIdToOriginCode[key] ?? allOriginCode
    }

    static func airportOptions(from manifestOrigins: [HolidayOriginMeta]) -> [HolidayAirportOption] {
        guard !manifestOrigins.isEmpty else {
            return [allAirportsOption] + defaultAirports
        }
        let byCode = Dictionary(
            manifestOrigins.map { ($0.code.uppercased(), $0) },
            uniquingKeysWith: { first, _ in first }
        )
        let allCount = byCode[allOriginCode]?.offerCount
        let allOption = HolidayAirportOption(
            code: allOriginCode,
            city: "Wszystkie lotniska",
            name: "Wszystkie lotniska",
            country: "ALL",
            tier: 0,
            offerCount: allCount
        )
        let specific = manifestOrigins
            .filter { $0.code.uppercased() != allOriginCode }
            .map { meta in
                HolidayAirportOption(
                    code: meta.code.uppercased(),
                    city: meta.city,
                    name: meta.name,
                    country: meta.country,
                    tier: meta.tier,
                    offerCount: meta.offerCount
                )
            }
        guard !specific.isEmpty else { return [allOption] + defaultAirports }
        return [allOption] + specific
    }

    static func displayCity(for originCode: String, in options: [HolidayAirportOption]) -> String {
        let upper = originCode.uppercased()
        if upper == allOriginCode { return "Wszystkie" }
        return options.first { $0.code == upper }?.city
            ?? defaultAirports.first { $0.code == upper }?.city
            ?? upper
    }

    static func destinationGroup(for country: String) -> HolidayDestinationGroup {
        if top5Countries.contains(country) { return .top5 }
        if exoticCountries.contains(country) { return .topExotic }
        return .popular
    }
}
