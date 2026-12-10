import Foundation

enum HolidayCoverRanker: Sendable {
    static let defaultCandidateLimit = 5
    private static let highRatingThreshold = 4.3
    private static let mediumRatingThreshold = 4.0
    private static let strongReviewsThreshold = 20

    private static let interiorKeywords: [String] = [
        "pokoj",
        "room",
        "lobby",
        "recepcja",
        "lazienka",
        "bathroom",
        "restauracja",
        "wnetrze",
    ]

    static func rankCoverCandidates(
        from offers: [HolidayOffer],
        limit: Int = defaultCandidateLimit
    ) -> [URL] {
        guard !offers.isEmpty, limit > 0 else { return [] }
        let maxStars = offers.map(\.stars).max() ?? 0
        let sorted = offers.sorted { lhs, rhs in
            compareCoverCandidates(lhs, rhs, maxStars: maxStars)
        }
        return pickDistinctURLs(from: sorted, limit: limit)
    }

    static func isInteriorImageURL(_ url: URL) -> Bool {
        let lowerPath = url.path.lowercased()
        return interiorKeywords.contains { lowerPath.contains($0) }
    }

    private static func compareCoverCandidates(
        _ lhs: HolidayOffer,
        _ rhs: HolidayOffer,
        maxStars: Int
    ) -> Bool {
        let leftStarRank = starTier(for: lhs, maxStars: maxStars)
        let rightStarRank = starTier(for: rhs, maxStars: maxStars)
        if leftStarRank != rightStarRank { return leftStarRank > rightStarRank }

        let leftRatingRank = ratingTier(for: lhs)
        let rightRatingRank = ratingTier(for: rhs)
        if leftRatingRank != rightRatingRank { return leftRatingRank > rightRatingRank }

        let leftImageRank = imageTier(for: lhs.imageURL)
        let rightImageRank = imageTier(for: rhs.imageURL)
        if leftImageRank != rightImageRank { return leftImageRank > rightImageRank }

        if lhs.pricePerPerson != rhs.pricePerPerson {
            return lhs.pricePerPerson > rhs.pricePerPerson
        }

        let leftBayesian = HolidayDiscoveryPlanner.bayesianScore(for: lhs)
        let rightBayesian = HolidayDiscoveryPlanner.bayesianScore(for: rhs)
        if leftBayesian != rightBayesian { return leftBayesian > rightBayesian }

        return lhs.id < rhs.id
    }

    private static func starTier(for offer: HolidayOffer, maxStars: Int) -> Int {
        if maxStars >= 5 {
            return offer.stars == 5 ? 1 : 0
        }
        return offer.stars == maxStars ? 1 : 0
    }

    private static func ratingTier(for offer: HolidayOffer) -> Int {
        let rating = offer.rating ?? 0
        let reviews = offer.reviewsCount ?? 0
        if rating >= highRatingThreshold && reviews >= strongReviewsThreshold {
            return 3
        }
        if rating >= highRatingThreshold {
            return 2
        }
        if rating >= mediumRatingThreshold {
            return 1
        }
        return 0
    }

    private static func imageTier(for url: URL) -> Int {
        if isInteriorImageURL(url) { return 0 }
        let host = url.host?.lowercased() ?? ""
        return host == "i.wakacje.pl" ? 2 : 1
    }

    private static func pickDistinctURLs(from sorted: [HolidayOffer], limit: Int) -> [URL] {
        var urls: [URL] = []
        var seenURLs: Set<String> = []
        var seenHotels: Set<String> = []

        for offer in sorted where urls.count < limit {
            appendCandidate(
                offer,
                requireUniqueHotel: true,
                seenURLs: &seenURLs,
                seenHotels: &seenHotels,
                into: &urls
            )
        }
        for offer in sorted where urls.count < limit {
            appendCandidate(
                offer,
                requireUniqueHotel: false,
                seenURLs: &seenURLs,
                seenHotels: &seenHotels,
                into: &urls
            )
        }
        return urls
    }

    private static func appendCandidate(
        _ offer: HolidayOffer,
        requireUniqueHotel: Bool,
        seenURLs: inout Set<String>,
        seenHotels: inout Set<String>,
        into urls: inout [URL]
    ) {
        let urlString = offer.imageURL.absoluteString
        guard !seenURLs.contains(urlString) else { return }
        let hotelKey = HolidayHotelGroup.groupKey(for: offer)
        if requireUniqueHotel && seenHotels.contains(hotelKey) { return }
        seenURLs.insert(urlString)
        seenHotels.insert(hotelKey)
        urls.append(offer.imageURL)
    }
}
