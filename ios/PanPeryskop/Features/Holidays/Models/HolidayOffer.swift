import Foundation

enum HolidayBoardGroup: String, Codable, CaseIterable, Identifiable, Sendable, Hashable {
    case allInclusive = "all_inclusive"
    case fb
    case hb
    case bb
    case ro
    case prog

    var id: String { rawValue }

    var polishLabel: String {
        switch self {
        case .allInclusive: return "All Inclusive"
        case .fb: return "Trzy posiłki"
        case .hb: return "Dwa posiłki"
        case .bb: return "Śniadania"
        case .ro: return "Własne"
        case .prog: return "Zgodnie z programem"
        }
    }
}

enum HolidayCornerBadge: String, Codable, Sendable, Hashable {
    case drop
    case hot
    case allInclusive = "all_inclusive"
}

struct HolidaySignalFlags: OptionSet, Sendable, Hashable {
    let rawValue: Int

    static let opPromo = HolidaySignalFlags(rawValue: 1 << 0)
    static let histDrop = HolidaySignalFlags(rawValue: 1 << 1)
    static let lowest30d = HolidaySignalFlags(rawValue: 1 << 2)
    static let lastMinute = HolidaySignalFlags(rawValue: 1 << 3)
    static let multiSource = HolidaySignalFlags(rawValue: 1 << 4)
    static let newOffer = HolidaySignalFlags(rawValue: 1 << 5)
    static let firstMinute = HolidaySignalFlags(rawValue: 1 << 6)
}

struct HolidayOfferTag: OptionSet, Sendable, Hashable {
    let rawValue: Int

    static let lastMinute = HolidayOfferTag(rawValue: 1 << 0)
    static let firstMinute = HolidayOfferTag(rawValue: 1 << 1)
    static let top10 = HolidayOfferTag(rawValue: 1 << 2)
    static let cityBreak = HolidayOfferTag(rawValue: 1 << 3)
    static let ultraOr24hAllInclusive = HolidayOfferTag(rawValue: 1 << 4)
    static let exotic = HolidayOfferTag(rawValue: 1 << 5)
    static let agentReviewed = HolidayOfferTag(rawValue: 1 << 6)
    static let charterDirect = HolidayOfferTag(rawValue: 1 << 7)
    static let family = HolidayOfferTag(rawValue: 1 << 8)
    static let beachfront = HolidayOfferTag(rawValue: 1 << 9)
    static let roundTrip = HolidayOfferTag(rawValue: 1 << 10)
}

struct HolidayBrowseCapabilities: Codable, Equatable, Hashable, Sendable {
    let termCount: Int
    let boardMask: Int
    let flagsMask: Int
    let nightsMask: Int
    let hasLastMinute30d: Bool

    var signalFlags: HolidaySignalFlags {
        HolidaySignalFlags(rawValue: flagsMask)
    }

    var hasDealSignal: Bool {
        signalFlags.contains(.opPromo) || signalFlags.contains(.histDrop)
    }

    var hasLastMinute: Bool {
        hasLastMinute30d || signalFlags.contains(.lastMinute)
    }

    var hasFirstMinute: Bool {
        signalFlags.contains(.firstMinute)
    }

    func matches(board: HolidayBoardFilter) -> Bool {
        (boardMask & board.v2BitMask) != 0
    }

    func matches(nightsBucket: HolidayNightsBucket) -> Bool {
        (nightsMask & nightsBucket.v2BitMask) != 0
    }

    func merged(with other: HolidayBrowseCapabilities) -> HolidayBrowseCapabilities {
        HolidayBrowseCapabilities(
            termCount: termCount + other.termCount,
            boardMask: boardMask | other.boardMask,
            flagsMask: flagsMask | other.flagsMask,
            nightsMask: nightsMask | other.nightsMask,
            hasLastMinute30d: hasLastMinute30d || other.hasLastMinute30d
        )
    }
}

