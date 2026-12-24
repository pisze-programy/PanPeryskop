import SwiftUI

enum CalendarCountUnit: Equatable, Hashable, Sendable {
    case events
    case offers

    func countLabel(_ count: Int) -> String {
        "\(count) \(word(for: count))"
    }

    private func word(for count: Int) -> String {
        switch self {
        case .events:
            return Self.eventsWord(count)
        case .offers:
            return Self.offersWord(count)
        }
    }

    private static func eventsWord(_ count: Int) -> String {
        if count == 1 { return "wydarzenie" }
        let lastTwo = abs(count) % 100
        if (12...14).contains(lastTwo) { return "wydarzeń" }
        switch abs(count) % 10 {
        case 2, 3, 4: return "wydarzenia"
        default: return "wydarzeń"
        }
    }

    private static func offersWord(_ count: Int) -> String {
        if count == 1 { return "oferta" }
        let lastTwo = abs(count) % 100
        if (12...14).contains(lastTwo) { return "ofert" }
        switch abs(count) % 10 {
        case 2, 3, 4: return "oferty"
        default: return "ofert"
        }
    }
}

struct CalendarDayCell: Identifiable, Equatable, Sendable {
    let id: String
    let dayNumber: Int
    let isoDay: String
    let offset: Int?
    let eventCount: Int?
    let minPricePLN: Int?
    let isToday: Bool

    init(
        id: String,
        dayNumber: Int,
        isoDay: String,
        offset: Int?,
        eventCount: Int?,
        minPricePLN: Int? = nil,
        isToday: Bool
    ) {
        self.id = id
        self.dayNumber = dayNumber
        self.isoDay = isoDay
        self.offset = offset
        self.eventCount = eventCount
        self.minPricePLN = minPricePLN
        self.isToday = isToday
    }

    var isInHorizon: Bool { offset != nil }
}

struct CalendarMonthModel: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let leadingBlanks: Int
    let days: [CalendarDayCell]
    let totalEvents: Int?

    var hasAnyEventCount: Bool {
        days.contains { $0.eventCount != nil }
    }

    var hasAnyMinPrice: Bool {
        days.contains { $0.minPricePLN != nil }
    }
}

struct CalendarCellEdges: Equatable, Sendable {
    let connectsLeft: Bool
    let connectsRight: Bool
}

enum CalendarDayHighlight: Equatable, Sendable {
    case none
    case single
    case rangeStart
    case rangeMiddle
    case rangeEnd

    var isSolidCap: Bool {
        self == .single || self == .rangeStart || self == .rangeEnd
    }
}

enum CalendarSelection: Equatable, Sendable {
    case single(Int)
    case range(DayRange)

    func highlight(for offset: Int?) -> CalendarDayHighlight {
        guard let offset else { return .none }
        switch self {
        case .single(let selected):
            return offset == selected ? .single : .none
        case .range(let range):
            return Self.rangeHighlight(for: offset, in: range)
        }
    }

    private static func rangeHighlight(for offset: Int, in range: DayRange) -> CalendarDayHighlight {
        guard !range.isDefaultOpen else { return .none }
        guard let end = range.endOffset else {
            return openRangeHighlight(for: offset, startOffset: range.startOffset)
        }
        return boundedRangeHighlight(for: offset, startOffset: range.startOffset, endOffset: end)
    }

    private static func openRangeHighlight(for offset: Int, startOffset: Int) -> CalendarDayHighlight {
        if offset == startOffset { return .rangeStart }
        return offset > startOffset ? .rangeMiddle : .none
    }

    private static func boundedRangeHighlight(
        for offset: Int,
        startOffset: Int,
        endOffset: Int
    ) -> CalendarDayHighlight {
        if endOffset <= startOffset {
            return offset == startOffset ? .single : .none
        }
        if offset == startOffset { return .rangeStart }
        if offset == endOffset { return .rangeEnd }
        if offset > startOffset && offset < endOffset { return .rangeMiddle }
        return .none
    }
}

struct CalendarMonthGrid: View {
    let month: CalendarMonthModel
    let selection: CalendarSelection
    let countUnit: CalendarCountUnit
    let onSelectDay: (Int) -> Void

