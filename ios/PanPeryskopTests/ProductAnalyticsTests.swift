import XCTest
@testable import PanPeryskop

final class ProductAnalyticsTests: XCTestCase {
    @MainActor
    func testCollectionDisabledInDebugBuilds() {
        #if DEBUG
        XCTAssertFalse(ProductAnalytics.isCollectionEnabled)
        #else
        XCTAssertTrue(ProductAnalytics.isCollectionEnabled)
        #endif
    }

    func testSanitizeTrimsCollapsesWhitespaceAndTruncates() {
        XCTAssertNil(AnalyticsPayload.sanitize(nil))
        XCTAssertNil(AnalyticsPayload.sanitize("   \n\t  "))
        XCTAssertEqual(AnalyticsPayload.sanitize("  Hotel\n  Słoneczny\tBrzeg  "), "Hotel Słoneczny Brzeg")

        let longName = String(repeating: "a", count: 140)
        let truncated = AnalyticsPayload.sanitize(longName)
        XCTAssertEqual(truncated?.count, AnalyticsPayload.maxValueLength)
        XCTAssertEqual(AnalyticsPayload.sanitizeRequired("   "), "unknown")
    }

    func testContentOpenedIncludesNameAndFiltersUnsafeExtraKeys() {
        let payload = AnalyticsPayload.contentOpened(
            kind: .holiday,
            id: "offer-123",
            name: "  Blue Lagoon Resort  ",
            extra: [
                "country": "Grecja",
                "origin": "WAW",
                "user_id": "secret-user",
                "device_id": "secret-device",
                "email": "test@example.com",
                "content_id": "override-attempt",
                "123_invalid": "bad-key",
                "empty_val": "   "
            ]
        )

        XCTAssertEqual(payload.name, "content_open")
        XCTAssertEqual(payload.parameters["content_kind"] as? String, "holiday")
        XCTAssertEqual(payload.parameters["content_id"] as? String, "offer-123")
        XCTAssertEqual(payload.parameters["content_name"] as? String, "Blue Lagoon Resort")
        XCTAssertEqual(payload.parameters["country"] as? String, "Grecja")
        XCTAssertEqual(payload.parameters["origin"] as? String, "WAW")
        XCTAssertNil(payload.parameters["user_id"])
        XCTAssertNil(payload.parameters["device_id"])
        XCTAssertNil(payload.parameters["email"])
        XCTAssertNil(payload.parameters["123_invalid"])
        XCTAssertNil(payload.parameters["empty_val"])
    }

    func testContentOpenedOmitsNameWhenMissingOrBlank() {
        let payload = AnalyticsPayload.contentOpened(kind: .event, id: "evt-1", name: "  ")
        XCTAssertEqual(payload.name, "content_open")
        XCTAssertEqual(payload.parameters["content_kind"] as? String, "event")
        XCTAssertEqual(payload.parameters["content_id"] as? String, "evt-1")
        XCTAssertNil(payload.parameters["content_name"])
    }

    func testHolidayOfferExtraIncludesNonEmptyDimensionsOnly() {
        let extra = AnalyticsPayload.holidayOfferExtra(
            country: " Grecja ",
            origin: "WAW",
            source: "   "
        )
        XCTAssertEqual(extra, ["country": "Grecja", "origin": "WAW"])
    }

    func testBookingTappedAndOutboundExtraPreserveHostAndName() {
        let extra = AnalyticsPayload.outboundExtra(
            partnerHost: "www.wakacje.pl",
            customId: "offer-9",
            extra: ["origin": "KRK"]
        )
        let payload = AnalyticsPayload.bookingTapped(
            kind: .holiday,
            id: "offer-9",
            name: "Kreta All Inclusive",
            extra: extra
        )

        XCTAssertEqual(payload.name, "booking_tap")
        XCTAssertEqual(payload.parameters["content_kind"] as? String, "holiday")
        XCTAssertEqual(payload.parameters["content_id"] as? String, "offer-9")
        XCTAssertEqual(payload.parameters["content_name"] as? String, "Kreta All Inclusive")
        XCTAssertEqual(payload.parameters["host"] as? String, "www.wakacje.pl")
        XCTAssertEqual(payload.parameters["origin"] as? String, "KRK")
    }

