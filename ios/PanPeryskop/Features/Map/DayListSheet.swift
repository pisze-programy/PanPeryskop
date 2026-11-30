import SwiftUI

struct DayListOption: Identifiable, Equatable {
    let offset: Int
    let isoDay: String
    let title: String
    let eventCount: Int?

    var id: Int { offset }
}

struct DayMonthGroup: Identifiable, Equatable {
    let id: String
    let title: String
    let chipTitle: String
    let days: [DayListOption]
}

struct DayListSheet: View {
    let title: String
    let offsets: [Int]
    let selected: Int
    let availableDayCounts: [String: Int]?
    let onSelect: (Int) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var onlyAvailable: Bool
    @State private var activeMonthId: String?
    @State private var allGroups: [DayMonthGroup]
    @State private var availableGroups: [DayMonthGroup]

    private let referenceDate: Date

    init(
        title: String,
        offsets: [Int],
        selected: Int,
        availableDayCounts: [String: Int]? = nil,
        onSelect: @escaping (Int) -> Void
    ) {
        let now = Date()
        let all = Self.buildGroups(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            selected: selected,
            onlyAvailable: false,
            now: now
        )
        let available = Self.buildGroups(
            offsets: offsets,
            availableDayCounts: availableDayCounts,
            selected: selected,
            onlyAvailable: true,
            now: now
        )
        let hasFilter = !(availableDayCounts ?? [:]).isEmpty
        self.title = title
        self.offsets = offsets
        self.selected = selected
        self.availableDayCounts = availableDayCounts
        self.onSelect = onSelect
        self.referenceDate = now
        self._allGroups = State(initialValue: all)
        self._availableGroups = State(initialValue: available)
        self._onlyAvailable = State(initialValue: hasFilter)
        self._activeMonthId = State(initialValue: Self.monthId(for: selected, now: now))
    }

    private var hasAvailableFilter: Bool {
        !(availableDayCounts ?? [:]).isEmpty
    }

    private var displayedGroups: [DayMonthGroup] {
        onlyAvailable && !availableGroups.isEmpty ? availableGroups : allGroups
    }

