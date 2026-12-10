import Foundation

struct HolidayCollectionRow: Identifiable, Equatable, Hashable, Sendable {
    let group: HolidayHotelGroup
    let presentation: HolidayRowPresentation

    var id: String { group.id }
    var offer: HolidayOffer { group.primaryOffer }
}
