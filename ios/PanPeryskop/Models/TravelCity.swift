import Foundation

struct TravelCity: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let namePl: String
    let country: String
    let countryCode: String
    let lat: Double
    let lng: Double
    /// 1 = the most expensive band. Drives the zoom ladder and the pin ring.
    let bandRank: Int
    let costUsd: Int
    let population: Int
    let imageUrl: String
    let imageLargeUrl: String
    let imageCredit: CityImageCredit?
    let videoUrl: String?
    let nearby: [String]
    let next: [String]
    let similar: [String]
    let facts: CityFacts
    /// The airports that serve the city, independent of the selected day.
    let airports: [String]
    let reachable: Bool
    var scheduleConfirmed: Bool? = nil
    let connections: [CityConnection]
    let season: [CitySeasonMonth]?

    var seasonMonths: [CitySeasonMonth] { season ?? [] }

    /// Map zoom that covers the built-up area. The window doubles per zoom step
    /// down; the base step is the ~6.4 km that a zoom of 11 shows in the mini
    /// frame. The area scales with the square root of the population.
    private var staysZoomBase: Int {
        let diameterKm = max(1, Double(population).squareRoot() / 55)
        let steps = Int((log2(diameterKm / 6.4)).rounded())
        return min(13, max(7, 11 - steps))
    }

    var staysMiniZoom: Int { min(14, staysZoomBase + 1) }
    var staysSheetZoom: Int { staysZoomBase }
}

struct CitySeasonMonth: Codable, Equatable, Identifiable {
    let month: Int
    let nights: Int
    let index: Double
    let tempC: Double
    let precipMm: Double
    let sun: Double
    let weather: Int

    var id: Int { month }
}

struct CityFacts: Codable, Equatable {
    let costLocalUsd: Int
    let internetMbps: Int
    let tempNowC: Double
    let humidityNow: Int
    let airQualityNow: Int
    let airQualityYear: Int
    let safety: Double?
    let cleanliness: Double?
    let fun: Double?
    let nightlife: Double?
    let walkability: Double?
    let healthcare: Double?
    let english: Double?
    let lgbtFriendly: Double?
    let femaleFriendly: Double?
    let overall: Double?
}

extension TravelCity {
    var displayName: String { namePl.isEmpty ? name : namePl }
    /// The served thumb (the scaling flow's second step).
    var thumbURL: URL? { URL(string: imageUrl) }
    /// The served large image (the scaling flow's last step).
    var heroURL: URL? { URL(string: imageLargeUrl) }

    func countryName(language: String) -> String {
        CountryNames.name(countryCode, language: language) ?? country
    }
}

struct CityImageCredit: Codable, Equatable {
    let photoUrl: String
    let author: String
    let authorUrl: String
}

struct CityConnection: Codable, Equatable {
    let iata: String
    let carriers: [String]
    var scheduleConfirmed: Bool? = nil
}

struct TravelCitiesResponse: Codable {
    let cities: [TravelCity]
}
