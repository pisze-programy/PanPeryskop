import SwiftUI

struct DayListSheet: View {
    private enum Mode {
        case single(selected: Int, onSelect: (Int) -> Void)
        case range(onSelectRange: (DayRange) -> Void)
    }

    let title: String
    let offsets: [Int]
    let availableDayCounts: [String: Int]?
    let maxCountedIsoDay: String?

    private let mode: Mode
    private let referenceDate: Date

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
        maxCountedIsoDay: String? = nil,
        onSelect: @escaping (Int) -> Void
    ) {
        let now = Date()
        let builtMonths = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            maxCountedIsoDay: maxCountedIsoDay,
            now: now
        )
        self.title = title
        self.offsets = offsets
        self.availableDayCounts = availableDayCounts
        self.maxCountedIsoDay = maxCountedIsoDay
        self.mode = .single(selected: selected, onSelect: onSelect)
        self.referenceDate = now
        self._months = State(initialValue: builtMonths)
        self._draft = State(initialValue: DayRangeDraft(range: .defaultOpen))
    }

    init(
        title: String = "Wybierz zakres",
        offsets: [Int],
        selectedRange: DayRange,
        availableDayCounts: [String: Int]? = nil,
        maxCountedIsoDay: String? = nil,
        onSelectRange: @escaping (DayRange) -> Void
    ) {
        let now = Date()
        let maxOffset = offsets.max() ?? 0
        let initialRange = selectedRange.clamped(maxOffset: maxOffset)
        let builtMonths = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            maxCountedIsoDay: maxCountedIsoDay,
            now: now
        )
        self.title = title
        self.offsets = offsets
        self.availableDayCounts = availableDayCounts
        self.maxCountedIsoDay = maxCountedIsoDay
        self.mode = .range(onSelectRange: onSelectRange)
        self.referenceDate = now
        self._months = State(initialValue: builtMonths)
        self._draft = State(initialValue: DayRangeDraft(range: initialRange))
    }

    static func navigationTitle(baseTitle: String, draftRange: DayRange, now: Date = Date()) -> String {
        draftRange.isDefaultOpen ? baseTitle : DayLabels.rangePill(draftRange, now: now)
    }

    private var isRangeMode: Bool {
        if case .range = mode { return true }
        return false
    }

    private var activeNavigationTitle: String {
        guard isRangeMode else { return title }
        return Self.navigationTitle(baseTitle: title, draftRange: draft.range, now: referenceDate)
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
        .onChange(of: maxCountedIsoDay) { _, _ in
            refreshMonths()
        }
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

    private func commitDraftRange() {
        guard case .range(let onSelectRange) = mode else { return }
        Haptics.selection()
        onSelectRange(draft.range)
        dismiss()
    }

    private func refreshMonths() {
        months = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            maxCountedIsoDay: maxCountedIsoDay,
            now: referenceDate
        )
    }
}
