import XCTest
@testable import PanPeryskop

final class FlightPickerRulesTests: XCTestCase {
    private let fmt: DateFormatter = {
        let f = DateFormatter()
        f.calendar = AppConstants.warsawCalendar
        f.timeZone = AppConstants.warsawCalendar.timeZone
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func date(_ day: String) -> Date { fmt.date(from: day)! }
    /// The rule is tested with a fixed limit, independent of the shipped value.
    private let maxNights = 7

    func testNightsAcrossAMonthChange() {
        XCTAssertEqual(FlightPickerRules.nights(from: "2026-03-30", to: "2026-04-02"), 3)
    }

    func testNightsAcrossTheClockChange() {
        XCTAssertEqual(FlightPickerRules.nights(from: "2026-03-28", to: "2026-03-31"), 3)
    }

    func testNightsFromAnUnparsableDayIsNil() {
        XCTAssertNil(FlightPickerRules.nights(from: "nonsense", to: "2026-03-31"))
    }

    func testSameDayIsNotAReturn() {
        XCTAssertFalse(FlightPickerRules.isReturnAllowed("2026-03-10", after: "2026-03-10", maxNights: maxNights))
    }

    func testOneNightIsAllowed() {
        XCTAssertTrue(FlightPickerRules.isReturnAllowed("2026-03-11", after: "2026-03-10", maxNights: maxNights))
    }

    func testExactlyTheMaximumIsAllowed() {
        XCTAssertTrue(FlightPickerRules.isReturnAllowed("2026-03-17", after: "2026-03-10", maxNights: maxNights))
    }

    func testOneNightPastTheMaximumIsRefused() {
        XCTAssertFalse(FlightPickerRules.isReturnAllowed("2026-03-18", after: "2026-03-10", maxNights: maxNights))
    }

    func testAReturnBeforeTheOutboundIsRefused() {
        XCTAssertFalse(FlightPickerRules.isReturnAllowed("2026-03-08", after: "2026-03-10", maxNights: maxNights))
    }

    func testLatestReturnIsTheOutboundPlusTheMaximum() {
        XCTAssertEqual(FlightPickerRules.latestReturn(after: "2026-03-10", maxNights: maxNights), "2026-03-17")
    }

    func testLatestReturnAcrossTheClockChange() {
        XCTAssertEqual(FlightPickerRules.latestReturn(after: "2026-03-28", maxNights: maxNights), "2026-04-04")
    }

    func testOpeningMonthEarlyInTheMonthIsTheSameMonth() {
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: date("2026-03-05")),
            FlightPickerRules.monthStart(date("2026-03-01"))
        )
    }

    func testOpeningMonthWithTooFewDaysLeftIsTheNextMonth() {
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: date("2026-03-29")),
            FlightPickerRules.monthStart(date("2026-04-01"))
        )
    }

    func testOpeningMonthAtTheEndOfDecemberIsJanuary() {
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: date("2026-12-30")),
            FlightPickerRules.monthStart(date("2027-01-01"))
        )
    }

    func testOpeningMonthAtTheExactBoundaryStays() {
        let days = AppConstants.warsawCalendar.range(of: .day, in: .month, for: date("2026-03-01"))!.count
        let boundary = date("2026-03-\(days - FlightPickerRules.leadDays)")
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: boundary),
            FlightPickerRules.monthStart(date("2026-03-01"))
        )
    }

    func testReturnMonthFollowsTheDepartureMonth() {
        XCTAssertEqual(
            FlightPickerRules.returnMonth(after: "2026-10-01"),
            FlightPickerRules.monthStart(date("2026-10-01"))
        )
    }

    func testReturnMonthNearTheMonthEndIsTheNextMonth() {
        XCTAssertEqual(
            FlightPickerRules.returnMonth(after: "2026-10-29"),
            FlightPickerRules.monthStart(date("2026-11-01"))
        )
    }

    func testReturnMonthFromAnUnparsableDayIsNil() {
        XCTAssertNil(FlightPickerRules.returnMonth(after: "nonsense"))
    }

    func testAValidPairIsKept() {
        XCTAssertFalse(FlightPickerRules.shouldClearReturn(
            outbound: "2026-03-10", returning: "2026-03-13", maxNights: maxNights
        ))
    }

    func testAReturnPastTheMaximumIsCleared() {
        XCTAssertTrue(FlightPickerRules.shouldClearReturn(
            outbound: "2026-03-01", returning: "2026-03-17", maxNights: maxNights
        ))
    }

    func testAReturnBeforeTheOutboundIsCleared() {
        XCTAssertTrue(FlightPickerRules.shouldClearReturn(
            outbound: "2026-03-10", returning: "2026-03-08", maxNights: maxNights
        ))
    }

    func testAReturnWithoutAnOutboundIsCleared() {
        XCTAssertTrue(FlightPickerRules.shouldClearReturn(
            outbound: nil, returning: "2026-03-10", maxNights: maxNights
        ))
    }

    func testNoReturnNeedsNoClearing() {
        XCTAssertFalse(FlightPickerRules.shouldClearReturn(
            outbound: "2026-03-10", returning: nil, maxNights: maxNights
        ))
    }

    func testOpeningMonthFollowsFarFutureAnchorDateBeyond90Days() {
        let futureAnchor = date("2027-05-10")
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: futureAnchor),
            FlightPickerRules.monthStart(date("2027-05-01"))
        )
        let lateFutureAnchor = date("2027-05-30")
        XCTAssertEqual(
            FlightPickerRules.openingMonth(now: lateFutureAnchor),
            FlightPickerRules.monthStart(date("2027-06-01"))
        )
        XCTAssertEqual(AppConstants.flightScheduleWindowMonths, 11)
        XCTAssertEqual(AppConstants.travelHorizonDays, 365)
    }
}