    func testPinTappedIncludesOptionalName() {
        let withName = AnalyticsPayload.pinTapped(kind: "event", id: "e-1", name: "Koncert w parku")
        XCTAssertEqual(withName.name, "pin_tap")
        XCTAssertEqual(withName.parameters["pin_kind"] as? String, "event")
        XCTAssertEqual(withName.parameters["content_id"] as? String, "e-1")
        XCTAssertEqual(withName.parameters["content_name"] as? String, "Koncert w parku")

        let withoutName = AnalyticsPayload.pinTapped(kind: "city", id: "warszawa")
        XCTAssertNil(withoutName.parameters["content_name"])
    }

    func testShareTappedIncludesNameAndSurface() {
        let payload = AnalyticsPayload.shareTapped(
            kind: .holiday,
            id: "offer-7",
            name: "Rodos Palace",
            surface: "holidays"
        )
        XCTAssertEqual(payload.name, "share_tap")
        XCTAssertEqual(payload.parameters["content_kind"] as? String, "holiday")
        XCTAssertEqual(payload.parameters["content_id"] as? String, "offer-7")
        XCTAssertEqual(payload.parameters["content_name"] as? String, "Rodos Palace")
        XCTAssertEqual(payload.parameters["surface"] as? String, "holidays")
    }

    func testSearchPayloadClampsCountsAndSetsHasResultsFlag() {
        let withResults = AnalyticsPayload.search(surface: "holidays", queryLength: 6, resultsCount: 12)
        XCTAssertEqual(withResults.name, "search_used")
        XCTAssertEqual(withResults.parameters["surface"] as? String, "holidays")
        XCTAssertEqual(withResults.parameters["query_length"] as? Int, 6)
        XCTAssertEqual(withResults.parameters["results_count"] as? Int, 12)
        XCTAssertEqual(withResults.parameters["has_results"] as? Int, 1)

        let zeroResults = AnalyticsPayload.search(surface: "local_list", queryLength: -2, resultsCount: -1)
        XCTAssertEqual(zeroResults.parameters["query_length"] as? Int, 0)
        XCTAssertEqual(zeroResults.parameters["results_count"] as? Int, 0)
        XCTAssertEqual(zeroResults.parameters["has_results"] as? Int, 0)
    }

    func testFilterChangedSanitizesAllFields() {
        let payload = AnalyticsPayload.filterChanged(
            surface: "holidays",
            filter: "discovery_preset",
            value: " All inclusive "
        )
        XCTAssertEqual(payload.name, "filter_change")
        XCTAssertEqual(payload.parameters["surface"] as? String, "holidays")
        XCTAssertEqual(payload.parameters["filter"] as? String, "discovery_preset")
        XCTAssertEqual(payload.parameters["value"] as? String, "All inclusive")
    }

    func testScreenPayloadBuildsFirebaseScreenEvent() {
        XCTAssertNil(AnalyticsPayload.screen("   "))
        let payload = AnalyticsPayload.screen("map_local")
        XCTAssertEqual(payload?.name, "screen_view")
        XCTAssertEqual(payload?.parameters["screen_name"] as? String, "map_local")
        XCTAssertEqual(payload?.parameters["screen_class"] as? String, "map_local")
    }

    func testScreenTrackerDeduplicatesUntilScreenChangesOrForced() {
        var tracker = ScreenTracker()
        XCTAssertFalse(tracker.shouldTrack("   "))
        XCTAssertTrue(tracker.shouldTrack("map_local"))
        XCTAssertFalse(tracker.shouldTrack("map_local"))
        XCTAssertTrue(tracker.shouldTrack("map_local", force: true))
        XCTAssertTrue(tracker.shouldTrack("holidays"))
        XCTAssertTrue(tracker.shouldTrack("map_local"))
        XCTAssertEqual(tracker.lastScreen, "map_local")
    }

    func testOutboundDeduplicatorSuppressesDuplicateWithinWindow() {
        var deduplicator = OutboundDeduplicator(window: 2.0)
        let firstURL = URL(string: "https://www.wakacje.pl/oferty/grecja-1")!
        let secondURL = URL(string: "https://www.tui.pl/oferty/hiszpania-2")!
        let start = Date(timeIntervalSince1970: 1_700_000_000)

        XCTAssertTrue(deduplicator.shouldTrack(firstURL, now: start))
        XCTAssertFalse(deduplicator.shouldTrack(firstURL, now: start.addingTimeInterval(0.5)))
        XCTAssertTrue(deduplicator.shouldTrack(secondURL, now: start.addingTimeInterval(0.6)))
        XCTAssertTrue(deduplicator.shouldTrack(firstURL, now: start.addingTimeInterval(0.7)))
        XCTAssertTrue(deduplicator.shouldTrack(firstURL, now: start.addingTimeInterval(2.7)))
    }
}
