import Foundation
import XCTest
@testable import PanPeryskop

@MainActor
final class HolidayLinksTravelersTests: XCTestCase {
    private nonisolated(unsafe) var tempDir: URL!
    private nonisolated(unsafe) var defaultsSuiteName: String!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("panperyskop-links-\(UUID().uuidString)", isDirectory: true)
        defaultsSuiteName = "pl.piszeprogramy.panperyskop.links.\(UUID().uuidString)"
    }

    override func tearDown() {
        if let defaultsSuiteName {
            UserDefaults(suiteName: defaultsSuiteName)?.removePersistentDomain(forName: defaultsSuiteName)
        }
        if let tempDir {
            try? FileManager.default.removeItem(at: tempDir)
        }
        tempDir = nil
        defaultsSuiteName = nil
        super.tearDown()
    }

    func testDreamtoursLaunchURLIncludesChildrenAndValidates() {
        let offer = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658",
            originCode: "BER",
            departureDate: "2027-01-14",
            nights: 7,
            boardGroup: .allInclusive,
            catalogHotelId: "giata:1342658"
        )

        let familyURL = HolidayURLValidator.launchURL(
            for: offer,
            travelers: HolidayTravelers(adults: 2, children: 2),
            todayIso: "2027-06-15"
        )
        let familyItems = queryItems(from: familyURL)
        XCTAssertEqual(firstValue("dateF", in: familyItems), "2027-01-14")
        XCTAssertEqual(firstValue("dateT", in: familyItems), "2027-01-21")
        XCTAssertEqual(firstValue("durF", in: familyItems), "7")
        XCTAssertEqual(firstValue("durT", in: familyItems), "7")
        XCTAssertEqual(firstValue("dep", in: familyItems), "BER")
        XCTAssertEqual(firstValue("board", in: familyItems), "AI")
        XCTAssertEqual(firstValue("adl", in: familyItems), "2")
        XCTAssertEqual(firstValue("chd", in: familyItems), "7,7")
        XCTAssertEqual(firstValue("drawer", in: familyItems), "true")
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(familyURL.absoluteString))

        let adultsOnlyURL = HolidayURLValidator.launchURL(
            for: offer,
            travelers: HolidayTravelers(adults: 3, children: 0),
            todayIso: "2027-06-15"
        )
        let adultsOnlyItems = queryItems(from: adultsOnlyURL)
        XCTAssertEqual(firstValue("adl", in: adultsOnlyItems), "3")
        XCTAssertNil(firstValue("chd", in: adultsOnlyItems))
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(adultsOnlyURL.absoluteString))

        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://dreamtours.pl/egipt,sharm,hotel,1342658?adl=2&chd=0,7,17&drawer=true"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://dreamtours.pl/egipt,sharm,hotel,1342658?adl=2&chd=18"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://dreamtours.pl/egipt,sharm,hotel,1342658?adl=2&chd=07"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://dreamtours.pl/egipt,sharm,hotel,1342658?adl=2&chd=7,"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://dreamtours.pl/egipt,sharm,hotel,1342658?adl=2&chd=7,7,7,7,7,7,7"
        ))
    }

    func testDreamtoursGen1MigrationAppliesExactGiataCheckAndFourSegmentPaths() {
        let exactGiata = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/wakacje/egipt,sharm,rixos/185342",
            catalogHotelId: "GIATA:185342"
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: exactGiata).path,
            "/egipt,sharm,rixos,185342"
        )

        let mismatchedGiata = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/wakacje/egipt,sharm,rixos/33",
            catalogHotelId: "giata:999999"
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: mismatchedGiata).path,
            "/egipt,sharm,rixos,33-m"
        )

        let providerScopedId = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/wakacje/egipt,hurghada,sunrise/33",
            catalogHotelId: "dreamtours.pl:33"
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: providerScopedId).path,
            "/egipt,hurghada,sunrise,33-m"
        )

        let missingCatalogId = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/wakacje/egipt,hurghada,sunrise/33",
            catalogHotelId: nil
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: missingCatalogId).path,
            "/egipt,hurghada,sunrise,33-m"
        )

        let alreadyMerlinSuffix = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/wakacje/egipt,hurghada,sunrise/33-m",
            catalogHotelId: "giata:33"
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: alreadyMerlinSuffix).path,
            "/egipt,hurghada,sunrise,33-m"
        )

        let fourSegOfertyId = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/oferty/egipt/hurghada/185342",
            catalogHotelId: "giata:185342"
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: fourSegOfertyId).path,
            "/egipt,hurghada,185342"
        )

        let fourSegHoteleSlug = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/hotele/grecja/kreta/blue-bay-42",
            catalogHotelId: nil
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: fourSegHoteleSlug).path,
            "/grecja,kreta,blue-bay,42-m"
        )

        let fourSegNonNumeric = makeOffer(
            sourceHost: "dreamtours.pl",
            offerURL: "https://dreamtours.pl/oferty/egipt/hurghada/no-id-here",
            catalogHotelId: nil
        )
        XCTAssertEqual(
            HolidayURLValidator.launchURL(for: fourSegNonNumeric).path,
            "/oferty/egipt/hurghada/no-id-here"
        )
    }

    func testRainbowLaunchURLStripsLegacyTokenAndEmitsCleanSSRParams() {
        let offer = makeOffer(
            sourceHost: "r.pl",
            offerURL: "https://r.pl/tunezja-wczasy/diar-el-medina?unikalnyKluczOferty=EXPIRED_TOKEN_123",
            originCode: "KTW",
            departureDate: "2027-06-11",
            nights: 7,
            boardGroup: .allInclusive
        )

        let url = HolidayURLValidator.launchURL(
            for: offer,
            travelers: HolidayTravelers(adults: 2, children: 1),
            todayIso: "2027-06-15"
        )
        let items = queryItems(from: url)
        XCTAssertNil(firstValue("unikalnyKluczOferty", in: items))
        XCTAssertEqual(firstValue("data", in: items), "2027-06-11")
        XCTAssertEqual(firstValue("dlugoscPobytu", in: items), "8")
        XCTAssertEqual(firstValue("iataWyjazdu", in: items), "KTW")
        XCTAssertEqual(firstValue("wyzywienie", in: items), "all-inclusive")
        XCTAssertEqual(firstValue("liczbaPokoi", in: items), "1")
        XCTAssertEqual(firstValue("czyCenaZaWszystkich", in: items), "1")
        XCTAssertEqual(
            allValues("wiek", in: items),
            ["1990-01-01", "1990-01-01", "2020-06-15"]
        )
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(url.absoluteString))
    }

    func testRainbowBoardSlugsAndAggregateOriginAndLeapDayChildDOB() {
        let boardCases: [(HolidayBoardGroup, String?)] = [
            (.allInclusive, "all-inclusive"),
            (.fb, "3-posilki"),
            (.hb, "2-posilki"),
            (.bb, "sniadania"),
            (.ro, "bez-wyzywienia"),
            (.prog, nil),
        ]

        for (board, expectedSlug) in boardCases {
            let offer = makeOffer(
                sourceHost: "r.pl",
                offerURL: "https://r.pl/egipt-wczasy/hilton-nubian",
                originCode: "ALL",
                departureDate: "2028-04-01",
                nights: 10,
                boardGroup: board
            )
            let url = HolidayURLValidator.launchURL(
                for: offer,
                travelers: HolidayTravelers(adults: 1, children: 2),
                todayIso: "2028-02-29"
            )
            let items = queryItems(from: url)
            XCTAssertNil(firstValue("iataWyjazdu", in: items))
            XCTAssertEqual(firstValue("wyzywienie", in: items), expectedSlug)
            XCTAssertEqual(firstValue("dlugoscPobytu", in: items), "11")
            XCTAssertEqual(allValues("wiek", in: items), ["1990-01-01", "2021-02-28", "2021-02-28"])
            XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(url.absoluteString))
        }

        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?data=2027-06-11&dlugoscPobytu=62"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?wyzywienie=ALL_CAPS"
        ))
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?liczbaPokoi=6"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?liczbaPokoi=0"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?liczbaPokoi=7"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?wyzywienie=a"
        ))
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?wyzywienie=ai"
        ))
        let maxBoardSlug = String(repeating: "a", count: 32)
        let overMaxBoardSlug = String(repeating: "a", count: 33)
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?wyzywienie=\(maxBoardSlug)"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://r.pl/egipt-wczasy/hilton?wyzywienie=\(overMaxBoardSlug)"
        ))
    }

    func testFlyLaunchURLPreservesOperatorAndRepeatsChildrenBirthDates() {
        let withOperator = makeOffer(
            sourceHost: "fly.pl",
            offerURL: "https://fly.pl/wycieczka/egipt,hurghada/sunrise/abcDEF1234567890/?operator=TOPT&adults=2",
            originCode: "BER"
        )
        let familyURL = HolidayURLValidator.launchURL(
            for: withOperator,
            travelers: HolidayTravelers(adults: 3, children: 2),
            todayIso: "2027-06-15"
        )
        let familyItems = queryItems(from: familyURL)
        XCTAssertEqual(firstValue("operator", in: familyItems), "TOPT")
        XCTAssertEqual(firstValue("adults", in: familyItems), "3")
        XCTAssertEqual(allValues("children", in: familyItems), ["2020-06-15", "2020-06-15"])
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(familyURL.absoluteString))

        let withoutOperator = makeOffer(
            sourceHost: "fly.pl",
            offerURL: "https://fly.pl/wycieczka/egipt,hurghada/sunrise/abcDEF1234567890/",
            originCode: "PRG"
        )
        let defaultURL = HolidayURLValidator.launchURL(for: withoutOperator, adults: 2)
        let defaultItems = queryItems(from: defaultURL)
        XCTAssertNil(firstValue("operator", in: defaultItems))
        XCTAssertEqual(firstValue("adults", in: defaultItems), "2")
        XCTAssertTrue(allValues("children", in: defaultItems).isEmpty)
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(defaultURL.absoluteString))

        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://fly.pl/wycieczka/egipt/sunrise/abc?operator=BVBX"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://fly.pl/wycieczka/egipt/sunrise/abc?children=2020-06-15"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://fly.pl/wycieczka/egipt/sunrise/abc?adults=2&children=2020-06-15,2018-04-10"
        ))
    }

    func testWakacjeLaunchURLAppendsOccupancyTokensAndValidates() {
        let offer = makeOffer(
            sourceHost: "wakacje.pl",
            offerURL: "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html",
            originCode: "POZ",
            departureDate: "2027-06-10",
            nights: 7,
            boardGroup: .allInclusive
        )

        let expectedByTravelers: [(HolidayTravelers, String)] = [
            (HolidayTravelers(adults: 2, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania"),
            (HolidayTravelers(adults: 1, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania,dla-singli"),
            (HolidayTravelers(adults: 3, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania,3dorosle"),
            (HolidayTravelers(adults: 4, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania,4dorosle"),
            (HolidayTravelers(adults: 5, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania,5doroslych"),
            (HolidayTravelers(adults: 6, children: 0), "od-2027-06-10,7-dni,all-inclusive,z-poznania,6doroslych"),
            (HolidayTravelers(adults: 2, children: 1), "od-2027-06-10,7-dni,all-inclusive,z-poznania,2dorosle-1dziecko-20200615"),
            (HolidayTravelers(adults: 1, children: 1), "od-2027-06-10,7-dni,all-inclusive,z-poznania,dla-singli-1dziecko-20200615"),
            (HolidayTravelers(adults: 2, children: 2), "od-2027-06-10,7-dni,all-inclusive,z-poznania,2dorosle-2dzieci-20200615-20200615"),
            (HolidayTravelers(adults: 2, children: 4), "od-2027-06-10,7-dni,all-inclusive,z-poznania,2dorosle-4dzieci-20200615-20200615-20200615-20200615"),
        ]

        for (travelers, expectedQuery) in expectedByTravelers {
            let url = HolidayURLValidator.launchURL(
                for: offer,
                travelers: travelers,
                todayIso: "2027-06-15"
            )
            XCTAssertEqual(url.query, expectedQuery)
            XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(url.absoluteString))
        }

        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,2dorosle"
        ))
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,1dorosla-1dziecko-20200615"
        ))
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,1dorosla-2dzieci-20200615-20180410"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,1dorosla"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,1dorosla-1dziecko"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,2dorosle-1dziecko"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?od-2027-06-10,7-dni,all-inclusive,z-poznania,7doroslych"
        ))
        XCTAssertNil(HolidayURLValidator.validatedOfferURL(
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html?offerId=1"
        ))
    }

    func testHolidayStorePersistsTravelersAndClampsCorruptedDefaults() {
        let store = HolidayStore(
            directoryURL: tempDir,
            defaultsSuiteName: defaultsSuiteName
        )
        XCTAssertEqual(store.loadTravelers(), .default)

        let family = HolidayTravelers(adults: 3, children: 2)
        store.saveTravelers(family)
        XCTAssertEqual(store.loadTravelers(), family)

        store.saveTravelers(.default)
        XCTAssertEqual(store.loadTravelers(), .default)
        XCTAssertNil(
            UserDefaults(suiteName: defaultsSuiteName)?.object(forKey: HolidayStore.travelersPrefsKey)
        )

        UserDefaults(suiteName: defaultsSuiteName)?.set(
            ["adults": 99, "children": -3],
            forKey: HolidayStore.travelersPrefsKey
        )
        XCTAssertEqual(store.loadTravelers(), HolidayTravelers(adults: 6, children: 0))
    }

    func testHolidayTravelersSheetDisclaimerMentionsPerAdultAndDefaultChildAge() {
        XCTAssertTrue(HolidayTravelersSheet.priceDisclaimer.contains("2 dorosłych"))
        XCTAssertTrue(HolidayTravelersSheet.priceDisclaimer.contains("7 lat"))
    }

    func testHolidayProviderRegistryDecouplesBlockedURLRules() {
        let blockedHost = URL(string: "https://fbsmaster.fly.pl/wycieczka/egipt/hotel/abc")!
        let encodedTester = URL(string: "https://fly.pl/%74ester/4/offer/abc")!
        let doubleEncodedTester = URL(string: "https://r.pl/%2574ester/hotel")!
        let allowedOffer = URL(string: "https://r.pl/egipt-wczasy/hilton-nubian")!
        let nonHolidayTester = URL(string: "https://ebilet.pl/tester/event")!

        XCTAssertTrue(HolidayProviderRegistry.isBlockedHolidayURL(blockedHost))
        XCTAssertTrue(HolidayProviderRegistry.isBlockedHolidayURL(encodedTester))
        XCTAssertTrue(HolidayProviderRegistry.isBlockedHolidayURL(doubleEncodedTester))
        XCTAssertFalse(HolidayProviderRegistry.isBlockedHolidayURL(allowedOffer))
        XCTAssertFalse(HolidayProviderRegistry.isBlockedHolidayURL(nonHolidayTester))

        XCTAssertTrue(AllowedWebDomains.isHardBlockedURL(blockedHost))
        XCTAssertTrue(AllowedWebDomains.isHardBlockedURL(encodedTester))
        XCTAssertFalse(AllowedWebDomains.isHardBlockedURL(allowedOffer))
    }

    func testBrowserFailureReasonAndErrorViewTypesWorkStandalone() {
        let reason = BrowserFailureReason.fromHTTPStatus(404, host: "www.r.pl")
        XCTAssertEqual(reason, .notFound(404))
        XCTAssertTrue(reason.showsSafariCTA)

        let errorView = BrowserErrorView(
            reason: reason,
            onRetry: {},
            onOpenInSafari: {}
        )
        XCTAssertEqual(errorView.reason, .notFound(404))
    }

    private func makeOffer(
        sourceHost: String,
        offerURL: String,
        originCode: String = "WAW",
        departureDate: String = "2027-06-10",
        nights: Int = 7,
        boardGroup: HolidayBoardGroup = .allInclusive,
        catalogHotelId: String? = nil
    ) -> HolidayOffer {
        HolidayOffer(
            id: "\(sourceHost):test",
            hotelName: "Test Resort",
            country: "Egipt",
            region: "Hurghada",
            operatorName: "Coral Travel",
            stars: 5,
            originCode: originCode,
            departureDate: departureDate,
            nights: nights,
            boardGroup: boardGroup,
            boardDescription: boardGroup.polishLabel,
            pricePerPerson: 2999,
            imageURL: URL(string: "https://cdn.dreamtours.pl/img/test.jpg")!,
            offerURL: URL(string: offerURL)!,
            sourceHost: sourceHost,
            score: 80.0,
            catalogHotelId: catalogHotelId
        )
    }

    private func queryItems(from url: URL) -> [URLQueryItem] {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    }

    private func firstValue(_ name: String, in items: [URLQueryItem]) -> String? {
        items.first(where: { $0.name == name })?.value
    }

    private func allValues(_ name: String, in items: [URLQueryItem]) -> [String] {
        items.filter { $0.name == name }.compactMap(\.value)
    }
}