struct HolidayOffer: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let hotelName: String
    let country: String
    let region: String
    let operatorName: String
    let stars: Int
    let originCode: String
    let departureDate: String
    let nights: Int
    let boardGroup: HolidayBoardGroup
    let boardDescription: String
    let pricePerPerson: Int
    let imageURL: URL
    let offerURL: URL
    let sourceHost: String
    let score: Double
    let rating: Double?
    let reviewsCount: Int?
    let signalFlagsRaw: Int?
    let tagFlagsRaw: Int?
    let discountPercent: Int?
    let referencePricePLN: Int?
    let discountSource: String?
    let cornerBadge: HolidayCornerBadge?
    let operatorCount: Int?
    let maxOperatorPricePLN: Int?
    let browseCapabilities: HolidayBrowseCapabilities?
    let catalogHotelId: String?

    enum CodingKeys: String, CodingKey {
        case id
        case hotelName = "h"
        case country = "c"
        case region = "r"
        case operatorName = "o"
        case stars = "s"
        case originCode = "or"
        case departureDate = "d"
        case nights = "n"
        case boardGroup = "b"
        case boardDescription = "bd"
        case pricePerPerson = "z"
        case imageURL = "im"
        case offerURL = "u"
        case sourceHost = "sh"
        case score = "sc"
        case rating = "rt"
        case reviewsCount = "rc"
        case signalFlagsRaw = "fl"
        case tagFlagsRaw = "tg"
        case discountPercent = "dp"
        case referencePricePLN = "pp"
        case discountSource = "ds"
        case cornerBadge = "bg"
        case operatorCount = "oc"
        case maxOperatorPricePLN = "mp"
        case browseCapabilities = "bc"
        case catalogHotelId = "hid"
    }

    init(
        id: String,
        hotelName: String,
        country: String,
        region: String,
        operatorName: String,
        stars: Int,
        originCode: String,
        departureDate: String,
        nights: Int,
        boardGroup: HolidayBoardGroup,
        boardDescription: String,
        pricePerPerson: Int,
        imageURL: URL,
        offerURL: URL,
        sourceHost: String,
        score: Double,
        rating: Double? = nil,
        reviewsCount: Int? = nil,
        signalFlagsRaw: Int? = nil,
        tagFlagsRaw: Int? = nil,
        discountPercent: Int? = nil,
        referencePricePLN: Int? = nil,
        discountSource: String? = nil,
        cornerBadge: HolidayCornerBadge? = nil,
        operatorCount: Int? = nil,
        maxOperatorPricePLN: Int? = nil,
        browseCapabilities: HolidayBrowseCapabilities? = nil,
        catalogHotelId: String? = nil
    ) {
        self.id = id
        self.hotelName = hotelName
        self.country = country
        self.region = region
        self.operatorName = operatorName
        self.stars = stars
        self.originCode = originCode
        self.departureDate = departureDate
        self.nights = nights
        self.boardGroup = boardGroup
        self.boardDescription = boardDescription
        self.pricePerPerson = pricePerPerson
        self.imageURL = imageURL
        self.offerURL = offerURL
        self.sourceHost = sourceHost
        self.score = score
        self.rating = rating
        self.reviewsCount = reviewsCount
        self.signalFlagsRaw = signalFlagsRaw
        self.tagFlagsRaw = tagFlagsRaw
        self.discountPercent = discountPercent
        self.referencePricePLN = referencePricePLN
        self.discountSource = discountSource
        self.cornerBadge = cornerBadge
        self.operatorCount = operatorCount
        self.maxOperatorPricePLN = maxOperatorPricePLN
        self.browseCapabilities = browseCapabilities
        self.catalogHotelId = catalogHotelId
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        hotelName = try container.decode(String.self, forKey: .hotelName)
        country = try container.decode(String.self, forKey: .country)
        region = try container.decode(String.self, forKey: .region)
        operatorName = try container.decode(String.self, forKey: .operatorName)
        stars = try container.decode(Int.self, forKey: .stars)
        originCode = try container.decode(String.self, forKey: .originCode)
        departureDate = try container.decode(String.self, forKey: .departureDate)
        nights = try container.decode(Int.self, forKey: .nights)
        boardGroup = try container.decode(HolidayBoardGroup.self, forKey: .boardGroup)
        boardDescription = try container.decode(String.self, forKey: .boardDescription)
        pricePerPerson = try container.decode(Int.self, forKey: .pricePerPerson)

        let rawImage = try container.decode(String.self, forKey: .imageURL)
        guard let validImage = HolidayURLValidator.validatedImageURL(rawImage) else {
            throw DecodingError.dataCorruptedError(
                forKey: .imageURL,
                in: container,
                debugDescription: "Image URL must be valid HTTPS"
            )
        }
        imageURL = validImage

        let rawOffer = try container.decode(String.self, forKey: .offerURL)
        guard let validOffer = HolidayURLValidator.validatedOfferURL(rawOffer) else {
            throw DecodingError.dataCorruptedError(
                forKey: .offerURL,
                in: container,
                debugDescription: "Offer URL must be canonical HTTPS"
            )
        }
        offerURL = validOffer

        sourceHost = try container.decode(String.self, forKey: .sourceHost)
        score = try container.decode(Double.self, forKey: .score)
        rating = try container.decodeIfPresent(Double.self, forKey: .rating)
        reviewsCount = try container.decodeIfPresent(Int.self, forKey: .reviewsCount)
        signalFlagsRaw = try container.decodeIfPresent(Int.self, forKey: .signalFlagsRaw)
        tagFlagsRaw = try container.decodeIfPresent(Int.self, forKey: .tagFlagsRaw)
        discountPercent = try container.decodeIfPresent(Int.self, forKey: .discountPercent)
        referencePricePLN = try container.decodeIfPresent(Int.self, forKey: .referencePricePLN)
        discountSource = try container.decodeIfPresent(String.self, forKey: .discountSource)
        cornerBadge = try container.decodeIfPresent(HolidayCornerBadge.self, forKey: .cornerBadge)
        operatorCount = try container.decodeIfPresent(Int.self, forKey: .operatorCount)
        maxOperatorPricePLN = try container.decodeIfPresent(Int.self, forKey: .maxOperatorPricePLN)
        browseCapabilities = try container.decodeIfPresent(HolidayBrowseCapabilities.self, forKey: .browseCapabilities)
        catalogHotelId = try container.decodeIfPresent(String.self, forKey: .catalogHotelId)
    }

    var signalFlags: HolidaySignalFlags {
        HolidaySignalFlags(rawValue: signalFlagsRaw ?? 0)
    }

    var tagFlags: HolidayOfferTag {
        HolidayOfferTag(rawValue: tagFlagsRaw ?? 0)
    }

    var hasVerifiedDiscount: Bool {
        guard let discountPercent,
              discountPercent >= 10,
              let discountSource,
              let referencePricePLN,
              referencePricePLN - pricePerPerson >= 100
        else {
            return false
        }
        if discountSource == "hist" {
            return discountPercent <= 60
        }
        if discountSource == "op" {
            return discountPercent <= 75
        }
        return false
    }

    var isAllInclusive24h: Bool {
        boardGroup == .allInclusive && tagFlags.contains(.ultraOr24hAllInclusive)
    }

    var isRoundTrip: Bool {
        tagFlags.contains(.roundTrip)
    }

    var operatorSpreadSavingsPLN: Int? {
        guard let operatorCount,
              operatorCount >= 2,
              let maxOperatorPricePLN,
              maxOperatorPricePLN > pricePerPerson
        else {
            return nil
        }
        return maxOperatorPricePLN - pricePerPerson
    }

    func withMergedBrowseCapabilities(_ other: HolidayBrowseCapabilities?) -> HolidayOffer {
        guard let other else { return self }
        let merged = browseCapabilities?.merged(with: other) ?? other
        return HolidayOffer(
            id: id,
            hotelName: hotelName,
            country: country,
            region: region,
            operatorName: operatorName,
            stars: stars,
            originCode: originCode,
            departureDate: departureDate,
            nights: nights,
            boardGroup: boardGroup,
            boardDescription: boardDescription,
            pricePerPerson: pricePerPerson,
            imageURL: imageURL,
            offerURL: offerURL,
            sourceHost: sourceHost,
            score: score,
            rating: rating,
            reviewsCount: reviewsCount,
            signalFlagsRaw: signalFlagsRaw,
            tagFlagsRaw: tagFlagsRaw,
            discountPercent: discountPercent,
            referencePricePLN: referencePricePLN,
            discountSource: discountSource,
            cornerBadge: cornerBadge,
            operatorCount: operatorCount,
            maxOperatorPricePLN: maxOperatorPricePLN,
            browseCapabilities: merged,
            catalogHotelId: catalogHotelId
        )
    }
}

