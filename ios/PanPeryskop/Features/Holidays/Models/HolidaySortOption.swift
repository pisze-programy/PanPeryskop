import Foundation

enum HolidaySortOption: String, CaseIterable, Identifiable, Hashable, Sendable {
    case recommended
    case cheapest
    case highestRated
    case earliestDeparture
    case biggestDiscount

    var id: String { rawValue }

    var label: String {
        switch self {
        case .recommended: return "Polecane"
        case .cheapest: return "Najtańsze"
        case .highestRated: return "Najwyżej oceniane"
        case .earliestDeparture: return "Najbliższy wylot"
        case .biggestDiscount: return "Największa zniżka"
        }
    }

    static func visibleOptions(
        showsDealsChip: Bool,
        currentSort: HolidaySortOption
    ) -> [HolidaySortOption] {
        allCases.filter { option in
            option != .biggestDiscount || showsDealsChip || currentSort == .biggestDiscount
        }
    }
}
