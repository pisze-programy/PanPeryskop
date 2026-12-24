import Foundation

struct HolidayHotelGroup: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let primaryOffer: HolidayOffer
    let terms: [HolidayOffer]

    var hasMultipleTerms: Bool {
        terms.count > 1
    }

    var totalTermsCount: Int {
        let browseCount = terms.compactMap { $0.browseCapabilities?.termCount }.reduce(0, +)
        return max(terms.count, browseCount)
    }

    var needsLazyTermsFetch: Bool {
        totalTermsCount > terms.count
    }

    var hasDistinctBoards: Bool {
        guard let first = terms.first?.boardGroup else { return false }
        return terms.dropFirst().contains { $0.boardGroup != first }
    }

    var hasDistinctOrigins: Bool {
        guard let first = terms.first?.originCode.uppercased() else { return false }
        return terms.dropFirst().contains { $0.originCode.uppercased() != first }
    }

    static func group(_ sortedOffers: [HolidayOffer]) -> [HolidayHotelGroup] {
        var order: [String] = []
        order.reserveCapacity(sortedOffers.count)
        var buckets: [String: [HolidayOffer]] = [:]
        buckets.reserveCapacity(sortedOffers.count)

        for offer in sortedOffers {
            appendOffer(offer, order: &order, buckets: &buckets)
        }

        return order.compactMap { key in
            guard let offers = buckets[key], let primary = offers.first else { return nil }
            return HolidayHotelGroup(id: primary.id, primaryOffer: primary, terms: offers)
        }
    }

    private static func appendOffer(
        _ offer: HolidayOffer,
        order: inout [String],
        buckets: inout [String: [HolidayOffer]]
    ) {
        let key = groupKey(for: offer)
        if buckets[key] == nil {
            order.append(key)
        }
        buckets[key, default: []].append(offer)
    }

    static func groupKey(for offer: HolidayOffer) -> String {
        let country = PolishFuzzyMatcher.normalize(offer.country)
        let region = PolishFuzzyMatcher.normalize(offer.region)
        let hotel = PolishFuzzyMatcher.normalize(offer.hotelName)
        return "\(country)|\(region)|\(hotel)"
    }
}
