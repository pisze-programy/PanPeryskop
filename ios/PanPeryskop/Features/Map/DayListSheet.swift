import SwiftUI

struct DayListSheet: View {
    private enum Mode {
        case single(selected: Int, onSelect: (Int) -> Void)
        case range(onSelectRange: (DayRange) -> Void)
    }

    let title: String
    let subtitle: String?
    let showsClearButton: Bool
    let showsYearWhenDifferent: Bool
    let offsets: [Int]
    let availableDayCounts: [String: Int]?
    let dayMinPrices: [String: Int]?
    let maxCountedIsoDay: String?
    let countUnit: CalendarCountUnit

    private let mode: Mode
    private let referenceDate: Date

    @MainActor private static var uncountedMonthsCache: [String: [CalendarMonthModel]] = [:]

    @Environment(\.dismiss) private var dismiss
    @State private var months: [CalendarMonthModel]
    @State private var draft: DayRangeDraft
    @State private var detent: PresentationDetent = .large
    @State private var didInitialScroll = false

    init(
        title: String = "Wybierz dzień",
        offsets: [Int],
        selected: Int,
        availableDayCounts: [String: Int]? = nil,
        dayMinPrices: [String: Int]? = nil,
        maxCountedIsoDay: String? = nil,
        countUnit: CalendarCountUnit = .events,
        onSelect: @escaping (Int) -> Void
    ) {
        let now = Date()
        let builtMonths = Self.resolveMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            dayMinPrices: dayMinPrices,
            maxCountedIsoDay: maxCountedIsoDay,
            now: now
        )
        self.title = title
        self.subtitle = nil
        self.showsClearButton = false
        self.showsYearWhenDifferent = false
        self.offsets = offsets
        self.availableDayCounts = availableDayCounts
        self.dayMinPrices = dayMinPrices
        self.maxCountedIsoDay = maxCountedIsoDay
        self.countUnit = countUnit
        self.mode = .single(selected: selected, onSelect: onSelect)
        self.referenceDate = now
        self._months = State(initialValue: builtMonths)
        self._draft = State(initialValue: DayRangeDraft(range: .defaultOpen))
    }

    init(
        title: String = "Wybierz zakres",
        subtitle: String? = nil,
        showsClearButton: Bool = false,
        showsYearWhenDifferent: Bool = false,
        offsets: [Int],
        selectedRange: DayRange,
        availableDayCounts: [String: Int]? = nil,
        dayMinPrices: [String: Int]? = nil,
        maxCountedIsoDay: String? = nil,
        countUnit: CalendarCountUnit = .events,
        onSelectRange: @escaping (DayRange) -> Void
    ) {
        let now = Date()
        let maxOffset = offsets.max() ?? 0
        let initialRange = selectedRange.clamped(maxOffset: maxOffset)
        let builtMonths = Self.resolveMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            dayMinPrices: dayMinPrices,
            maxCountedIsoDay: maxCountedIsoDay,
            now: now
        )
        self.title = title
        self.subtitle = subtitle
        self.showsClearButton = showsClearButton
        self.showsYearWhenDifferent = showsYearWhenDifferent
        self.offsets = offsets
        self.availableDayCounts = availableDayCounts
        self.dayMinPrices = dayMinPrices
        self.maxCountedIsoDay = maxCountedIsoDay
        self.countUnit = countUnit
        self.mode = .range(onSelectRange: onSelectRange)
        self.referenceDate = now
        self._months = State(initialValue: builtMonths)
        self._draft = State(initialValue: DayRangeDraft(range: initialRange))
    }

    static func navigationTitle(
        baseTitle: String,
        draftRange: DayRange,
        now: Date = Date(),
        showsYearWhenDifferent: Bool = false
    ) -> String {
        guard !draftRange.isDefaultOpen else { return baseTitle }
        guard showsYearWhenDifferent else { return DayLabels.rangePill(draftRange, now: now) }
        return yearAwareRangeTitle(draftRange, now: now)
    }

    private static func yearAwareRangeTitle(_ range: DayRange, now: Date) -> String {
        let startDate = DayLabels.date(offset: range.startOffset, now: now)
        let startText = AppConstants.shortDayMonthText(startDate, now: now)
        guard let endOffset = range.endOffset else {
            return "Od \(startText)"
        }
        guard endOffset > range.startOffset else { return startText }
        let endDate = DayLabels.date(offset: endOffset, now: now)
        let endText = AppConstants.shortDayMonthText(endDate, now: now)
        return "\(startText) – \(endText)"
    }

    private static func resolveMonths(
        offsets: [Int],
        availableDayCounts: [String: Int]?,
        dayMinPrices: [String: Int]?,
        maxCountedIsoDay: String?,
        now: Date
    ) -> [CalendarMonthModel] {
        guard availableDayCounts == nil, dayMinPrices == nil else {
            return CalendarMonthGrid.buildMonths(
                offsets: offsets,
                availableDayCounts: availableDayCounts,
                dayMinPrices: dayMinPrices,
                maxCountedIsoDay: maxCountedIsoDay,
                now: now
            )
        }
        let todayIso = AppConstants.isoDayFormatter.string(from: AppConstants.warsawCalendar.startOfDay(for: now))
        let cacheKey = "\(todayIso)|\(offsets.first ?? 0)|\(offsets.last ?? 0)|\(offsets.count)"
        if let cached = uncountedMonthsCache[cacheKey] {
            return cached
        }
        let built = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: nil,
            dayMinPrices: nil,
            maxCountedIsoDay: nil,
            now: now
        )
        if uncountedMonthsCache.count >= 4 {
            uncountedMonthsCache.removeAll()
        }
        uncountedMonthsCache[cacheKey] = built
        return built
    }

    private var isRangeMode: Bool {
        if case .range = mode { return true }
        return false
    }

    private var activeNavigationTitle: String {
        guard isRangeMode else { return title }
        return Self.navigationTitle(
            baseTitle: title,
            draftRange: draft.range,
            now: referenceDate,
            showsYearWhenDifferent: showsYearWhenDifferent
        )
    }

    private var currentSelection: CalendarSelection {
        switch mode {
        case .single(let selected, _):
            return .single(selected)
        case .range:
            return .range(draft.range)
        }
    }

    private var initialScrollOffset: Int {
        switch mode {
        case .single(let selected, _):
            return selected
        case .range:
            return draft.range.isDefaultOpen ? 0 : draft.range.startOffset
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                subtitleBanner
                stickyWeekdayHeader
                Divider()
                monthsScrollList
            }
            .navigationTitle(activeNavigationTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Anuluj") { dismiss() }
                }
                rangeConfirmationItem
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .onChange(of: availableDayCounts) { _, _ in
            refreshMonths()
        }
        .onChange(of: dayMinPrices) { _, _ in
            refreshMonths()
        }
        .onChange(of: maxCountedIsoDay) { _, _ in
            refreshMonths()
        }
    }

    @ViewBuilder
    private var subtitleBanner: some View {
        if hasSubtitleHeader {
            HStack(spacing: Theme.Spacing.s) {
                subtitleText
                Spacer(minLength: Theme.Spacing.s)
                clearRangeButton
            }
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.top, Theme.Spacing.xs)
        }
    }

    @ViewBuilder
    private var subtitleText: some View {
        if let subtitle, !subtitle.isEmpty {
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private var hasSubtitleHeader: Bool {
        let hasText = !(subtitle?.isEmpty ?? true)
        let hasClear = isRangeMode && showsClearButton && !draft.range.isDefaultOpen
        return hasText || hasClear
    }

    private var stickyWeekdayHeader: some View {
        LazyVGrid(columns: CalendarMonthGrid.gridColumns, spacing: 0) {
            ForEach(CalendarMonthGrid.weekdaySymbols, id: \.self) { symbol in
                Text(symbol)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, Theme.Spacing.l)
        .padding(.vertical, Theme.Spacing.s)
    }

    private var monthsScrollList: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                    ForEach(months) { month in
                        CalendarMonthGrid(
                            month: month,
                            selection: currentSelection,
                            countUnit: countUnit,
                            onSelectDay: handleSelectDay
                        )
                        .id(month.id)
                    }
                }
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.vertical, Theme.Spacing.m)
            }
            .onAppear {
                scrollToInitialMonth(using: proxy)
            }
        }
    }

    @ToolbarContentBuilder
    private var rangeConfirmationItem: some ToolbarContent {
        if isRangeMode {
            ToolbarItem(placement: .confirmationAction) {
                Button {
                    commitDraftRange()
                } label: {
                    Text("Gotowe")
                        .fontWeight(.bold)
                }
            }
        }
    }

    @ViewBuilder
    private var clearRangeButton: some View {
        if isRangeMode, showsClearButton, !draft.range.isDefaultOpen {
            Button("Wyczyść") {
                clearDraftRange()
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.accentColor)
            .buttonStyle(.plain)
        }
    }

    private func scrollToInitialMonth(using proxy: ScrollViewProxy) {
        guard !didInitialScroll else { return }
        didInitialScroll = true
        guard let targetId = CalendarMonthGrid.monthId(for: initialScrollOffset, in: months),
              targetId != months.first?.id
        else { return }
        proxy.scrollTo(targetId, anchor: .top)
    }

    private func handleSelectDay(_ offset: Int) {
        Haptics.selection()
        switch mode {
        case .single(_, let onSelect):
            onSelect(offset)
            dismiss()
        case .range:
            draft.applyTap(offset)
        }
    }

    private func clearDraftRange() {
        guard case .range(let onSelectRange) = mode else { return }
        Haptics.selection()
        draft = DayRangeDraft(range: .defaultOpen)
        onSelectRange(.defaultOpen)
        dismiss()
    }

    private func commitDraftRange() {
        guard case .range(let onSelectRange) = mode else { return }
        Haptics.selection()
        onSelectRange(draft.range)
        dismiss()
    }

    private func refreshMonths() {
        months = Self.resolveMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            dayMinPrices: dayMinPrices,
            maxCountedIsoDay: maxCountedIsoDay,
            now: referenceDate
        )
    }
}
