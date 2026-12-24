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

enum CalendarPriceTier: Equatable, Hashable, Sendable {
    case low
    case mid
    case high

    func color(for scheme: ColorScheme) -> Color {
        switch self {
        case .low: return Theme.Palette.priceLow(scheme)
        case .mid: return Theme.Palette.priceMid(scheme)
        case .high: return Theme.Palette.priceHigh(scheme)
        }
    }
}

struct CalendarDayCell: Identifiable, Equatable, Sendable {
    let id: String
    let dayNumber: Int
    let isoDay: String
    let offset: Int?
    let eventCount: Int?
    let priceTier: CalendarPriceTier?
    let isToday: Bool

    init(
        id: String,
        dayNumber: Int,
        isoDay: String,
        offset: Int?,
        eventCount: Int?,
        priceTier: CalendarPriceTier? = nil,
        isToday: Bool
    ) {
        self.id = id
        self.dayNumber = dayNumber
        self.isoDay = isoDay
        self.offset = offset
        self.eventCount = eventCount
        self.priceTier = priceTier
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

    var hasAnyPriceTier: Bool {
        days.contains { $0.priceTier != nil }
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

    @Environment(\.colorScheme) private var colorScheme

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
    private static let rowSpacing: CGFloat = Theme.Spacing.xs
    private static let capCornerRadius: CGFloat = 10
    private static let capHorizontalInset: CGFloat = 2
    private static let todayBorderWidth: CGFloat = 1.5
    private static let rangeTrackOpacity: Double = 0.16
    private static let priceTierFillLightOpacity: Double = 0.12
    private static let priceTierFillDarkOpacity: Double = 0.16
    private static let minimumMonthPriceSamples = 5
    private static let outlierClampMinimumSamples = 10
    private static let lowPercentileFraction = 0.05
    private static let highPercentileFraction = 0.95
    private static let lowTierThreshold = 0.33
    private static let midTierThreshold = 0.66

    private struct PriceBounds {
        let low: Double
        let high: Double
    }

    private struct MonthDayEntry {
        let day: Int
        let iso: String
        let offset: Int?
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
            Color.clear.frame(height: Self.cellHeight)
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
        VStack(spacing: 2) {
            Text("\(cell.dayNumber)")
                .font(.subheadline.weight(dayWeight(for: cell, highlight: highlight)))
                .monospacedDigit()
                .foregroundStyle(dayTextColor(for: cell, highlight: highlight))
            countLabel(for: cell, highlight: highlight)
        }
        .frame(maxWidth: .infinity, minHeight: Self.cellHeight)
        .background(dayCellBackground(for: cell, highlight: highlight, edges: edges))
        .overlay(todayOutline(for: cell, highlight: highlight))
        .opacity(cell.isInHorizon ? 1 : 0.3)
        .contentShape(Rectangle())
    }

    private func dayCellBackground(
        for cell: CalendarDayCell,
        highlight: CalendarDayHighlight,
        edges: CalendarCellEdges
    ) -> some View {
        ZStack {
            priceTierFill(for: cell, highlight: highlight)
            rangeTrack(highlight: highlight, edges: edges)
            solidCap(highlight: highlight)
        }
    }

    @ViewBuilder
    private func priceTierFill(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if highlight == .none, cell.isInHorizon, let tier = cell.priceTier {
            let opacity = colorScheme == .dark ? Self.priceTierFillDarkOpacity : Self.priceTierFillLightOpacity
            RoundedRectangle(cornerRadius: Self.capCornerRadius, style: .continuous)
                .fill(tier.color(for: colorScheme).opacity(opacity))
                .padding(.horizontal, Self.capHorizontalInset)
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
    private func countLabel(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> some View {
        if let count = cell.eventCount {
            Text(Self.compactCountText(count))
                .font(.system(size: 10, weight: .semibold).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(countTextColor(for: cell, count: count, highlight: highlight))
        } else if month.hasAnyEventCount {
            Text("·")
                .font(.system(size: 10, weight: .semibold))
                .hidden()
        }
    }

    private var rangeTrackColor: Color {
        Color.accentColor.opacity(Self.rangeTrackOpacity)
    }

    private func dayWeight(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> Font.Weight {
        if highlight.isSolidCap || cell.isToday { return .bold }
        if cell.priceTier != nil && cell.isInHorizon { return .semibold }
        return .medium
    }

    private func dayTextColor(for cell: CalendarDayCell, highlight: CalendarDayHighlight) -> Color {
        if highlight.isSolidCap { return .white }
        if cell.isInHorizon, let tier = cell.priceTier { return tier.color(for: colorScheme) }
        if cell.isToday && cell.isInHorizon { return .accentColor }
        return .primary
    }

    private func countTextColor(
        for cell: CalendarDayCell,
        count: Int,
        highlight: CalendarDayHighlight
    ) -> Color {
        if highlight.isSolidCap {
            return count > 0 ? Color.white.opacity(0.9) : Color.white.opacity(0.6)
        }
        if count > 0, cell.isInHorizon, let tier = cell.priceTier {
            return tier.color(for: colorScheme)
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
        let globalPriceBounds = computePriceBounds(
            offsetByIso: index.offsetByIso,
            prices: dayMinPrices,
            maxCountedIsoDay: maxCountedIsoDay
        )
        return index.monthStarts.map { monthStart in
            buildMonth(
                startingAt: monthStart,
                offsetByIso: index.offsetByIso,
                todayIso: todayIso,
                counts: availableDayCounts,
                minPrices: dayMinPrices,
                globalPriceBounds: globalPriceBounds,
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
        globalPriceBounds: PriceBounds?,
        maxCountedIsoDay: String?,
        calendar: Calendar
    ) -> CalendarMonthModel {
        let dayRange = calendar.range(of: .day, in: .month, for: monthStart) ?? 1..<1
        let leadingBlanks = (calendar.component(.weekday, from: monthStart) - calendar.firstWeekday + 7) % 7
        let entries = buildMonthDayEntries(
            dayRange: dayRange,
            monthStart: monthStart,
            offsetByIso: offsetByIso,
            calendar: calendar
        )
        let priceBounds = resolveMonthPriceBounds(
            entries: entries,
            prices: minPrices,
            maxCountedIsoDay: maxCountedIsoDay,
            fallback: globalPriceBounds
        )
        let days = entries.map { entry in
            makeCell(
                entry: entry,
                todayIso: todayIso,
                counts: counts,
                minPrices: minPrices,
                priceBounds: priceBounds,
                maxCountedIsoDay: maxCountedIsoDay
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

    private static func buildMonthDayEntries(
        dayRange: Range<Int>,
        monthStart: Date,
        offsetByIso: [String: Int],
        calendar: Calendar
    ) -> [MonthDayEntry] {
        dayRange.map { day in
            let date = calendar.date(byAdding: .day, value: day - 1, to: monthStart) ?? monthStart
            let iso = AppConstants.isoDayFormatter.string(from: date)
            return MonthDayEntry(day: day, iso: iso, offset: offsetByIso[iso])
        }
    }

    private static func resolveMonthPriceBounds(
        entries: [MonthDayEntry],
        prices: [String: Int]?,
        maxCountedIsoDay: String?,
        fallback: PriceBounds?
    ) -> PriceBounds? {
        guard let prices, !prices.isEmpty else { return nil }
        let monthPrices = entries.compactMap { entry in
            resolveValidPrice(
                iso: entry.iso,
                offset: entry.offset,
                prices: prices,
                maxCountedIsoDay: maxCountedIsoDay
            )
        }
        guard monthPrices.count >= minimumMonthPriceSamples else { return fallback }
        return clampedPriceBounds(fromSorted: monthPrices.sorted())
    }

    private static func makeCell(
        entry: MonthDayEntry,
        todayIso: String,
        counts: [String: Int]?,
        minPrices: [String: Int]?,
        priceBounds: PriceBounds?,
        maxCountedIsoDay: String?
    ) -> CalendarDayCell {
        let eventCount = resolveEventCount(
            iso: entry.iso,
            offset: entry.offset,
            counts: counts,
            maxCountedIsoDay: maxCountedIsoDay
        )
        let priceTier = resolvePriceTier(
            iso: entry.iso,
            offset: entry.offset,
            prices: minPrices,
            bounds: priceBounds,
            maxCountedIsoDay: maxCountedIsoDay
        )
        return CalendarDayCell(
            id: entry.iso,
            dayNumber: entry.day,
            isoDay: entry.iso,
            offset: entry.offset,
            eventCount: eventCount,
            priceTier: priceTier,
            isToday: entry.iso == todayIso
        )
    }

    private static func computePriceBounds(
        offsetByIso: [String: Int],
        prices: [String: Int]?,
        maxCountedIsoDay: String?
    ) -> PriceBounds? {
        guard let prices, !prices.isEmpty else { return nil }
        let validPrices = offsetByIso.keys.compactMap { iso in
            resolveValidPrice(iso: iso, offset: 0, prices: prices, maxCountedIsoDay: maxCountedIsoDay)
        }.sorted()
        guard !validPrices.isEmpty else { return nil }
        return clampedPriceBounds(fromSorted: validPrices)
    }

    private static func clampedPriceBounds(fromSorted sorted: [Int]) -> PriceBounds {
        let fullBounds = PriceBounds(low: Double(sorted[0]), high: Double(sorted[sorted.count - 1]))
        guard sorted.count >= outlierClampMinimumSamples else { return fullBounds }
        let span = Double(sorted.count - 1)
        let lowIndex = min(sorted.count - 1, max(0, Int((span * lowPercentileFraction).rounded(.up))))
        let highIndex = min(sorted.count - 1, max(0, Int((span * highPercentileFraction).rounded(.down))))
        let low = sorted[lowIndex]
        let high = sorted[highIndex]
        guard high > low else { return fullBounds }
        return PriceBounds(low: Double(low), high: Double(high))
    }

    private static func resolvePriceTier(
        iso: String,
        offset: Int?,
        prices: [String: Int]?,
        bounds: PriceBounds?,
        maxCountedIsoDay: String?
    ) -> CalendarPriceTier? {
        guard let bounds,
              let price = resolveValidPrice(iso: iso, offset: offset, prices: prices, maxCountedIsoDay: maxCountedIsoDay)
        else {
            return nil
        }
        return classifyPriceTier(price: price, bounds: bounds)
    }

    private static func classifyPriceTier(price: Int, bounds: PriceBounds) -> CalendarPriceTier {
        guard bounds.high > bounds.low else { return .mid }
        let clamped = min(bounds.high, max(bounds.low, Double(price)))
        let ratio = (clamped - bounds.low) / (bounds.high - bounds.low)
        if ratio <= lowTierThreshold { return .low }
        if ratio <= midTierThreshold { return .mid }
        return .high
    }

    private static func resolveValidPrice(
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
