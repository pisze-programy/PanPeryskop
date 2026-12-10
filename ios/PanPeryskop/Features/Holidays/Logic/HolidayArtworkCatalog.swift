import UIKit

enum HolidayArtworkCatalog: Sendable {
    private static let inspirationThemeAssetNames: [String: String] = [
        "style-all-inclusive": "holiday_insp_all_inclusive",
        "style-last-minute": "holiday_insp_last_minute",
        "style-exotic": "holiday_insp_exotic",
        "style-round-trip": "holiday_insp_round_trip",
        "style-winter-2026-2027": "holiday_insp_winter",
        "style-summer-2027": "holiday_insp_summer",
    ]

    private static let countryAssetNames: [String: String] = [
        "turcja": "holiday_country_turcja",
        "grecja": "holiday_country_grecja",
        "egipt": "holiday_country_egipt",
        "hiszpania": "holiday_country_hiszpania",
        "malta": "holiday_country_malta",
        "cypr": "holiday_country_cypr",
        "tunezja": "holiday_country_tunezja",
        "malediwy": "holiday_country_malediwy",
        "dominikana": "holiday_country_dominikana",
        "tanzania": "holiday_country_tanzania",
        "zanzibar": "holiday_country_tanzania",
        "tajlandia": "holiday_country_tajlandia",
        "emiraty arabskie": "holiday_country_emiraty",
        "zjednoczone emiraty arabskie": "holiday_country_emiraty",
        "wlochy": "holiday_country_wlochy",
        "chorwacja": "holiday_country_chorwacja",
        "portugalia": "holiday_country_portugalia",
        "bulgaria": "holiday_country_bulgaria",
        "albania": "holiday_country_albania",
        "maroko": "holiday_country_maroko",
        "kenia": "holiday_country_kenia",
        "meksyk": "holiday_country_meksyk",
        "sri lanka": "holiday_country_sri_lanka",
        "wyspy zielonego przyladka": "holiday_country_zielony_przyladek",
        "ziel. przyladek": "holiday_country_zielony_przyladek",
        "ziel przyladek": "holiday_country_zielony_przyladek",
        "seszele": "holiday_country_seszele",
        "mauritius": "holiday_country_mauritius",
    ]

    static func inspirationAssetName(for id: String) -> String? {
        inspirationThemeAssetNames[id]
    }

    static func countryAssetName(for country: String) -> String? {
        let key = PolishFuzzyMatcher.normalize(country)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return countryAssetNames[key]
    }

    static func assetName(for tile: HolidayInspirationTile) -> String? {
        if let themeAsset = inspirationAssetName(for: tile.id) {
            return themeAsset
        }
        guard let country = tile.flagCountry else { return nil }
        return countryAssetName(for: country)
    }

    static func bundledImage(forAssetName name: String?) -> UIImage? {
        guard let name, !name.isEmpty else { return nil }
        return UIImage(named: name)
    }
}
