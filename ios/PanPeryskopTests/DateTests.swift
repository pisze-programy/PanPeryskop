import XCTest
@testable import PanPeryskop

@MainActor
final class DateTests: XCTestCase {
    private let cal = AppConstants.warsawCalendar

    func testIsoDayFormatter() {
        let d = cal.date(from: DateComponents(year: 2026, month: 9, day: 11))!
        XCTAssertEqual(AppConstants.isoDayFormatter.string(from: d), "2026-09-11")
    }

    func testShortDayFormatter() {
        let d = cal.date(from: DateComponents(year: 2026, month: 9, day: 5))!
        XCTAssertEqual(AppConstants.shortDayFormatter.string(from: d), "05.09")
    }

    func testShortDayNoYearFormatter() {
        let feb1 = cal.date(from: DateComponents(year: 2027, month: 2, day: 1))!
        let jan15 = cal.date(from: DateComponents(year: 2027, month: 1, day: 15))!
        let dec31 = cal.date(from: DateComponents(year: 2026, month: 12, day: 31))!
        XCTAssertEqual(AppConstants.shortDayNoYearFormatter.string(from: feb1), "1.02")
        XCTAssertEqual(AppConstants.shortDayNoYearFormatter.string(from: jan15), "15.01")
        XCTAssertEqual(AppConstants.shortDayNoYearFormatter.string(from: dec31), "31.12")
    }

    func testDayRangeCoversTheWarsawDay() {
        let vm = TripsViewModel()
        let today = cal.startOfDay(for: Date())
        let (from, to) = vm.dayRange(offset: 0)
        XCTAssertEqual(from, Int64(today.timeIntervalSince1970 * 1000))
        let endOfDay = cal.date(byAdding: .day, value: 1, to: today)!
        XCTAssertEqual(to, Int64(endOfDay.timeIntervalSince1970 * 1000) - 1)
    }

    func testDayRangeOffsetAddsWholeDays() {
        let vm = TripsViewModel()
        let today = cal.startOfDay(for: Date())
        let (from, _) = vm.dayRange(offset: 3)
        let expected = cal.date(byAdding: .day, value: 3, to: today)!
        XCTAssertEqual(from, Int64(expected.timeIntervalSince1970 * 1000))
    }

    func testRelativeWords() {
        XCTAssertEqual(DayLabels.relative(offset: 0), "Dziś")
        XCTAssertEqual(DayLabels.relative(offset: 1), "Jutro")
        XCTAssertNil(DayLabels.relative(offset: 2))
    }

    func testPillUsesCompactDatesWithoutYear() {
        XCTAssertEqual(DayLabels.pill(offset: 0), "Dziś")
        XCTAssertEqual(DayLabels.pill(offset: 1), "Jutro")
        let expected = AppConstants.shortDayNoYearFormatter.string(from: DayLabels.date(offset: 5))
        XCTAssertEqual(DayLabels.pill(offset: 5), expected)
    }

    func testTitleUsesCompactDayAndCapitalizedWeekday() {
        let feb1 = cal.date(from: DateComponents(year: 2027, month: 2, day: 1, hour: 12))!
        let feb2 = cal.date(from: DateComponents(year: 2027, month: 2, day: 2, hour: 12))!
        XCTAssertEqual(DayLabels.title(for: feb1, now: feb1), "1.02, Poniedziałek")
        XCTAssertEqual(DayLabels.title(for: feb2, now: feb1), "2.02, Wtorek")
    }

    func testCrossYear2027DayLabelsOmitYear() {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!
        let jan2027 = cal.date(from: DateComponents(year: 2027, month: 1, day: 15, hour: 12))!
        let feb2027 = cal.date(from: DateComponents(year: 2027, month: 2, day: 1, hour: 12))!
        let offset = dayOffset(from: now, to: jan2027)
        XCTAssertEqual(DayLabels.short(offset: offset, now: now), "15.01")
        XCTAssertEqual(DayLabels.pill(offset: offset, now: now), "15.01")
        XCTAssertEqual(DayLabels.title(for: jan2027, now: now), "15.01, Piątek")
        XCTAssertEqual(DayLabels.monthTitle(for: now), "Grudzień 2026")
        XCTAssertEqual(DayLabels.monthTitle(for: jan2027), "Styczeń 2027")
        XCTAssertEqual(DayLabels.monthTitle(for: feb2027), "Luty 2027")
    }

