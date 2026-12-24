import Foundation

struct HolidayV2OriginManifestEntry: Codable, Identifiable, Hashable, Sendable {
    let code: String
    let city: String
    let name: String
    let country: String
    let tier: Int
    let offerCount: Int
    let hotelCount: Int
    let minPricePln: Int?
    let browsePath: String
    let calendarPath: String
    let termShards: [String]

    var id: String { code }

    func asOriginMeta(gen: String, updatedAt: Int64) -> HolidayOriginMeta {
        HolidayOriginMeta(
            code: code,
            city: city,
            name: name,
            country: country,
            tier: tier,
            gen: gen,
            etag: "",
            offerCount: offerCount,
            updatedAt: updatedAt
        )
    }
}

struct HolidayV2Manifest: Codable, Equatable, Sendable {
    let v: Int
    let enabled: Bool
    let disabledMessage: String?
    let gen: String
    let updatedAt: Int64
    let catalogPath: String
    let catalogEtag: String
    let seoSummaryPath: String
    let totalOffers: Int
    let totalHotels: Int
    let activeSources: [String]
    let origins: [HolidayV2OriginManifestEntry]

    func originEntry(for code: String) -> HolidayV2OriginManifestEntry? {
        let upper = code.uppercased()
        return origins.first { $0.code.uppercased() == upper }
    }

    func asLegacyManifest() -> HolidayManifest {
        HolidayManifest(
            v: v,
            enabled: enabled,
            disabledMessage: disabledMessage,
            updatedAt: updatedAt,
            origins: origins.map { $0.asOriginMeta(gen: gen, updatedAt: updatedAt) }
        )
    }
}

struct HolidayV2CatalogHotelTuple: Codable, Equatable, Hashable, Sendable {
    let hotelId: String
    let name: String
    let countryIdx: Int
    let regionIdx: Int
    let stars: Int
    let ratingX100: Int
    let reviewsCount: Int
    let imgPath: String
    let hotelSlug: String
    let hotelTagsMask: Int

    init(
        hotelId: String,
        name: String,
        countryIdx: Int,
        regionIdx: Int,
        stars: Int,
        ratingX100: Int,
        reviewsCount: Int,
        imgPath: String,
        hotelSlug: String,
        hotelTagsMask: Int
    ) {
        self.hotelId = hotelId
        self.name = name
        self.countryIdx = countryIdx
        self.regionIdx = regionIdx
        self.stars = stars
        self.ratingX100 = ratingX100
        self.reviewsCount = reviewsCount
        self.imgPath = imgPath
        self.hotelSlug = hotelSlug
        self.hotelTagsMask = hotelTagsMask
    }

    init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        hotelId = try container.decode(String.self)
        name = try container.decode(String.self)
        countryIdx = try container.decode(Int.self)
        regionIdx = try container.decode(Int.self)
        stars = try container.decode(Int.self)
        ratingX100 = try container.decode(Int.self)
        reviewsCount = try container.decode(Int.self)
        imgPath = try container.decode(String.self)
        hotelSlug = try container.decode(String.self)
        hotelTagsMask = try container.decode(Int.self)
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.unkeyedContainer()
        try container.encode(hotelId)
        try container.encode(name)
        try container.encode(countryIdx)
        try container.encode(regionIdx)
        try container.encode(stars)
        try container.encode(ratingX100)
        try container.encode(reviewsCount)
        try container.encode(imgPath)
        try container.encode(hotelSlug)
        try container.encode(hotelTagsMask)
    }
}

struct HolidayV2Catalog: Codable, Equatable, Sendable {
    let v: Int
    let gen: String
    let updatedAt: Int64
    let countries: [String]
    let regions: [String]
    let operators: [String]
    let boards: [String]
    let origins: [String]
    let sources: [String]
    let hotels: [HolidayV2CatalogHotelTuple]
}

struct HolidayV2TermsShard: Codable, Equatable, Sendable {
    let v: Int
    let gen: String
    let origin: String
    let shardKey: String
    let baseDay: String
    let count: Int
    let h: [Int]
    let or: [Int]?
    let src: [Int]
    let d: [Int]
    let ni: [Int]
    let b: [Int]
    let op: [Int]
    let z: [Int]
    let r: [Int]
    let u: [String]
    let fl: [Int]
    let oc: [Int]
    let sc: [Double]?
    let mp: [Int]?
}

struct HolidayV2BrowseShard: Codable, Equatable, Sendable {
    let v: Int
    let gen: String
    let origin: String
    let baseDay: String
    let count: Int
    let h: [Int]
    let or: [Int]?
    let src: [Int]
    let d: [Int]
    let ni: [Int]
    let b: [Int]
    let op: [Int]
    let z: [Int]
    let r: [Int]
    let u: [String]
    let fl: [Int]
    let oc: [Int]
    let sc: [Double]?
    let mp: [Int]?
    let tc: [Int]?
    let bm: [Int]?
    let fm: [Int]?
    let nm: [Int]?
    let lm: [Int]?
}

struct HolidayV2CalendarDayEntry: Codable, Equatable, Hashable, Sendable {
    let count: Int
    let minPrice: Int
    let minAiPrice: Int?
}

struct HolidayV2CalendarShard: Codable, Equatable, Sendable {
    let v: Int
    let gen: String
    let origin: String
    let updatedAt: Int64
    let days: [String: HolidayV2CalendarDayEntry]
}
