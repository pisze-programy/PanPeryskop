import Foundation

enum HolidayQuickChip: String, Identifiable, Equatable, Hashable, Sendable {
    case deals
    case allInclusive
    case fourStars
    case weekStay
    case halfBoard
    case programBoard
    case bedAndBreakfast
    case lastMinute
    case exotic

    var id: String { rawValue }

    var label: String {
        switch self {
        case .deals: return HolidayTripTypeFilter.deals.label
        case .allInclusive: return HolidayBoardFilter.allInclusive.label
        case .fourStars: return "Min. 4★"
        case .weekStay: return HolidayNightsBucket.week.label
        case .halfBoard: return HolidayBoardFilter.halfBoard.label
        case .programBoard: return HolidayBoardFilter.program.label
        case .bedAndBreakfast: return HolidayBoardFilter.bedAndBreakfast.label
        case .lastMinute: return HolidayTripTypeFilter.lastMinute.label
        case .exotic: return HolidayTripTypeFilter.exotic.label
        }
    }

    static let mainFeedOrder: [HolidayQuickChip] = [
        .deals,
        .allInclusive,
        .fourStars,
        .weekStay,
        .lastMinute,
        .exotic,
    ]

    static let collectionOrder: [HolidayQuickChip] = [
        .allInclusive,
        .fourStars,
        .weekStay,
        .halfBoard,
        .programBoard,
        .bedAndBreakfast,
        .lastMinute,
        .exotic,
    ]

    func isActive(in filter: HolidayFilterState) -> Bool {
        switch self {
        case .deals: return filter.tripTypes.contains(.deals)
        case .allInclusive: return filter.boards.contains(.allInclusive)
        case .fourStars: return filter.minStars == .fourPlus
        case .weekStay: return filter.nightsBuckets.contains(.week)
        case .halfBoard: return filter.boards.contains(.halfBoard)
        case .programBoard: return filter.boards.contains(.program)
        case .bedAndBreakfast: return filter.boards.contains(.bedAndBreakfast)
        case .lastMinute: return filter.tripTypes.contains(.lastMinute)
        case .exotic: return filter.tripTypes.contains(.exotic)
        }
    }

    func isSuperseded(in filter: HolidayFilterState) -> Bool {
        if isActive(in: filter) { return true }
        return self == .fourStars && filter.minStars != nil
    }

    func toggle(in filter: inout HolidayFilterState) {
        switch self {
        case .deals:
            toggleTripType(.deals, in: &filter)
        case .allInclusive:
            toggleBoard(.allInclusive, in: &filter)
        case .fourStars:
            filter.minStars = filter.minStars == .fourPlus ? nil : .fourPlus
        case .weekStay:
            toggleNights(.week, in: &filter)
        case .halfBoard:
            toggleBoard(.halfBoard, in: &filter)
        case .programBoard:
            toggleBoard(.program, in: &filter)
        case .bedAndBreakfast:
            toggleBoard(.bedAndBreakfast, in: &filter)
        case .lastMinute:
            toggleTripType(.lastMinute, in: &filter)
        case .exotic:
            toggleTripType(.exotic, in: &filter)
        }
    }

    func probeFilter(from base: HolidayFilterState) -> HolidayFilterState {
        var next = base
        switch self {
        case .deals:
            next.tripTypes.insert(.deals)
        case .allInclusive:
            next.boards = [.allInclusive]
        case .fourStars:
            next.minStars = .fourPlus
        case .weekStay:
            next.nightsBuckets = [.week]
        case .halfBoard:
            next.boards = [.halfBoard]
        case .programBoard:
            next.boards = [.program]
        case .bedAndBreakfast:
            next.boards = [.bedAndBreakfast]
        case .lastMinute:
            next.tripTypes.insert(.lastMinute)
        case .exotic:
            next.tripTypes.insert(.exotic)
        }
        return next
    }

    static func visibleInactiveChips(
        candidates: [HolidayQuickChip],
        offers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String,
        showsDealsChip: Bool,
        locked: Set<HolidayQuickChip> = []
    ) -> [HolidayQuickChip] {
        guard !offers.isEmpty else { return [] }
        return candidates.filter { chip in
            isCandidateVisible(
                chip,
                offers: offers,
                filter: filter,
                todayIso: todayIso,
                showsDealsChip: showsDealsChip,
                locked: locked
            )
        }
    }

    private static func isCandidateVisible(
        _ chip: HolidayQuickChip,
        offers: [HolidayOffer],
        filter: HolidayFilterState,
        todayIso: String,
        showsDealsChip: Bool,
        locked: Set<HolidayQuickChip>
    ) -> Bool {
        guard !locked.contains(chip), !chip.isSuperseded(in: filter) else { return false }
        if chip == .deals && !showsDealsChip { return false }
        let probe = chip.probeFilter(from: filter)
        return HolidayFiltering.hasMatchingOffer(offers, state: probe, todayIso: todayIso)
    }

    private func toggleTripType(_ type: HolidayTripTypeFilter, in filter: inout HolidayFilterState) {
        if filter.tripTypes.contains(type) {
            filter.tripTypes.remove(type)
        } else {
            filter.tripTypes.insert(type)
        }
    }

    private func toggleBoard(_ board: HolidayBoardFilter, in filter: inout HolidayFilterState) {
        if filter.boards.contains(board) {
            filter.boards.remove(board)
        } else {
            filter.boards.insert(board)
        }
    }

    private func toggleNights(_ bucket: HolidayNightsBucket, in filter: inout HolidayFilterState) {
        if filter.nightsBuckets.contains(bucket) {
            filter.nightsBuckets.remove(bucket)
        } else {
            filter.nightsBuckets.insert(bucket)
        }
    }
}