    func testRangePillCoversOpenSingleAndBoundedRanges() {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!
        let dec31Offset = dayOffset(from: now, to: cal.date(from: DateComponents(year: 2026, month: 12, day: 31))!)
        let jan15Offset = dayOffset(from: now, to: cal.date(from: DateComponents(year: 2027, month: 1, day: 15))!)
        XCTAssertEqual(DayLabels.rangePill(.defaultOpen, now: now), "Od dziś")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 1, endOffset: nil), now: now), "Od jutra")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 5, endOffset: nil), now: now), "Od 6.12")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 0, endOffset: 0), now: now), "Dziś")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 1, endOffset: 1), now: now), "Jutro")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 5, endOffset: 5), now: now), "6.12")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 0, endOffset: dec31Offset), now: now), "Dziś – 31.12")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 1, endOffset: dec31Offset), now: now), "Jutro – 31.12")
        XCTAssertEqual(DayLabels.rangePill(DayRange(startOffset: 5, endOffset: jan15Offset), now: now), "6.12 – 15.01")
    }

    func testDayRangeBoundsClampingAndContains() {
        let open = DayRange(startOffset: 5, endOffset: nil)
        XCTAssertEqual(open.resolvedEnd(maxOffset: 30), 30)
        XCTAssertFalse(open.contains(4))
        XCTAssertTrue(open.contains(5))
        XCTAssertTrue(open.contains(100))

        let bounded = DayRange(startOffset: 5, endOffset: 10)
        XCTAssertEqual(bounded.resolvedEnd(maxOffset: 30), 10)
        XCTAssertEqual(bounded.resolvedEnd(maxOffset: 8), 8)
        XCTAssertFalse(bounded.contains(4))
        XCTAssertTrue(bounded.contains(5))
        XCTAssertTrue(bounded.contains(7))
        XCTAssertTrue(bounded.contains(10))
        XCTAssertFalse(bounded.contains(11))

        XCTAssertEqual(DayRange(startOffset: -3, endOffset: nil).clamped(maxOffset: 30), DayRange(startOffset: 0, endOffset: nil))
        XCTAssertEqual(DayRange(startOffset: 40, endOffset: nil).clamped(maxOffset: 30), DayRange(startOffset: 30, endOffset: nil))
        XCTAssertEqual(DayRange(startOffset: 10, endOffset: 5).clamped(maxOffset: 30), DayRange(startOffset: 10, endOffset: 10))
        XCTAssertEqual(DayRange(startOffset: 10, endOffset: 50).clamped(maxOffset: 30), DayRange(startOffset: 10, endOffset: 30))
    }

    func testDayRangeDraftKoncept1TapStateMachine() {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!

        var draft = DayRangeDraft(range: .defaultOpen)
        XCTAssertEqual(draft.phase, .freshStart)
        draft.applyTap(9)
        XCTAssertEqual(draft, DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 9), phase: .pickingEnd))
        XCTAssertEqual(DayListSheet.navigationTitle(baseTitle: "Wybierz zakres", draftRange: draft.range, now: now), "10.12")
        draft.applyTap(14)
        XCTAssertEqual(draft, DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 14), phase: .freshStart))
        XCTAssertEqual(DayListSheet.navigationTitle(baseTitle: "Wybierz zakres", draftRange: draft.range, now: now), "10.12 – 15.12")

        var todayToEnd = DayRangeDraft(range: .defaultOpen)
        todayToEnd.applyTap(0)
        XCTAssertEqual(todayToEnd, DayRangeDraft(range: DayRange(startOffset: 0, endOffset: 0), phase: .pickingEnd))
        XCTAssertEqual(DayListSheet.navigationTitle(baseTitle: "Wybierz zakres", draftRange: todayToEnd.range, now: now), "Dziś")
        todayToEnd.applyTap(30)
        XCTAssertEqual(todayToEnd, DayRangeDraft(range: DayRange(startOffset: 0, endOffset: 30), phase: .freshStart))
        XCTAssertEqual(DayListSheet.navigationTitle(baseTitle: "Wybierz zakres", draftRange: todayToEnd.range, now: now), "Dziś – 31.12")

        let replacedRange = DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 14), phase: .freshStart)
            .applyingTap(19)
            .applyingTap(24)
        XCTAssertEqual(replacedRange, DayRangeDraft(range: DayRange(startOffset: 19, endOffset: 24), phase: .freshStart))

        let deselectedFromBounded = DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 14), phase: .freshStart)
            .applyingTap(9)
        XCTAssertEqual(deselectedFromBounded, DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 9), phase: .pickingEnd))
        let backToDefault = deselectedFromBounded.applyingTap(9)
        XCTAssertEqual(backToDefault, DayRangeDraft(range: .defaultOpen, phase: .freshStart))
        XCTAssertEqual(DayListSheet.navigationTitle(baseTitle: "Wybierz zakres", draftRange: backToDefault.range, now: now), "Wybierz zakres")

        let deselectedFromSingle = DayRangeDraft(range: DayRange(startOffset: 14, endOffset: 14), phase: .freshStart)
            .applyingTap(14)
        XCTAssertEqual(deselectedFromSingle, DayRangeDraft(range: .defaultOpen, phase: .freshStart))

        let shiftedAnchor = DayRangeDraft(range: .defaultOpen)
            .applyingTap(14)
            .applyingTap(9)
        XCTAssertEqual(shiftedAnchor, DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 9), phase: .pickingEnd))
        XCTAssertEqual(
            shiftedAnchor.applyingTap(14),
            DayRangeDraft(range: DayRange(startOffset: 9, endOffset: 14), phase: .freshStart)
        )
    }

    func testStoredDayRangePersistenceExpiryAndClamping() {
        let suiteName = "DateTests.StoredDayRange.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let key = "events_list_test_range"
        let dec1 = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!
        let dec10 = cal.date(from: DateComponents(year: 2026, month: 12, day: 10, hour: 12))!
        let dec31 = cal.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 12))!
        let jan1 = cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 12))!

        XCTAssertEqual(StoredDayRange.load(key: key, maxOffset: 364, now: dec1, defaults: defaults), .defaultOpen)

        StoredDayRange.save(DayRange(startOffset: 0, endOffset: 30), key: key, now: dec1, defaults: defaults)
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: dec1, defaults: defaults),
            DayRange(startOffset: 0, endOffset: 30)
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: dec10, defaults: defaults),
            DayRange(startOffset: 0, endOffset: 21)
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: dec31, defaults: defaults),
            DayRange(startOffset: 0, endOffset: 0)
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: jan1, defaults: defaults),
            .defaultOpen
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 10, now: dec1, defaults: defaults),
            DayRange(startOffset: 0, endOffset: 10)
        )

        StoredDayRange.save(DayRange(startOffset: 5, endOffset: nil), key: key, now: dec1, defaults: defaults)
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: dec1, defaults: defaults),
            DayRange(startOffset: 5, endOffset: nil)
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 364, now: dec10, defaults: defaults),
            .defaultOpen
        )
        XCTAssertEqual(
            StoredDayRange.load(key: key, maxOffset: 3, now: dec1, defaults: defaults),
            .defaultOpen
        )
    }

    func testEventDateFormatterCoversRelativeWeekdaysSameYearAnd2027() {
        let now = cal.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 12))!
        let dayMs: (Int, Int, Int) -> Int64 = { year, month, day in
            let date = self.cal.date(from: DateComponents(year: year, month: month, day: day, hour: 18))!
            return Int64(date.timeIntervalSince1970 * 1000)
        }
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2026, 11, 30), now: now), "Dziś")
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2026, 12, 1), now: now), "Jutro")
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2026, 12, 2), now: now), "Pojutrze")
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2026, 12, 5), now: now), "sobota")
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2026, 12, 15), now: now), "15 gru")
        XCTAssertEqual(EventDateFormatter.eventDay(dayMs(2027, 1, 15), now: now), "15 sty 2027")
    }

    func testCalendarMonthGridBuilds365DayHorizonWithBlanksAndCounts() {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 15, hour: 12))!
        let offsets = Array(0..<AppConstants.localEventsHorizonDays)
        let counts = ["2026-12-10": 99, "2026-12-20": 4, "2027-01-15": 12]
        let months = CalendarMonthGrid.buildMonths(offsets: offsets, availableDayCounts: counts, now: now)

        XCTAssertEqual(months.count, 13)
        let dec2026 = months[0]
        XCTAssertEqual(dec2026.id, "2026-12")
        XCTAssertEqual(dec2026.title, "Grudzień 2026")
        XCTAssertEqual(dec2026.leadingBlanks, 1)
        XCTAssertEqual(dec2026.days.count, 31)
        XCTAssertEqual(dec2026.totalEvents, 4)
        XCTAssertFalse(dec2026.days[13].isInHorizon)
        XCTAssertNil(dec2026.days[13].eventCount)
        XCTAssertTrue(dec2026.days[14].isInHorizon)
        XCTAssertTrue(dec2026.days[14].isToday)
        XCTAssertEqual(dec2026.days[14].offset, 0)
        XCTAssertEqual(dec2026.days[14].eventCount, 0)
        XCTAssertEqual(dec2026.days[19].offset, 5)
        XCTAssertEqual(dec2026.days[19].eventCount, 4)

        let jan2027 = months[1]
        XCTAssertEqual(jan2027.title, "Styczeń 2027")
        XCTAssertEqual(jan2027.leadingBlanks, 4)
        XCTAssertEqual(jan2027.totalEvents, 12)

        let feb2027 = months[2]
        XCTAssertEqual(feb2027.title, "Luty 2027")
        XCTAssertEqual(feb2027.leadingBlanks, 0)
        XCTAssertEqual(feb2027.days.count, 28)
        XCTAssertEqual(feb2027.totalEvents, 0)

        let dec2027 = months[12]
        XCTAssertTrue(dec2027.days[13].isInHorizon)
        XCTAssertFalse(dec2027.days[14].isInHorizon)
        XCTAssertEqual(
            CalendarMonthGrid.cellEdges(dayIndex: 13, in: dec2027),
            CalendarCellEdges(connectsLeft: true, connectsRight: false)
        )
        XCTAssertEqual(CalendarMonthGrid.monthIndex(for: 31, in: months), 1)
        XCTAssertEqual(CalendarMonthGrid.monthId(for: 31, in: months), "2027-01")
    }

    func testCalendarMonthGridDistinguishesUnloadedLoadedEmptyAndPartialMaxCountedIsoDay() {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 15, hour: 12))!
        let offsets = Array(0..<AppConstants.localEventsHorizonDays)

        let unloaded = CalendarMonthGrid.buildMonths(offsets: offsets, availableDayCounts: nil, now: now)
        XCTAssertEqual(unloaded.count, 13)
        XCTAssertNil(unloaded[0].totalEvents)
        XCTAssertNil(unloaded[0].days[14].eventCount)
        XCTAssertFalse(unloaded[0].hasAnyEventCount)

        let loadedEmpty = CalendarMonthGrid.buildMonths(offsets: offsets, availableDayCounts: [:], now: now)
        XCTAssertEqual(loadedEmpty[0].totalEvents, 0)
        XCTAssertNil(loadedEmpty[0].days[13].eventCount)
        XCTAssertEqual(loadedEmpty[0].days[14].eventCount, 0)
        XCTAssertEqual(loadedEmpty[1].totalEvents, 0)

        let partialCounts = ["2026-12-20": 4, "2027-01-10": 3, "2027-02-05": 9]
        let partial = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: partialCounts,
            maxCountedIsoDay: "2027-01-10",
            now: now
        )
        XCTAssertEqual(partial[0].totalEvents, 4)
        XCTAssertEqual(partial[0].days[19].eventCount, 4)
        XCTAssertNil(partial[1].totalEvents)
        XCTAssertTrue(partial[1].hasAnyEventCount)
        XCTAssertEqual(partial[1].days[9].eventCount, 3)
        XCTAssertNil(partial[1].days[10].eventCount)
        XCTAssertNil(partial[2].totalEvents)
        XCTAssertFalse(partial[2].hasAnyEventCount)
        XCTAssertNil(partial[2].days[4].eventCount)
    }

    func testCalendarSelectionHighlightsEdgesAndPolishEventPluralization() {
        let single = CalendarSelection.single(5)
        XCTAssertEqual(single.highlight(for: 5), .single)
        XCTAssertEqual(single.highlight(for: 4), .none)
        XCTAssertEqual(single.highlight(for: nil), .none)

        let defaultOpen = CalendarSelection.range(.defaultOpen)
        XCTAssertEqual(defaultOpen.highlight(for: 0), .none)
        XCTAssertEqual(defaultOpen.highlight(for: 1), .none)
        XCTAssertEqual(defaultOpen.highlight(for: 30), .none)

        let singleRange = CalendarSelection.range(DayRange(startOffset: 5, endOffset: 5))
        XCTAssertEqual(singleRange.highlight(for: 5), .single)
        XCTAssertEqual(singleRange.highlight(for: 4), .none)
        XCTAssertEqual(singleRange.highlight(for: 6), .none)

        let bounded = CalendarSelection.range(DayRange(startOffset: 5, endOffset: 10))
        XCTAssertEqual(bounded.highlight(for: 4), .none)
        XCTAssertEqual(bounded.highlight(for: 5), .rangeStart)
        XCTAssertEqual(bounded.highlight(for: 7), .rangeMiddle)
        XCTAssertEqual(bounded.highlight(for: 10), .rangeEnd)
        XCTAssertEqual(bounded.highlight(for: 11), .none)

        let futureOpen = CalendarSelection.range(DayRange(startOffset: 5, endOffset: nil))
        XCTAssertEqual(futureOpen.highlight(for: 4), .none)
        XCTAssertEqual(futureOpen.highlight(for: 5), .rangeStart)
        XCTAssertEqual(futureOpen.highlight(for: 6), .rangeMiddle)
        XCTAssertEqual(futureOpen.highlight(for: nil), .none)

        let decNow = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!
        let decMonth = CalendarMonthGrid.buildMonths(offsets: Array(0..<31), availableDayCounts: nil, now: decNow)[0]
        XCTAssertEqual(CalendarMonthGrid.cellEdges(dayIndex: 0, in: decMonth), CalendarCellEdges(connectsLeft: false, connectsRight: true))
        XCTAssertEqual(CalendarMonthGrid.cellEdges(dayIndex: 5, in: decMonth), CalendarCellEdges(connectsLeft: true, connectsRight: false))
        XCTAssertEqual(CalendarMonthGrid.cellEdges(dayIndex: 6, in: decMonth), CalendarCellEdges(connectsLeft: false, connectsRight: true))
        XCTAssertEqual(CalendarMonthGrid.cellEdges(dayIndex: 8, in: decMonth), CalendarCellEdges(connectsLeft: true, connectsRight: true))
        XCTAssertEqual(CalendarMonthGrid.cellEdges(dayIndex: 30, in: decMonth), CalendarCellEdges(connectsLeft: true, connectsRight: false))

        XCTAssertEqual(CalendarMonthGrid.compactCountText(0), "·")
        XCTAssertEqual(CalendarMonthGrid.compactCountText(12), "12")
        XCTAssertEqual(CalendarMonthGrid.compactCountText(1200), "999+")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(0), "0 wydarzeń")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(1), "1 wydarzenie")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(2), "2 wydarzenia")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(5), "5 wydarzeń")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(12), "12 wydarzeń")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(21), "21 wydarzeń")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(22), "22 wydarzenia")
        XCTAssertEqual(CalendarMonthGrid.eventsCountLabel(661), "661 wydarzeń")

        XCTAssertEqual(CalendarMonthGrid.countLabel(0, unit: .offers), "0 ofert")
        XCTAssertEqual(CalendarMonthGrid.countLabel(1, unit: .offers), "1 oferta")
        XCTAssertEqual(CalendarMonthGrid.countLabel(2, unit: .offers), "2 oferty")
        XCTAssertEqual(CalendarMonthGrid.countLabel(4, unit: .offers), "4 oferty")
        XCTAssertEqual(CalendarMonthGrid.countLabel(5, unit: .offers), "5 ofert")
        XCTAssertEqual(CalendarMonthGrid.countLabel(12, unit: .offers), "12 ofert")
        XCTAssertEqual(CalendarMonthGrid.countLabel(14, unit: .offers), "14 ofert")
        XCTAssertEqual(CalendarMonthGrid.countLabel(21, unit: .offers), "21 ofert")
        XCTAssertEqual(CalendarMonthGrid.countLabel(22, unit: .offers), "22 oferty")
        XCTAssertEqual(CalendarMonthGrid.countLabel(101, unit: .offers), "101 ofert")

        let unpricedMonths = CalendarMonthGrid.buildMonths(
            offsets: Array(0..<31),
            availableDayCounts: ["2026-12-05": 12],
            dayMinPrices: nil,
            now: decNow
        )
        XCTAssertFalse(unpricedMonths[0].hasAnyPriceTier)
        XCTAssertTrue(unpricedMonths[0].days.allSatisfy { $0.priceTier == nil })

        let pricedMonths = CalendarMonthGrid.buildMonths(
            offsets: Array(0..<31),
            availableDayCounts: ["2026-12-05": 12, "2026-12-07": 4, "2026-12-09": 2],
            dayMinPrices: [
                "2026-12-05": 1000,
                "2026-12-06": 0,
                "2026-12-07": 2000,
                "2026-12-08": -50,
                "2026-12-09": 3000,
                "2026-12-20": 2499,
            ],
            maxCountedIsoDay: "2026-12-10",
            now: decNow
        )
        XCTAssertTrue(pricedMonths[0].hasAnyPriceTier)
        XCTAssertEqual(pricedMonths[0].days[4].priceTier, .low)
        XCTAssertEqual(pricedMonths[0].days[4].eventCount, 12)
        XCTAssertNil(pricedMonths[0].days[5].priceTier)
        XCTAssertEqual(pricedMonths[0].days[6].priceTier, .mid)
        XCTAssertNil(pricedMonths[0].days[7].priceTier)
        XCTAssertEqual(pricedMonths[0].days[8].priceTier, .high)
        XCTAssertNil(pricedMonths[0].days[19].priceTier)

        let equalPriceMonths = CalendarMonthGrid.buildMonths(
            offsets: Array(0..<31),
            availableDayCounts: nil,
            dayMinPrices: ["2026-12-05": 2500, "2026-12-06": 2500],
            now: decNow
        )
        XCTAssertEqual(equalPriceMonths[0].days[4].priceTier, .mid)
        XCTAssertEqual(equalPriceMonths[0].days[5].priceTier, .mid)

        var outlierPrices: [String: Int] = [
            "2026-12-01": 500,
            "2026-12-02": 1000,
            "2026-12-03": 1200,
            "2026-12-04": 1400,
            "2026-12-05": 1800,
            "2026-12-06": 2000,
            "2026-12-07": 2200,
            "2026-12-08": 2600,
            "2026-12-09": 3000,
            "2026-12-10": 50000,
        ]
        outlierPrices["2026-12-11"] = 2900
        let clampedMonths = CalendarMonthGrid.buildMonths(
            offsets: Array(0..<31),
            availableDayCounts: nil,
            dayMinPrices: outlierPrices,
            now: decNow
        )
        XCTAssertEqual(clampedMonths[0].days[0].priceTier, .low)
        XCTAssertEqual(clampedMonths[0].days[1].priceTier, .low)
        XCTAssertEqual(clampedMonths[0].days[5].priceTier, .mid)
        XCTAssertEqual(clampedMonths[0].days[8].priceTier, .high)
        XCTAssertEqual(clampedMonths[0].days[9].priceTier, .high)
        XCTAssertEqual(clampedMonths[0].days[10].priceTier, .high)
    }

    func testCalendarMonthGridUsesPerMonthPriceBoundsWithSparseFallback() {
        let now = cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 12))!
        let offsets = Array(0..<220)
        var prices: [String: Int] = [:]
        for day in 1...10 {
            prices[String(format: "2027-01-%02d", day)] = 1100 + day * 100
        }
        for day in 1...4 {
            prices[String(format: "2027-02-%02d", day)] = 3900 + day * 150
        }
        for day in 1...5 {
            prices[String(format: "2027-03-%02d", day)] = 3900 + day * 150
        }
        for day in 1...10 {
            prices[String(format: "2027-07-%02d", day)] = 3700 + day * 100
        }

        let months = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: nil,
            dayMinPrices: prices,
            now: now
        )
        let jan = months.first { $0.id == "2027-01" }!
        let feb = months.first { $0.id == "2027-02" }!
        let mar = months.first { $0.id == "2027-03" }!
        let jul = months.first { $0.id == "2027-07" }!

        XCTAssertEqual(jan.days[0].priceTier, .low)
        XCTAssertEqual(jan.days[4].priceTier, .mid)
        XCTAssertEqual(jan.days[9].priceTier, .high)

        XCTAssertEqual(jul.days[0].priceTier, .low)
        XCTAssertEqual(jul.days[4].priceTier, .mid)
        XCTAssertEqual(jul.days[9].priceTier, .high)

        XCTAssertEqual(feb.days[0].priceTier, .high)
        XCTAssertEqual(feb.days[1].priceTier, .high)
        XCTAssertEqual(feb.days[2].priceTier, .high)
        XCTAssertEqual(feb.days[3].priceTier, .high)

        XCTAssertEqual(mar.days[0].priceTier, .low)
        XCTAssertEqual(mar.days[2].priceTier, .mid)
        XCTAssertEqual(mar.days[4].priceTier, .high)

        let truncated = CalendarMonthGrid.buildMonths(
            offsets: offsets,
            availableDayCounts: nil,
            dayMinPrices: prices,
            maxCountedIsoDay: "2027-03-03",
            now: now
        )
        let truncatedMar = truncated.first { $0.id == "2027-03" }!
        XCTAssertEqual(truncatedMar.days[0].priceTier, .high)
        XCTAssertEqual(truncatedMar.days[1].priceTier, .high)
        XCTAssertEqual(truncatedMar.days[2].priceTier, .high)
        XCTAssertNil(truncatedMar.days[3].priceTier)
    }

    func testPostValidForTodayMapAllowsSameWarsawDayBeforeSixAM() throws {
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 4, minute: 30))!
        let todaySixAM = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 6, minute: 0))!
        let yesterdayLate = cal.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 22, minute: 0))!
        let tomorrowSixAM = cal.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 6, minute: 0))!
        let expiredDate = cal.date(from: DateComponents(year: 2026, month: 11, day: 29, hour: 6, minute: 0))!
        let todayPost = try makePost(createdAt: todaySixAM)
        let yesterdayPost = try makePost(createdAt: yesterdayLate)
        let tomorrowPost = try makePost(createdAt: tomorrowSixAM)
        let expiredPost = try makePost(createdAt: expiredDate)
        XCTAssertTrue(todayPost.isFutureDated(at: now))
        XCTAssertTrue(todayPost.isValidForTodayMap(now: now, todayIso: "2026-12-01"))
        XCTAssertTrue(yesterdayPost.isValidForTodayMap(now: now, todayIso: "2026-12-01"))
        XCTAssertFalse(tomorrowPost.isValidForTodayMap(now: now, todayIso: "2026-12-01"))
        XCTAssertFalse(expiredPost.isValidForTodayMap(now: now, todayIso: "2026-12-01"))
    }

    private func dayOffset(from start: Date, to end: Date) -> Int {
        cal.dateComponents([.day], from: cal.startOfDay(for: start), to: cal.startOfDay(for: end)).day!
    }

    private func makePost(createdAt: Date) throws -> Post {
        let payload: [String: Any] = [
            "id": "p-\(Int64(createdAt.timeIntervalSince1970 * 1000))",
            "user_id": "seed",
            "type": "photo",
            "lat": 52.2297,
            "lng": 21.0122,
            "description": "Koncert: 19:00, Klub",
            "created_at": Int64(createdAt.timeIntervalSince1970 * 1000),
            "likes_count": 0,
            "views_count": 0,
            "shares_count": 0,
            "dislikes_count": 0,
            "liked": false,
            "disliked": false,
            "watched": false,
            "author_name": "seed",
            "category": "events",
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        return try JSONDecoder().decode(Post.self, from: data)
    }
}
