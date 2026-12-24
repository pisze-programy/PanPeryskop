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

enum HolidayAirportPreset: String, CaseIterable, Identifiable, Hashable, Sendable {
    case all = "all"
    case poland = "poland"
    case crossBorder = "cross_border"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: return "Wszystkie (17: PL + BER + PRG)"
        case .poland: return "Cała Polska (15)"
        case .crossBorder: return "Przygraniczne (BER + PRG)"
        }
    }

    var shortLabel: String {
        switch self {
        case .all: return "Wszystkie"
        case .poland: return "Cała Polska"
        case .crossBorder: return "Przygraniczne"
        }
    }
}

enum HolidayDestinationGroup: String, CaseIterable, Identifiable, Sendable {
    case popular = "Popularne"
    case exotic = "Egzotyka"
    case other = "Pozostałe"

    var id: String { rawValue }
    var title: String { rawValue }
}

enum HolidayCatalog: Sendable {
    static let allOriginCode = "ALL"
    static let polandOriginCode = "PL15"
    static let maxHorizonOffset = 365
    static let budgetStepsPLN: [Int] = Array(stride(from: 1_000, through: 12_000, by: 1_000))

    static let popularCountryLimit = 6

    static let providerHosts: Set<String> = HolidayProviderRegistry.registrableHosts

    static let exoticCountries: Set<String> = [
        "Bahrajn",
        "Brazylia",
        "Dominikana",
        "Emiraty Arabskie",
        "Gambia",
        "Indie",
        "Indonezja",
        "Jamajka",
        "Katar",
        "Kenia",
        "Kolumbia",
        "Kostaryka",
        "Kuba",
        "Madagaskar",
        "Malediwy",
        "Malezja",
        "Mauritius",
        "Meksyk",
        "Oman",
        "Panama",
        "Polinezja Francuska",
        "Senegal",
        "Seszele",
        "Sri Lanka",
        "Tajlandia",
        "Tanzania",
        "Wietnam",
        "Wyspy Zielonego Przylądka",
        "Zanzibar",
        "ZEA",
        "Ziel. Przylądek",
        "Zielony Przylądek",
        "Zjednoczone Emiraty Arabskie",
    ]

    private static let exoticCountryNorms: Set<String> = Set(
        exoticCountries.map { PolishFuzzyMatcher.normalize($0) }
    )

    static func isExoticCountry(_ country: String) -> Bool {
        exoticCountryNorms.contains(PolishFuzzyMatcher.normalize(country))
    }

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

    static let knownOriginCodes: Set<String> = Set(defaultAirports.map(\.code))
    static let polishOriginCodes: Set<String> = Set(defaultAirports.filter { !$0.isCrossBorder }.map(\.code))
    static let crossBorderOriginCodes: Set<String> = Set(defaultAirports.filter(\.isCrossBorder).map(\.code))

    static func originCodes(for preset: HolidayAirportPreset) -> Set<String> {
        switch preset {
        case .all: return []
        case .poland: return polishOriginCodes
        case .crossBorder: return crossBorderOriginCodes
        }
    }

    static func normalizedOriginSelection(_ codes: Set<String>) -> Set<String> {
        let expanded = expandOriginCodes(codes)
        return expanded == knownOriginCodes ? [] : expanded
    }

    private static func expandOriginCodes(_ codes: Set<String>) -> Set<String> {
        var result: Set<String> = []
        for raw in codes {
            insertNormalizedOrigin(raw, into: &result)
        }
        return result
    }

    private static func insertNormalizedOrigin(_ raw: String, into result: inout Set<String>) {
        let upper = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard upper != allOriginCode, APIClient.isValidHolidayOriginCode(upper) else { return }
        if upper == polandOriginCode {
            result.formUnion(polishOriginCodes)
            return
        }
        result.insert(upper)
    }

    static func fetchOriginCodes(
        for selectedCodes: Set<String>,
        in options: [HolidayAirportOption]
    ) -> [String] {
        let normalized = normalizedOriginSelection(selectedCodes)
        if normalized.isEmpty || normalized == polishOriginCodes {
            return [allOriginCode]
        }
        let ordered = orderedOriginCodes(normalized, in: options)
        return ordered.isEmpty ? [allOriginCode] : ordered
    }

    static func v2OriginCodes(
        for selectedCodes: Set<String>,
        in options: [HolidayAirportOption]
    ) -> [String] {
        let normalized = normalizedOriginSelection(selectedCodes)
        if normalized.isEmpty {
            return [allOriginCode]
        }
        if normalized == polishOriginCodes {
            return [polandOriginCode]
        }
        let ordered = orderedOriginCodes(normalized, in: options)
        return ordered.isEmpty ? [allOriginCode] : ordered
    }

    static func activeAirportPreset(for codes: Set<String>) -> HolidayAirportPreset? {
        let normalized = normalizedOriginSelection(codes)
        if normalized.isEmpty { return .all }
        if normalized == polishOriginCodes { return .poland }
        if normalized == crossBorderOriginCodes { return .crossBorder }
        return nil
    }