    private var monthChips: [DayMonthChip] {
        displayedGroups.map { DayMonthChip(id: $0.id, title: $0.chipTitle) }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                VStack(spacing: 0) {
                    monthChipsHeader(proxy: proxy)
                    dayList
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Anuluj") { dismiss() }
                }
                if hasAvailableFilter {
                    ToolbarItem(placement: .topBarTrailing) {
                        filterToggleButton
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onChange(of: availableDayCounts) { oldCounts, updated in
            refreshGroups(oldCounts: oldCounts, counts: updated)
        }
    }

    @ViewBuilder
    private func monthChipsHeader(proxy: ScrollViewProxy) -> some View {
        if monthChips.count > 1 {
            MonthJumpChipsBar(months: monthChips, activeMonthId: activeMonthId) { monthId in
                jumpToMonth(monthId, with: proxy)
            }
            Divider()
        }
    }

    private var filterToggleButton: some View {
        Button(onlyAvailable ? "Wszystkie" : "Z wydarzeniami") {
            Haptics.selection()
            onlyAvailable.toggle()
        }
    }

    private var dayList: some View {
        List {
            ForEach(displayedGroups) { group in
                Section(group.title) {
                    ForEach(group.days) { day in
                        row(day).id(day.offset)
                    }
                }
            }
        }
    }

    private func row(_ day: DayListOption) -> some View {
        Button {
            Haptics.selection()
            onSelect(day.offset)
            dismiss()
        } label: {
            HStack(spacing: Theme.Spacing.s) {
                Text(day.title)
                Spacer()
                eventCountBadge(day.eventCount)
                selectedCheckmark(for: day.offset)
            }
        }
    }

    @ViewBuilder
    private func eventCountBadge(_ count: Int?) -> some View {
        if let count, count > 0 {
            Text("\(count)")
                .font(.caption.weight(.semibold))
                .foregroundColor(.secondary)
                .padding(.horizontal, Theme.Spacing.s)
                .padding(.vertical, 2)
                .background(Theme.Palette.surface, in: Capsule())
        }
    }

    @ViewBuilder
    private func selectedCheckmark(for offset: Int) -> some View {
        if selected == offset {
            Image(systemName: "checkmark")
                .foregroundColor(.accentColor)
        }
    }

    private func jumpToMonth(_ monthId: String, with proxy: ScrollViewProxy) {
        activeMonthId = monthId
        guard let targetOffset = displayedGroups.first(where: { $0.id == monthId })?.days.first?.offset else { return }
        withAnimation(AppConstants.springStandard) {
            proxy.scrollTo(targetOffset, anchor: .top)
        }
    }

    private func refreshGroups(oldCounts: [String: Int]?, counts: [String: Int]?) {
        allGroups = Self.buildGroups(
            offsets: offsets,
            availableDayCounts: counts,
            selected: selected,
            onlyAvailable: false,
            now: referenceDate
        )
        availableGroups = Self.buildGroups(
            offsets: offsets,
            availableDayCounts: counts,
            selected: selected,
            onlyAvailable: true,
            now: referenceDate
        )
        if Self.shouldAutoEnableOnlyAvailable(oldCounts: oldCounts, newCounts: counts) {
            onlyAvailable = true
        }
    }

    static func shouldAutoEnableOnlyAvailable(oldCounts: [String: Int]?, newCounts: [String: Int]?) -> Bool {
        let hadFilter = !(oldCounts ?? [:]).isEmpty
        return !hadFilter && !(newCounts ?? [:]).isEmpty
    }

    static func buildGroups(
        offsets: [Int],
        availableDayCounts: [String: Int]?,
        selected: Int,
        onlyAvailable: Bool,
        now: Date = Date()
    ) -> [DayMonthGroup] {
        let filtered = onlyAvailable
            ? offsets.filter { isAvailableOffset($0, selected: selected, counts: availableDayCounts, now: now) }
            : offsets
        return groupOffsetsByMonth(filtered, counts: availableDayCounts, now: now)
    }

    private static func isAvailableOffset(
        _ offset: Int,
        selected: Int,
        counts: [String: Int]?,
        now: Date
    ) -> Bool {
        if offset == selected { return true }
        guard let counts, !counts.isEmpty else { return true }
        let iso = AppConstants.isoDayFormatter.string(from: DayLabels.date(offset: offset, now: now))
        return (counts[iso] ?? 0) > 0
    }

    private struct MonthBucket {
        let id: String
        let title: String
        let chipTitle: String
        var days: [DayListOption]
    }

    private static func groupOffsetsByMonth(
        _ offsets: [Int],
        counts: [String: Int]?,
        now: Date
    ) -> [DayMonthGroup] {
        var order: [String] = []
        var buckets: [String: MonthBucket] = [:]
        for offset in offsets {
            appendDay(offset: offset, counts: counts, now: now, order: &order, buckets: &buckets)
        }
        return order.compactMap { id in
            guard let bucket = buckets[id] else { return nil }
            return DayMonthGroup(id: bucket.id, title: bucket.title, chipTitle: bucket.chipTitle, days: bucket.days)
        }
    }

    private static func appendDay(
        offset: Int,
        counts: [String: Int]?,
        now: Date,
        order: inout [String],
        buckets: inout [String: MonthBucket]
    ) {
        let date = DayLabels.date(offset: offset, now: now)
        let id = monthId(for: date)
        let iso = AppConstants.isoDayFormatter.string(from: date)
        let option = DayListOption(
            offset: offset,
            isoDay: iso,
            title: DayLabels.title(offset: offset, now: now),
            eventCount: counts?[iso]
        )
        if var existing = buckets[id] {
            existing.days.append(option)
            buckets[id] = existing
            return
        }
        order.append(id)
        buckets[id] = MonthBucket(
            id: id,
            title: DayLabels.monthTitle(for: date),
            chipTitle: DayLabels.monthChipTitle(for: date, now: now),
            days: [option]
        )
    }

    private static func monthId(for offset: Int, now: Date) -> String {
        monthId(for: DayLabels.date(offset: offset, now: now))
    }

    private static func monthId(for date: Date) -> String {
        let comps = AppConstants.warsawCalendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", comps.year ?? 2000, comps.month ?? 1)
    }
}
