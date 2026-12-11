import Foundation

enum HolidayScoring: Sendable {
    static let bayesianPriorMean: Double = 3.8
    static let bayesianPriorReviews: Double = 50.0
    static let minimumHighQualityBayesianRating: Double = 4.2

    static func bayesianRating(rating: Double?, reviewsCount: Int?) -> Double? {
        guard let rating, rating.isFinite, rating > 0 else { return nil }
        let clampedRating = min(5.0, rating)
        let count = Double(max(0, reviewsCount ?? 0))
        return (count * clampedRating + bayesianPriorReviews * bayesianPriorMean) / (count + bayesianPriorReviews)
    }

    static func bayesianRating(for offer: HolidayOffer) -> Double? {
        bayesianRating(rating: offer.rating, reviewsCount: offer.reviewsCount)
    }

    static func compareHighestRated(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        let leftBayesian = bayesianRating(for: lhs) ?? -1
        let rightBayesian = bayesianRating(for: rhs) ?? -1
        if leftBayesian != rightBayesian { return leftBayesian > rightBayesian }
        let leftReviews = max(0, lhs.reviewsCount ?? 0)
        let rightReviews = max(0, rhs.reviewsCount ?? 0)
        if leftReviews != rightReviews { return leftReviews > rightReviews }
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        return lhs.id < rhs.id
    }

    static func compareRecommended(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        let leftBayesian = bayesianRating(for: lhs) ?? -1
        let rightBayesian = bayesianRating(for: rhs) ?? -1
        if leftBayesian != rightBayesian { return leftBayesian > rightBayesian }
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        return lhs.id < rhs.id
    }
}