struct HolidayOriginMeta: Codable, Identifiable, Hashable, Sendable {
    let code: String
    let city: String
    let name: String
    let country: String
    let tier: Int
    let gen: String
    let etag: String
    let offerCount: Int
    let updatedAt: Int64

    var id: String { code }
}

struct HolidayManifest: Codable, Equatable, Sendable {
    let v: Int
    let enabled: Bool
    let disabledMessage: String?
    let updatedAt: Int64
    let origins: [HolidayOriginMeta]
}

struct LossyDecodable<Element: Decodable>: Decodable {
    let value: Element?

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        value = try? container.decode(Element.self)
    }
}

struct HolidayOriginSnapshot: Codable, Equatable, Sendable {
    let v: Int
    let origin: String
    let gen: String
    let updatedAt: Int64
    let offers: [HolidayOffer]

    enum CodingKeys: String, CodingKey {
        case v
        case origin
        case gen
        case updatedAt
        case offers
    }

    init(v: Int = 1, origin: String, gen: String, updatedAt: Int64, offers: [HolidayOffer]) {
        self.v = v
        self.origin = origin
        self.gen = gen
        self.updatedAt = updatedAt
        self.offers = offers
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        v = try container.decode(Int.self, forKey: .v)
        origin = try container.decodeIfPresent(String.self, forKey: .origin) ?? ""
        gen = try container.decode(String.self, forKey: .gen)
        updatedAt = try container.decode(Int64.self, forKey: .updatedAt)
        let decodedOffers = try container.decode([LossyDecodable<HolidayOffer>].self, forKey: .offers)
        offers = decodedOffers.compactMap(\.value)
    }
}