    private static let cityIdToOriginCode: [String: String] = [
        "warszawa": "WAW",
        "warsaw": "WAW",
        "katowice": "KTW",
        "gdansk": "GDN",
        "gdynia": "GDN",
        "sopot": "GDN",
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
        "koszalin": "SZZ",
        "kolobrzeg": "SZZ",
        "zielona-gora": "IEG",
        "olsztyn": "SZY",
        "bialystok": "SZY",
        "berlin": "BER",
        "praga": "PRG",
        "prague": "PRG",
    ]

    static func originCode(forCityId cityId: String) -> String {
        let key = normalizedCityKey(cityId)
        return cityIdToOriginCode[key] ?? allOriginCode
    }

    @MainActor
    static func resolvedOriginCode(forCityId cityId: String) -> String {
        let key = normalizedCityKey(cityId)
        if let airport = CatalogueStore.shared.catalogue.city(id: key)?.airports.first?.uppercased(),
           knownOriginCodes.contains(airport)
        {
            return airport
        }
        return cityIdToOriginCode[key] ?? allOriginCode
    }

    static func orderedOriginCodes(
        _ codes: Set<String>,
        in options: [HolidayAirportOption]
    ) -> [String] {
        let normalized = codes
            .map { $0.uppercased() }
            .filter { $0 != allOriginCode && APIClient.isValidHolidayOriginCode($0) }
        let unique = Set(normalized)
        let rankByCode = Dictionary(
            options.enumerated().map { ($0.element.code.uppercased(), $0.offset) },
            uniquingKeysWith: { first, _ in first }
        )
        return unique.sorted { lhs, rhs in
            let leftRank = rankByCode[lhs] ?? Int.max
            let rightRank = rankByCode[rhs] ?? Int.max
            if leftRank != rightRank { return leftRank < rightRank }
            return lhs < rhs
        }
    }

    static func displayOriginsLabel(
        for codes: Set<String>,
        in options: [HolidayAirportOption]
    ) -> String {
        if let preset = activeAirportPreset(for: codes) {
            return preset.shortLabel
        }
        let ordered = orderedOriginCodes(codes, in: options)
        guard let first = ordered.first else { return "Wszystkie" }
        let firstCity = displayCity(for: first, in: options)
        guard ordered.count > 1 else { return firstCity }
        return "\(firstCity) +\(ordered.count - 1)"
    }

    static func airportRowTitle(for option: HolidayAirportOption) -> String {
        if option.isAllAirports { return "Wszystkie lotniska" }
        let label = airportDisplayName(for: option)
        return "\(label) (\(option.code))"
    }

    private static func airportDisplayName(for option: HolidayAirportOption) -> String {
        switch option.code {
        case "WMI": return "Warszawa-Modlin"
        case "RDO": return "Warszawa-Radom"
        default: return option.city
        }
    }

    private static func normalizedCityKey(_ cityId: String) -> String {
        PolishFuzzyMatcher.normalize(cityId)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: " ", with: "-")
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
            .filter { !isAggregateOriginCode($0.code) }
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

    static func airportOptions(from manifestOrigins: [HolidayV2OriginManifestEntry]) -> [HolidayAirportOption] {
        guard !manifestOrigins.isEmpty else {
            return [allAirportsOption] + defaultAirports
        }
        let byCode = Dictionary(
            manifestOrigins.map { ($0.code.uppercased(), $0) },
            uniquingKeysWith: { first, _ in first }
        )
        let allOption = HolidayAirportOption(
            code: allOriginCode,
            city: "Wszystkie lotniska",
            name: "Wszystkie lotniska",
            country: "ALL",
            tier: 0,
            offerCount: byCode[allOriginCode]?.offerCount
        )
        let specific = manifestOrigins
            .filter { !isAggregateOriginCode($0.code) }
            .map { entry in
                HolidayAirportOption(
                    code: entry.code.uppercased(),
                    city: entry.city,
                    name: entry.name,
                    country: entry.country,
                    tier: entry.tier,
                    offerCount: entry.offerCount
                )
            }
        guard !specific.isEmpty else { return [allOption] + defaultAirports }
        return [allOption] + specific
    }

    private static func isAggregateOriginCode(_ code: String) -> Bool {
        let upper = code.uppercased()
        return upper == allOriginCode || upper == polandOriginCode
    }

    static func displayCity(for originCode: String, in options: [HolidayAirportOption]) -> String {
        let upper = originCode.uppercased()
        if upper == allOriginCode { return "Wszystkie" }
        return options.first { $0.code == upper }?.city
            ?? defaultAirports.first { $0.code == upper }?.city
            ?? upper
    }

    static func destinationGroup(for country: String, isTopPopular: Bool = false) -> HolidayDestinationGroup {
        if isExoticCountry(country) { return .exotic }
        return isTopPopular ? .popular : .other
    }
}