    @Environment(\.region) private var region

    init(
        month: CalendarMonthModel,
        selection: CalendarSelection,
        countUnit: CalendarCountUnit = .events,
        onSelectDay: @escaping (Int) -> Void
    ) {
        self.month = month
        self.selection = selection
        self.countUnit = countUnit
        self.onSelectDay = onSelectDay
    }

    static let weekdaySymbols = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"]
    static let columnCount = 7

    static var gridColumns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 0), count: columnCount)
    }

    private static let cellHeight: CGFloat = 44
    private static let priceCellHeight: CGFloat = 54
    private static let rowSpacing: CGFloat = Theme.Spacing.xs
    private static let capCornerRadius: CGFloat = 10
    private static let capHorizontalInset: CGFloat = 2
    private static let todayBorderWidth: CGFloat = 1.5
    private static let rangeTrackOpacity: Double = 0.16

    private var resolvedCellHeight: CGFloat {
        month.hasAnyMinPrice ? Self.priceCellHeight : Self.cellHeight
    }

    private enum CalendarGridSlot: Identifiable {
        case blank(Int)
        case day(Int, CalendarDayCell)

        var id: String {
            switch self {
            case .blank(let index): return "blank-\(index)"
            case .day(_, let cell): return cell.id
            }
        }
    }

    private struct HorizonIndex {
        var offsetByIso: [String: Int] = [:]
        var monthStarts: [Date] = []
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            monthHeader
            dayGrid
        }
    }

    private var monthHeader: some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.s) {
            Text(month.title)
                .font(.headline.weight(.bold))
                .foregroundStyle(.primary)
            Spacer(minLength: 0)
            monthEventsLabel
        }
    }

    @ViewBuilder
    private var monthEventsLabel: some View {
        if let totalEvents = month.totalEvents {
            Text(Self.countLabel(totalEvents, unit: countUnit))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private var dayGrid: some View {
        LazyVGrid(columns: Self.gridColumns, spacing: Self.rowSpacing) {
            ForEach(gridSlots) { slot in
                slotView(slot)
            }
        }
    }

    private var gridSlots: [CalendarGridSlot] {
        let blanks = (0..<month.leadingBlanks).map { CalendarGridSlot.blank($0) }
        let days = month.days.enumerated().map { CalendarGridSlot.day($0.offset, $0.element) }
        return blanks + days
    }

    @ViewBuilder
    private func slotView(_ slot: CalendarGridSlot) -> some View {
        switch slot {
        case .blank:
            Color.clear.frame(height: resolvedCellHeight)
        case .day(let dayIndex, let cell):
            dayCell(cell, dayIndex: dayIndex)
        }
    }

    private func dayCell(_ cell: CalendarDayCell, dayIndex: Int) -> some View {
        let highlight = selection.highlight(for: cell.offset)
        let edges = Self.cellEdges(dayIndex: dayIndex, in: month)
        return Button {
            selectCell(cell)
        } label: {
            dayCellLabel(cell, highlight: highlight, edges: edges)
        }
        .buttonStyle(.plain)
        .disabled(!cell.isInHorizon)
    }

    private func selectCell(_ cell: CalendarDayCell) {
        guard let offset = cell.offset else { return }
        onSelectDay(offset)
    }

    private func dayCellLabel(
        _ cell: CalendarDayCell,
        highlight: CalendarDayHighlight,
        edges: CalendarCellEdges
    ) -> some View {
        VStack(spacing: month.hasAnyMinPrice ? 1 : 2) {
            Text("\(cell.dayNumber)")
                .font(.subheadline.weight(dayWeight(for: cell, highlight: highlight)))
                .monospacedDigit()
                .foregroundStyle(dayTextColor(for: cell, highlight: highlight))
            dayMetaStack(for: cell, highlight: highlight)
        }
        .frame(maxWidth: .infinity, minHeight: resolvedCellHeight)
        .background(dayCellBackground(highlight: highlight, edges: edges))
        .overlay(todayOutline(for: cell, highlight: highlight))
        .opacity(cell.isInHorizon ? 1 : 0.3)
        .contentShape(Rectangle())
    }

    private func dayCellBackground(
        highlight: CalendarDayHighlight,
        edges: CalendarCellEdges
    ) -> some View {
        ZStack {
            rangeTrack(highlight: highlight, edges: edges)
            solidCap(highlight: highlight)
        }
    }

    @ViewBuilder
    private func rangeTrack(
        highlight: CalendarDayHighlight,
        edges: CalendarCellEdges
    ) -> some View {
        switch highlight {
        case .none, .single:
            EmptyView()
        case .rangeStart:
            halfTrack(isTrailing: true, visible: edges.connectsRight)
        case .rangeEnd:
            halfTrack(isTrailing: false, visible: edges.connectsLeft)
        case .rangeMiddle:
            middleTrack(edges: edges)
        }
    }

    @ViewBuilder
    private func halfTrack(isTrailing: Bool, visible: Bool) -> some View {
        if visible {
            HStack(spacing: 0) {
                isTrailing ? Color.clear : rangeTrackColor
                isTrailing ? rangeTrackColor : Color.clear
            }
        }
    }

    private func middleTrack(edges: CalendarCellEdges) -> some View {
        let leadingRadius: CGFloat = edges.connectsLeft ? 0 : Self.capCornerRadius
        let trailingRadius: CGFloat = edges.connectsRight ? 0 : Self.capCornerRadius
        return UnevenRoundedRectangle(
            topLeadingRadius: leadingRadius,
            bottomLeadingRadius: leadingRadius,
            bottomTrailingRadius: trailingRadius,
            topTrailingRadius: trailingRadius,
            style: .continuous
        )
        .fill(rangeTrackColor)
        .padding(.leading, edges.connectsLeft ? 0 : Self.capHorizontalInset)
        .padding(.trailing, edges.connectsRight ? 0 : Self.capHorizontalInset)
    }

    @ViewBuilder
    private func solidCap(highlight: CalendarDayHighlight) -> some View {
        if highlight.isSolidCap {
            RoundedRectangle(cornerRadius: Self.capCornerRadius, style: .continuous)
                .fill(Color.accentColor)
                .padding(.horizontal, Self.capHorizontalInset)
        }
    }

    @ViewBuilder
    private func todayOutline(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if cell.isToday && cell.isInHorizon && highlight == .none {
            RoundedRectangle(cornerRadius: Self.capCornerRadius, style: .continuous)
                .inset(by: Self.todayBorderWidth / 2)
                .stroke(Color.accentColor, lineWidth: Self.todayBorderWidth)
                .padding(.horizontal, Self.capHorizontalInset)
        }
    }

    @ViewBuilder
    private func dayMetaStack(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if month.hasAnyMinPrice {
            minPriceLabel(for: cell, highlight: highlight)
            compactSecondaryCountLabel(for: cell, highlight: highlight)
        } else {
            countLabel(for: cell, highlight: highlight)
        }
    }

    @ViewBuilder
    private func minPriceLabel(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if let price = cell.minPricePLN {
            Text(Self.compactPriceText(price, region: region))
                .font(.system(size: 9, weight: .semibold).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .padding(.horizontal, 2)
                .foregroundStyle(priceTextColor(highlight: highlight))
        } else {
            Text("·")
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(countTextColor(count: 0, highlight: highlight))
                .opacity(cell.isInHorizon ? 1 : 0)
        }
    }

    @ViewBuilder
    private func compactSecondaryCountLabel(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if let count = cell.eventCount, count > 0 {
            Text(Self.compactCountText(count))
                .font(.system(size: 8, weight: .medium).monospacedDigit())
                .lineLimit(1)
                .foregroundStyle(secondaryCountColor(highlight: highlight))
        } else if month.hasAnyEventCount {
            Text("·")
                .font(.system(size: 8, weight: .medium))
                .hidden()
        }
    }

    @ViewBuilder
    private func countLabel(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if let count = cell.eventCount {
            Text(Self.compactCountText(count))
                .font(.system(size: 10, weight: .semibold).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(countTextColor(count: count, highlight: highlight))
        } else if month.hasAnyEventCount {
            Text("·")
                .font(.system(size: 10, weight: .semibold))
                .hidden()
        }
    }

    private func priceTextColor(highlight: CalendarDayHighlight) -> Color {
        highlight.isSolidCap ? Color.white.opacity(0.95) : .accentColor
    }

    private func secondaryCountColor(highlight: CalendarDayHighlight) -> Color {
        highlight.isSolidCap ? Color.white.opacity(0.75) : .secondary
    }

    private var rangeTrackColor: Color {
        Color.accentColor.opacity(Self.rangeTrackOpacity)
    }

    private func dayWeight(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> Font.Weight {
        if highlight.isSolidCap || cell.isToday { return .bold }
        return .medium
    }

    private func dayTextColor(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> Color {
        if highlight.isSolidCap { return .white }
        if cell.isToday && cell.isInHorizon { return .accentColor }
        return .primary
    }

    private func countTextColor(count: Int, highlight: CalendarDayHighlight) -> Color {
        if highlight.isSolidCap {
            return count > 0 ? Color.white.opacity(0.9) : Color.white.opacity(0.6)
        }
        return count > 0 ? .accentColor : Color.secondary.opacity(0.45)
    }

    static func cellEdges(dayIndex: Int, in month: CalendarMonthModel) -> CalendarCellEdges {
        let column = (month.leadingBlanks + dayIndex) % columnCount
        let hasLeftNeighbor = column > 0 && dayIndex > 0 && month.days[dayIndex - 1].isInHorizon
        let hasRightNeighbor = column + 1 < columnCount
            && dayIndex + 1 < month.days.count
            && month.days[dayIndex + 1].isInHorizon
        return CalendarCellEdges(connectsLeft: hasLeftNeighbor, connectsRight: hasRightNeighbor)
    }

    static func compactCountText(_ count: Int) -> String {
        if count <= 0 { return "·" }
        if count >= 1000 { return "999+" }
        return "\(count)"
    }

    static func compactPriceText(_ pricePLN: Int, region: Region) -> String {
        region.localPrice(pricePLN)
    }

    static func countLabel(_ count: Int, unit: CalendarCountUnit) -> String {
        unit.countLabel(count)
    }

    static func eventsCountLabel(_ count: Int) -> String {
        countLabel(count, unit: .events)
    }

    static func monthIndex(for offset: Int, in months: [CalendarMonthModel]) -> Int {
        months.firstIndex { month in
            month.days.contains { $0.offset == offset }
        } ?? 0
    }

    static func monthId(for offset: Int, in months: [CalendarMonthModel]) -> String? {
        guard !months.isEmpty else { return nil }
        return months[monthIndex(for: offset, in: months)].id
    }

    static func buildMonths(
        offsets: [Int],
        availableDayCounts: [String: Int]?,
        dayMinPrices: [String: Int]? = nil,
        maxCountedIsoDay: String? = nil,
        now: Date = Date()
    ) -> [CalendarMonthModel] {
        guard !offsets.isEmpty else { return [] }
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: now)
        let todayIso = AppConstants.isoDayFormatter.string(from: today)
        let index = buildHorizonIndex(offsets: offsets, today: today, calendar: calendar)
        return index.monthStarts.map { monthStart in
            buildMonth(
                startingAt: monthStart,
                offsetByIso: index.offsetByIso,
                todayIso: todayIso,
                counts: availableDayCounts,
                minPrices: dayMinPrices,
                maxCountedIsoDay: maxCountedIsoDay,
                calendar: calendar
            )
        }
    }

    private static func buildHorizonIndex(
        offsets: [Int],
        today: Date,
        calendar: Calendar
    ) -> HorizonIndex {
        var index = HorizonIndex()
        for offset in offsets.sorted() {
            appendOffset(offset, today: today, calendar: calendar, to: &index)
        }
        return index
    }

    private static func appendOffset(
        _ offset: Int,
        today: Date,
        calendar: Calendar,
        to index: inout HorizonIndex
    ) {
        let date = DayLabels.date(offset: offset, now: today)
        let iso = AppConstants.isoDayFormatter.string(from: date)
        index.offsetByIso[iso] = offset
        let monthStart = startOfMonth(date, calendar: calendar)
        guard index.monthStarts.last != monthStart else { return }
        index.monthStarts.append(monthStart)
    }

    private static func buildMonth(
        startingAt monthStart: Date,
        offsetByIso: [String: Int],
        todayIso: String,
        counts: [String: Int]?,
        minPrices: [String: Int]?,
        maxCountedIsoDay: String?,
        calendar: Calendar
    ) -> CalendarMonthModel {
        let dayRange = calendar.range(of: .day, in: .month, for: monthStart) ?? 1..<1
        let leadingBlanks = (calendar.component(.weekday, from: monthStart) - calendar.firstWeekday + 7) % 7
        let days = dayRange.map { day in
            makeCell(
                day: day,
                monthStart: monthStart,
                offsetByIso: offsetByIso,
                todayIso: todayIso,
                counts: counts,
                minPrices: minPrices,
                maxCountedIsoDay: maxCountedIsoDay,
                calendar: calendar
            )
        }
        let totalEvents = resolveMonthTotal(days: days, hasCounts: counts != nil)
        return CalendarMonthModel(
            id: monthId(for: monthStart, calendar: calendar),
            title: DayLabels.monthTitle(for: monthStart),
            leadingBlanks: leadingBlanks,
            days: days,
            totalEvents: totalEvents
        )
    }

    private static func makeCell(
        day: Int,
        monthStart: Date,
        offsetByIso: [String: Int],
        todayIso: String,
        counts: [String: Int]?,
        minPrices: [String: Int]?,
        maxCountedIsoDay: String?,
        calendar: Calendar
    ) -> CalendarDayCell {
        let date = calendar.date(byAdding: .day, value: day - 1, to: monthStart) ?? monthStart
        let iso = AppConstants.isoDayFormatter.string(from: date)
        let offset = offsetByIso[iso]
        let eventCount = resolveEventCount(
            iso: iso,
            offset: offset,
            counts: counts,
            maxCountedIsoDay: maxCountedIsoDay
        )
        let minPricePLN = resolveMinPrice(
            iso: iso,
            offset: offset,
            prices: minPrices,
            maxCountedIsoDay: maxCountedIsoDay
        )
        return CalendarDayCell(
            id: iso,
            dayNumber: day,
            isoDay: iso,
            offset: offset,
            eventCount: eventCount,
            minPricePLN: minPricePLN,
            isToday: iso == todayIso
        )
    }

    private static func resolveMinPrice(
        iso: String,
        offset: Int?,
        prices: [String: Int]?,
        maxCountedIsoDay: String?
    ) -> Int? {
        guard offset != nil, let prices else { return nil }
        if let maxCountedIsoDay, iso > maxCountedIsoDay { return nil }
        guard let price = prices[iso], price > 0 else { return nil }
        return price
    }

    private static func resolveEventCount(
        iso: String,
        offset: Int?,
        counts: [String: Int]?,
        maxCountedIsoDay: String?
    ) -> Int? {
        guard offset != nil, let counts else { return nil }
        if let maxCountedIsoDay, iso > maxCountedIsoDay { return nil }
        return counts[iso] ?? 0
    }

    private static func resolveMonthTotal(days: [CalendarDayCell], hasCounts: Bool) -> Int? {
        guard hasCounts else { return nil }
        let inHorizonDays = days.filter(\.isInHorizon)
        guard !inHorizonDays.isEmpty else { return nil }
        guard inHorizonDays.allSatisfy({ $0.eventCount != nil }) else { return nil }
        return inHorizonDays.compactMap(\.eventCount).reduce(0, +)
    }

    private static func startOfMonth(_ date: Date, calendar: Calendar) -> Date {
        let components = calendar.dateComponents([.year, .month], from: date)
        return calendar.date(from: components) ?? date
    }

    private static func monthId(for date: Date, calendar: Calendar) -> String {
        let components = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", components.year ?? 2000, components.month ?? 1)
    }
}
