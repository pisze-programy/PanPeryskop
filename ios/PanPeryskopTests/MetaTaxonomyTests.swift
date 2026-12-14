import XCTest
import FBSDKCoreKit
@testable import PanPeryskop

final class MetaTaxonomyTests: XCTestCase {
    private let kinds: [ContentKind] = ContentKind.allCases

    func testEveryParameterValueIsAStringOrANumber() {
        for kind in kinds {
            let parameters = MetaTaxonomy.parameters(kind: kind, id: "id-1", name: "Name", eventId: "event-1")
            XCTAssertFalse(parameters.isEmpty, "\(kind.rawValue) carries no parameters")
            for value in parameters.values {
                XCTAssertTrue(
                    value is String || value is NSNumber,
                    "\(kind.rawValue) carries \(type(of: value)) as a value. The SDK drops the whole event for that."
                )
            }
        }
    }

    func testEveryParameterKeyIsAVisibleIdentifier() {
        let parameters = MetaTaxonomy.parameters(kind: .city, id: "id-1", name: "Name", eventId: "event-1")
        for key in parameters.keys {
            XCTAssertNotNil(
                key.rawValue.range(of: "^[A-Za-z0-9_]+$", options: .regularExpression),
                "\(key.rawValue) is not a visible identifier. The SDK drops the whole event for that."
            )
        }
    }

    func testCheckoutCarriesTheEventIdAndContentDoesNot() {
        let checkout = MetaTaxonomy.parameters(kind: .flight, id: "WAW-CRL", name: "Ryanair", eventId: "event-1")
        XCTAssertEqual(checkout[AppEvents.ParameterName("event_id")] as? String, "event-1")

        let content = MetaTaxonomy.parameters(kind: .city, id: "warszawa", name: "Warszawa", eventId: nil)
        XCTAssertNil(content[AppEvents.ParameterName("event_id")])
        XCTAssertEqual(content[.contentID] as? String, "warszawa")
        XCTAssertEqual(content[.contentType] as? String, "city")
    }

    func testStandardEventNamesMatchSKAdNetworkRules() {
        XCTAssertEqual(MetaTaxonomy.registration.rawValue, "fb_mobile_complete_registration")
        XCTAssertEqual(MetaTaxonomy.contentView.rawValue, "fb_mobile_content_view")
        XCTAssertEqual(MetaTaxonomy.checkout.rawValue, "fb_mobile_initiated_checkout")
    }

    func testCategorySplitsBookingFromReferral() {
        XCTAssertEqual(MetaTaxonomy.category(for: .flight), "booking")
        XCTAssertEqual(MetaTaxonomy.category(for: .banner), "referral")
        XCTAssertEqual(MetaTaxonomy.category(for: .partner), "referral")
    }

    func testReferralTapsGetTheirOwnEventName() {
        XCTAssertEqual(MetaTaxonomy.eventName(for: .flight), MetaTaxonomy.checkout)
        XCTAssertEqual(MetaTaxonomy.eventName(for: .stay), MetaTaxonomy.checkout)
        XCTAssertEqual(MetaTaxonomy.eventName(for: .luggage), MetaTaxonomy.checkout)
        XCTAssertEqual(MetaTaxonomy.eventName(for: .banner), MetaTaxonomy.referral)
        XCTAssertEqual(MetaTaxonomy.eventName(for: .partner), MetaTaxonomy.referral)
    }

    func testAffiliateAndTicketHostsClassifyAsEvent() {
        let hosts = [
            "kupbilecik.pl",
            "clk.tradedoubler.com",
            "www.awin1.com",
            "helios.pl",
            "www.cinema-city.pl",
            "multikino.pl"
        ]
        for host in hosts {
            XCTAssertEqual(MetaTaxonomy.kind(for: host), .event, "\(host) must classify as event")
            XCTAssertEqual(MetaTaxonomy.eventName(for: MetaTaxonomy.kind(for: host) ?? .partner), MetaTaxonomy.checkout)
        }
    }

    func testLuggageHostsClassifyAsLuggage() {
        XCTAssertEqual(MetaTaxonomy.kind(for: "radicalstorage.com"), .luggage)
        XCTAssertEqual(MetaTaxonomy.kind(for: "tp.media"), .luggage)
    }

    func testHolidayHostsClassifyAsHolidayCheckout() {
        let hosts = ["wakacje.pl", "www.wakacje.pl", "tui.pl", "www.tui.pl"]
        for host in hosts {
            XCTAssertEqual(MetaTaxonomy.kind(for: host), .holiday, "\(host) must classify as holiday")
            XCTAssertEqual(MetaTaxonomy.eventName(for: .holiday), MetaTaxonomy.checkout)
            XCTAssertEqual(MetaTaxonomy.category(for: .holiday), "booking")
        }
    }

    func testNonCommerceAndLocalizedGoogleHostsAreDenied() {
        let urls = [
            "https://www.google.pl/search?q=tickets",
            "https://google.de/maps",
            "https://unsplash.com/photos/123",
            "https://www.instagram.com/restaurant",
            "https://facebook.com/event",
            "https://fb.me/e/123",
            "https://www.meetup.com/warsaw",
            "https://lu.ma/event",
            "https://luma.com/event",
            "https://mtp.pl/pl"
        ]
        for raw in urls {
            XCTAssertNil(MetaTaxonomy.partner(for: URL(string: raw)!), "\(raw) must be denied")
        }
    }
}
