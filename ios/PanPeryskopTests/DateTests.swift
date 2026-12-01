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

    func testPillUsesShortDates() {
        XCTAssertEqual(DayLabels.pill(offset: 0), "Dziś")
        XCTAssertEqual(DayLabels.pill(offset: 1), "Jutro")
        let expected = AppConstants.shortDayFormatter.string(from: DayLabels.date(offset: 5))
        XCTAssertEqual(DayLabels.pill(offset: 5), expected)
    }

    func testTitleKeepsTheFullDate() {
        let date = DayLabels.date(offset: 5)
        let expected = "\(AppConstants.dayMonthText(date)), \(AppConstants.weekdayFullFormatter.string(from: date).capitalized)"
        XCTAssertEqual(DayLabels.title(offset: 5), expected)
    }

    func testCrossYear2027DayLabelsIncludeYear() {
        let now = cal.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 12))!
        let jan2027 = cal.date(from: DateComponents(year: 2027, month: 1, day: 15, hour: 12))!
        let offset = cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: jan2027)).day!
        XCTAssertEqual(DayLabels.short(offset: offset, now: now), "15.01.27")
        XCTAssertEqual(DayLabels.pill(offset: offset, now: now), "15.01.27")
        XCTAssertEqual(DayLabels.title(for: jan2027, now: now), "15 stycznia 2027, Piątek")
        XCTAssertEqual(DayLabels.monthChipTitle(for: now, now: now), "Lis")
        XCTAssertEqual(DayLabels.monthChipTitle(for: jan2027, now: now), "Sty 2027")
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

    func testDayListSheetBuilds365GroupsAndFiltersAvailableDays() {
        let now = cal.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 12))!
        let offsets = Array(0..<AppConstants.localEventsHorizonDays)
        let counts = ["2026-12-05": 4, "2027-01-15": 12]
        let all = DayListSheet.buildGroups(offsets: offsets, availableDayCounts: counts, selected: 0, onlyAvailable: false, now: now)
        let filtered = DayListSheet.buildGroups(offsets: offsets, availableDayCounts: counts, selected: 0, onlyAvailable: true, now: now)
        XCTAssertGreaterThanOrEqual(all.count, 12)
        XCTAssertEqual(filtered.flatMap(\.days).map(\.isoDay), ["2026-11-30", "2026-12-05", "2027-01-15"])
        XCTAssertEqual(filtered.last?.chipTitle, "Sty 2027")
        XCTAssertEqual(filtered.last?.days.first?.eventCount, 12)
        XCTAssertTrue(DayListSheet.shouldAutoEnableOnlyAvailable(oldCounts: nil, newCounts: counts))
        XCTAssertTrue(DayListSheet.shouldAutoEnableOnlyAvailable(oldCounts: [:], newCounts: counts))
        XCTAssertFalse(DayListSheet.shouldAutoEnableOnlyAvailable(oldCounts: counts, newCounts: ["2026-12-05": 9]))
        XCTAssertFalse(DayListSheet.shouldAutoEnableOnlyAvailable(oldCounts: nil, newCounts: [:]))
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