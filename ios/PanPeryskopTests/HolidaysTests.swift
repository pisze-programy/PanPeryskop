import Foundation
import SwiftUI
import XCTest
@testable import PanPeryskop

@MainActor
final class HolidaysTests: XCTestCase {
    private nonisolated(unsafe) var tempDir: URL!
    private nonisolated(unsafe) var defaultsSuiteName: String!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("HolidaysTests-\(UUID().uuidString)", isDirectory: true)
        defaultsSuiteName = "HolidaysTests.\(UUID().uuidString)"
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        if let tempDir {
            try? FileManager.default.removeItem(at: tempDir)
        }
        if let defaultsSuiteName {
            UserDefaults(suiteName: defaultsSuiteName)?.removePersistentDomain(forName: defaultsSuiteName)
        }
        super.tearDown()
    }

    private func makeClient() -> HTTPClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return HTTPClient(baseURL: "https://test.local", session: URLSession(configuration: config))
    }

    private func makeStore() -> HolidayStore {
        HolidayStore(directoryURL: tempDir, defaultsSuiteName: defaultsSuiteName)
    }

    private static let defaultTestNow = Date(timeIntervalSince1970: 1_796_800_000)

    private func makeViewModel(
        store: HolidayStore? = nil,
        nowProvider: @escaping () -> Date = { HolidaysTests.defaultTestNow },
        defaultCityId: String? = nil,
        analytics: HolidayAnalyticsSink = .live,
        imagePrefetcher: @escaping HolidayImagePrefetcher = { _, _ in }
    ) -> HolidaysViewModel {
        HolidaysViewModel(
            httpClient: makeClient(),
            store: store ?? makeStore(),
            nowProvider: nowProvider,
            defaultCityIdProvider: { defaultCityId },
            analytics: analytics,
            imagePrefetcher: imagePrefetcher
        )
    }

    private func makeOffer(
        id: String = "wakacje.pl:1",
        hotel: String = "Sunrise Resort",
        country: String = "Egipt",
        region: String = "Hurghada",
        operatorName: String = "Itaka",
        stars: Int = 5,
        origin: String = "POZ",
        departureDate: String = "2026-12-15",
        nights: Int = 7,
        boardGroup: HolidayBoardGroup = .allInclusive,
        boardDescription: String = "All Inclusive",
        price: Int = 2499,
        imageURL: String = "https://i.wakacje.pl/no-index/hotel/sample-570-428.jpg",
        offerURL: String = "https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/sunrise-1.html",
        sourceHost: String = "wakacje.pl",
        score: Double = 72.5,
        rating: Double? = 4.6,
        reviewsCount: Int? = 210,
        signalFlags: HolidaySignalFlags = [],
        tagFlags: HolidayOfferTag = [],
        discountPercent: Int? = nil,
        referencePricePLN: Int? = nil,
        discountSource: String? = nil,
        cornerBadge: HolidayCornerBadge? = nil,
        operatorCount: Int? = nil,
        maxOperatorPricePLN: Int? = nil,
        browseCapabilities: HolidayBrowseCapabilities? = nil,
        catalogHotelId: String? = nil
    ) -> HolidayOffer {
        HolidayOffer(
            id: id,
            hotelName: hotel,
            country: country,
            region: region,
            operatorName: operatorName,
            stars: stars,
            originCode: origin,
            departureDate: departureDate,
            nights: nights,
            boardGroup: boardGroup,
            boardDescription: boardDescription,
            pricePerPerson: price,
            imageURL: URL(string: imageURL)!,
            offerURL: URL(string: offerURL)!,
            sourceHost: sourceHost,
            score: score,
            rating: rating,
            reviewsCount: reviewsCount,
            signalFlagsRaw: signalFlags.rawValue,
            tagFlagsRaw: tagFlags.rawValue,
            discountPercent: discountPercent,
            referencePricePLN: referencePricePLN,
            discountSource: discountSource,
            cornerBadge: cornerBadge,
            operatorCount: operatorCount,
            maxOperatorPricePLN: maxOperatorPricePLN,
            browseCapabilities: browseCapabilities,
            catalogHotelId: catalogHotelId
        )
    }

    func testWireContractDecodesAndRejectsNonHTTPSOrQueryParams() throws {
        let validJSON = """
        {
          "id": "wakacje.pl:441850",
          "h": "Oasis Atlantico",
          "c": "Wyspy Zielonego Przylądka",
          "r": "Sal",
          "o": "Itaka",
          "s": 4,
          "or": "WAW",
          "d": "2027-01-15",
          "n": 7,
          "b": "all_inclusive",
          "bd": "Ultra Ai",
          "z": 3259,
          "im": "https://i.wakacje.pl/no-index/zdjecie/id/20001397915-570-428.jpg",
          "u": "https://www.wakacje.pl/oferty/wyspy-zielonego-przyladka/sal/santa-maria/oasis-441850.html",
          "sh": "wakacje.pl",
          "sc": 68.4,
          "rt": 4.55,
          "rc": 229,
          "fl": 6,
          "tg": 48,
          "dp": 20,
          "pp": 4070,
          "ds": "hist",
          "bg": "all_inclusive",
          "oc": 2,
          "mp": 3500
        }
        """.data(using: .utf8)!

        let decoded = try JSONDecoder().decode(HolidayOffer.self, from: validJSON)
        XCTAssertEqual(decoded.boardGroup, .allInclusive)
        XCTAssertEqual(HolidayBoardGroup.allInclusive.rawValue, "all_inclusive")
        XCTAssertEqual(HolidayCornerBadge.allInclusive.rawValue, "all_inclusive")
        XCTAssertEqual(decoded.cornerBadge, .allInclusive)
        XCTAssertTrue(decoded.isAllInclusive24h)
        XCTAssertTrue(decoded.tagFlags.contains(.exotic))
        XCTAssertTrue(decoded.hasVerifiedDiscount)
        XCTAssertEqual(decoded.operatorSpreadSavingsPLN, 241)

        let httpImageJSON = String(data: validJSON, encoding: .utf8)!
            .replacingOccurrences(of: "https://i.wakacje.pl", with: "http://i.wakacje.pl")
            .data(using: .utf8)!
        XCTAssertThrowsError(try JSONDecoder().decode(HolidayOffer.self, from: httpImageJSON))

        let queryOfferJSON = String(data: validJSON, encoding: .utf8)!
            .replacingOccurrences(of: "oasis-441850.html", with: "oasis-441850.html?ref=bad")
            .data(using: .utf8)!
        XCTAssertThrowsError(try JSONDecoder().decode(HolidayOffer.self, from: queryOfferJSON))

        let evilImageJSON = String(data: validJSON, encoding: .utf8)!
            .replacingOccurrences(
                of: "https://i.wakacje.pl/no-index/zdjecie/id/20001397915-570-428.jpg",
                with: "https://evil.example.com/a.jpg"
            )
            .data(using: .utf8)!
        XCTAssertNil(HolidayURLValidator.validatedImageURL("https://evil.example.com/a.jpg"))
        XCTAssertThrowsError(try JSONDecoder().decode(HolidayOffer.self, from: evilImageJSON))
    }

    func testURLValidatorAllowsVerifiedPolishProvidersAndRejectsFlyTesterHost() {
        let validOfferURLs = [
            "https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/pcIXoyTq4",
            "https://www.fly.pl/wycieczka/egipt,hurghada/sunrise/abc123",
            "https://dreamtours.pl/wakacje/egipt/hurghada/sunrise-102051",
            "https://www.dreamtours.pl/wakacje/grecja/kreta/hotel-42",
            "https://r.pl/egipt-hurghada/sunrise-resort",
            "https://www.r.pl/grecja-kreta/blue-bay",
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-441850.html",
            "https://www.tui.pl/wypoczynek/egipt/hotel/OfferCodeWS/ABC12345678901234",
            "https://urlop.pl/wakacje/malta/mellieha/solana/ftr-510538-123",
            "https://www.urlop.pl/wakacje/grecja/kreta/hotel/ftr-12345",
            "https://panperyskop.app/r/s?k=holiday&u=abc&sig=123",
            "https://api.panperyskop.app/r/s?k=holiday&u=abc&sig=123",
        ]
        for raw in validOfferURLs {
            XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(raw), "Expected valid offer URL: \(raw)")
        }

        let rejectedOfferURLs = [
            "https://fbsmaster.fly.pl/tester/4/offer/TOPT/2/0/p2So6T6ezedU40vs",
            "https://fbsmaster.fly.pl/wycieczka/egipt/sunrise/abc",
            "https://sub.fbsmaster.fly.pl/wycieczka/egipt/sunrise/abc",
            "https://fly.pl/tester/4/offer/TOPT/2/0/abc",
            "https://fly.pl/wycieczka/egipt/sunrise/abc?operator=BVBX",
            "https://fly.pl/",
            "https://panperyskop.app/privacy",
            "https://evil.example.com/wycieczka/egipt/sunrise",
            "http://fly.pl/wycieczka/egipt/sunrise/abc",
        ]
        for raw in rejectedOfferURLs {
            XCTAssertNil(HolidayURLValidator.validatedOfferURL(raw), "Expected rejected offer URL: \(raw)")
        }

        let validImageURLs = [
            "https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ece6",
            "https://static.fly.pl/images/hotel.jpg",
            "https://cdn.dreamtours.pl/img/hotels/giata/102051/hotel.jpg",
            "https://media.dreamtours.pl/hotels/102051.jpg",
            "https://img.r.pl/hotels/2516.jpg",
            "https://cdn.media.r.pl/hotels/2516.webp",
            "https://grafiki.r.pl/hotels/2516.jpg",
            "https://i.wakacje.pl/no-index/hotel/sample-570-428.jpg",
            "https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/a.jpg?dstw=360&dsth=270&type=1&quality=80",
            "https://cdn.urlop.pl/hotels/510538.jpg",
            "https://img.merlinx.pl/hotels/12345.jpg",
            "https://media.giata.com/images/102051.jpg",
        ]
        for raw in validImageURLs {
            XCTAssertNotNil(HolidayURLValidator.validatedImageURL(raw), "Expected valid image URL: \(raw)")
        }

        let rejectedImageURLs = [
            "https://fbsmaster.fly.pl/tester/4/image/a.jpg",
            "https://fbsmaster.fly.pl/img/a.jpg",
            "https://sub.fbsmaster.fly.pl/img/a.jpg",
            "https://fly.pl/tester/img/a.jpg",
            "http://cdn-1.fly.pl/img/a.jpg",
            "https://evil.example.com/hotel.jpg",
        ]
        for raw in rejectedImageURLs {
            XCTAssertNil(HolidayURLValidator.validatedImageURL(raw), "Expected rejected image URL: \(raw)")
        }

        XCTAssertTrue(AllowedWebDomains.isAllowed("fly.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("dreamtours.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("r.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("urlop.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("panperyskop.app"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("fbsmaster.fly.pl"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("sub.fbsmaster.fly.pl"))
    }

    func testDefaultSortIsCheapestAndCitySyncCoversAllCities() {
        XCTAssertEqual(HolidayFilterState().sort, .cheapest)

        XCTAssertEqual(HolidayCatalog.originCode(forCityId: "poznan"), "POZ")
        XCTAssertEqual(HolidayCatalog.originCode(forCityId: "bialystok"), "SZY")
        XCTAssertEqual(HolidayCatalog.originCode(forCityId: "koszalin"), "SZZ")
        XCTAssertEqual(HolidayCatalog.originCode(forCityId: "kolobrzeg"), "SZZ")
        XCTAssertEqual(HolidayCatalog.originCode(forCityId: "warszawa"), "WAW")

        let vm = makeViewModel(defaultCityId: "poznan")
        XCTAssertEqual(vm.selectedOriginCodes, ["POZ"])
        XCTAssertEqual(vm.selectedOriginCode, "POZ")
        XCTAssertEqual(vm.selectedOriginCityLabel, "Poznań")

        let bialystok = City(id: "bialystok", name: "Białystok", lat: 53.13, lng: 23.16)
        vm.syncCity(bialystok)
        XCTAssertEqual(vm.selectedOriginCodes, ["SZY"])
        XCTAssertEqual(vm.selectedOriginCode, "SZY")
    }

    func testMultiselectOriginPersistenceFormattingAndDeduplication() async {
        let store = makeStore()
        XCTAssertNil(store.loadSavedOriginCodes())

        store.saveOriginCode("POZ")
        XCTAssertEqual(store.loadSavedOriginCodes(), ["POZ"])

        store.saveOriginCodes(["POZ", "BER"])
        XCTAssertEqual(store.loadSavedOriginCodes(), ["POZ", "BER"])

        store.saveOriginCodes([])
        XCTAssertEqual(store.loadSavedOriginCodes(), [])

        let options = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: [], in: options), "Wszystkie")
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: ["POZ"], in: options), "Poznań")
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: ["POZ", "BER"], in: options), "Poznań +1")

        let pozOption = HolidayCatalog.defaultAirports.first { $0.code == "POZ" }!
        let berOption = HolidayCatalog.defaultAirports.first { $0.code == "BER" }!
        let wawOption = HolidayCatalog.defaultAirports.first { $0.code == "WAW" }!
        let wmiOption = HolidayCatalog.defaultAirports.first { $0.code == "WMI" }!
        XCTAssertEqual(HolidayCatalog.airportRowTitle(for: pozOption), "Poznań (POZ)")
        XCTAssertEqual(HolidayCatalog.airportRowTitle(for: berOption), "Berlin (BER)")
        XCTAssertEqual(HolidayCatalog.airportRowTitle(for: wawOption), "Warszawa (WAW)")
        XCTAssertEqual(HolidayCatalog.airportRowTitle(for: wmiOption), "Warszawa-Modlin (WMI)")
        XCTAssertEqual(HolidayCatalog.airportRowTitle(for: HolidayCatalog.allAirportsOption), "Wszystkie lotniska")

        let duplicateFromPoz = makeOffer(id: "poz:1", hotel: "Royal Bay", origin: "POZ", price: 2499)
        let cheaperFromBer = makeOffer(id: "ber:1", hotel: "Royal Bay", origin: "BER", price: 2199)
        let uniqueFromBer = makeOffer(id: "ber:2", hotel: "Sun Palace", origin: "BER", price: 2599)
        let merged = HolidayFiltering.deduplicateMultiOriginOffers([duplicateFromPoz, cheaperFromBer, uniqueFromBer])
        XCTAssertEqual(Set(merged.map(\.id)), ["ber:1", "ber:2"])

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"gen":"g1","etag":"\\"e2\\"","offerCount":2,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/POZ") {
                let body = """
                {"v":1,"origin":"POZ","gen":"g1","updatedAt":1700000000000,"offers":[
                  {"id":"poz:1","h":"Royal Bay","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2499,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/royal-1.html","sh":"wakacje.pl","sc":78.0}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"BER","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"ber:1","h":"Royal Bay","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"BER","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2199,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/royal-2.html","sh":"wakacje.pl","sc":78.0},
              {"id":"ber:2","h":"Sun Palace","c":"Grecja","r":"Kreta","o":"TUI","s":5,"or":"BER","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2599,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/sun-2.html","sh":"wakacje.pl","sc":80.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        vm.selectOrigins(["POZ", "BER"])
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(vm.showsOriginTag)
        XCTAssertEqual(vm.selectedOriginCityLabel, "Poznań +1")
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.id)), ["ber:1", "ber:2"])
    }

    func testKillSwitchHidesTabAndBlocksOriginRequests() async {
        var requestedPaths: [String] = []
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            requestedPaths.append(path)
            let body = """
            {"v":1,"enabled":false,"disabledMessage":"Wyłączone","updatedAt":1700000000000,"origins":[]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        XCTAssertFalse(vm.isHolidaysTabEnabled)
        XCTAssertEqual(AppTabBar.visibleTabs(isHolidaysEnabled: false), [.map, .list, .profile])
        XCTAssertEqual(AppTabBar.visibleTabs(isHolidaysEnabled: true), [.map, .list, .holidays, .profile])

        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertFalse(vm.isHolidaysTabEnabled)
        await vm.loadCurrentOriginIfNeeded()
        XCTAssertEqual(requestedPaths, ["/holidays/manifest"])
    }

    func testManifestEnableAnd304PreservesOffersAndPagination() async {
        var originRequests = 0
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"gen1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["ETag": "\"m1\""])!, body)
            }
            originRequests += 1
            if request.value(forHTTPHeaderField: "If-None-Match") == "\"e1\"" {
                return (HTTPURLResponse(url: request.url!, statusCode: 304, httpVersion: nil, headerFields: ["ETag": "\"e1\""])!, Data())
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"gen1","updatedAt":1700000000000,"offers":[
              {"id":"wakacje.pl:1","h":"Hotel One","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/hotel-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["ETag": "\"e1\""])!, body)
        }

        var currentDate = Date(timeIntervalSince1970: 1_796_800_000)
        let vm = makeViewModel(nowProvider: { currentDate })
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertTrue(vm.isHolidaysTabEnabled)
        XCTAssertEqual(vm.selectedOriginCode, "POZ")

        await vm.loadCurrentOriginIfNeeded()
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
        XCTAssertEqual(originRequests, 1)

        vm.visibleRowCount = 50
        currentDate = currentDate.addingTimeInterval(120)
        await vm.refreshByPull()
        XCTAssertEqual(originRequests, 2)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
        XCTAssertEqual(vm.visibleRowCount, 50)
    }

    func testAllInclusiveIncludes24hAndVocabularyTranslatesRawBoard() {
        let regularAllInclusive = makeOffer(id: "1", boardGroup: .allInclusive, boardDescription: "All Inclusive")
        let ultraAllInclusive = makeOffer(
            id: "2",
            boardGroup: .allInclusive,
            boardDescription: "Ultra Ai",
            tagFlags: [.ultraOr24hAllInclusive]
        )
        let halfBoard = makeOffer(id: "3", boardGroup: .hb, boardDescription: "Half Board")

        XCTAssertTrue(HolidayBoardFilter.allInclusive.matches(regularAllInclusive))
        XCTAssertTrue(HolidayBoardFilter.allInclusive.matches(ultraAllInclusive))
        XCTAssertFalse(HolidayBoardFilter.allInclusive.matches(halfBoard))

        XCTAssertFalse(HolidayBoardFilter.allInclusive24h.matches(regularAllInclusive))
        XCTAssertTrue(HolidayBoardFilter.allInclusive24h.matches(ultraAllInclusive))

        XCTAssertEqual(HolidayFormatters.boardLabel(for: ultraAllInclusive, languageCode: "pl_PL"), "All Inclusive 24h")
        XCTAssertEqual(HolidayFormatters.boardLabel(for: halfBoard, languageCode: "pl_PL"), "Dwa posiłki")
        XCTAssertEqual(Vocabulary.word("Maxx Ai", language: "pl_PL"), "All Inclusive 24h")
    }

    func testDealsChipAutoHidesUnderThreeOffersAndNightsBudgetRatingFiltersWork() {
        let twoDrops = [
            makeOffer(id: "1", nights: 16, price: 3000, rating: 4.8, discountPercent: 18, referencePricePLN: 3650, discountSource: "hist"),
            makeOffer(id: "2", nights: 21, price: 11500, rating: 4.5, discountPercent: 15, referencePricePLN: 13500, discountSource: "op"),
            makeOffer(id: "3", nights: 7, price: 2000, rating: 3.1, discountPercent: 20, referencePricePLN: 2500, discountSource: "arb"),
        ]
        XCTAssertFalse(HolidayFiltering.showsDealsChip(in: twoDrops))

        let threeDrops = twoDrops + [
            makeOffer(id: "4", nights: 14, price: 4200, rating: 3.9, discountPercent: 12, referencePricePLN: 4800, discountSource: "hist"),
        ]
        XCTAssertTrue(HolidayFiltering.showsDealsChip(in: threeDrops))
        XCTAssertEqual(HolidayFiltering.countMatching(threeDrops, state: HolidayFilterState(), todayIso: "2026-12-09"), 4)
        XCTAssertTrue(HolidayNightsBucket.longStay.matches(16))
        XCTAssertTrue(HolidayNightsBucket.longStay.matches(28))
        XCTAssertFalse(HolidayNightsBucket.longStay.matches(15))
        XCTAssertEqual(HolidayCatalog.budgetStepsPLN.count, 12)
        XCTAssertEqual(HolidayCatalog.budgetStepsPLN.first, 1_000)
        XCTAssertEqual(HolidayCatalog.budgetStepsPLN.last, 12_000)

        XCTAssertEqual(Region.europePoland.hotelScoreLabel(4.8), "Wyjątkowy")
        XCTAssertEqual(Region.europePoland.hotelScoreLabel(4.5), "Świetny")
        XCTAssertEqual(Region.europePoland.hotelScoreLabel(4.0), "Bardzo dobry")
        XCTAssertEqual(Region.europePoland.hotelScoreLabel(3.2), "Dobry")
        XCTAssertEqual(Region.europePoland.hotelScoreLabel(2.4), "Przeciętny")
        XCTAssertEqual(Region.europePoland.hotelScoreLabel(1.8), "Słaby")
        XCTAssertTrue(Region.europePoland.localPrice(1799).contains("799"))
        XCTAssertTrue(Region.europePoland.localPrice(1799).hasSuffix("zł"))
        XCTAssertFalse(Region.europePoland.localPrice(1799).contains("6"))
    }

    func testDatePersistenceAcrossMidnightAndYearAwareFormatting() {
        let store = makeStore()
        let window = HolidayDateWindow(fromIso: "2026-12-15", toIso: "2027-01-10")
        store.saveDateWindow(window)

        XCTAssertEqual(store.loadDateWindow(todayIso: "2026-12-10"), window)
        XCTAssertEqual(
            store.loadDateWindow(todayIso: "2026-12-20"),
            HolidayDateWindow(fromIso: "2026-12-20", toIso: "2027-01-10")
        )
        XCTAssertNil(store.loadDateWindow(todayIso: "2027-01-11"))

        XCTAssertEqual(HolidayFormatters.dateRangePill(nil, referenceYear: 2026), "Kiedy")
        XCTAssertEqual(HolidayFormatters.dateRangePill(window, referenceYear: 2026), "15 gru – 10 sty 2027")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2026-12-16", referenceYear: 2026), "16 gru")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2027-01-09", referenceYear: 2026), "9 sty")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2027-02-03", referenceYear: 2026), "3 lut")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2027-04-17", referenceYear: 2026), "17 kwi")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2027-10-18", referenceYear: 2026), "18 paź")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2028-01-09", referenceYear: 2026), "09.01.28")
        XCTAssertEqual(HolidayRatingTier.good.label(for: .europePoland), "Min. Dobry")
        XCTAssertEqual(HolidayRatingTier.exceptional.label(for: .europePoland), "Min. Wyjątkowy")

        let cal = AppConstants.warsawCalendar
        let dec1 = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12))!
        let crossYearTitle = DayListSheet.navigationTitle(
            baseTitle: "Wybierz daty",
            draftRange: DayRange(startOffset: 14, endOffset: 45),
            now: dec1,
            showsYearWhenDifferent: true
        )
        XCTAssertTrue(crossYearTitle.contains("2027"))
    }

    func testCornerBadgeRemovesWineglassAndKeepsDropTop10UrgentLastMinute() {
        let todayIso = "2026-12-09"

        let verifiedDrop = makeOffer(
            id: "d1",
            discountPercent: 22,
            referencePricePLN: 3200,
            discountSource: "hist"
        )
        XCTAssertEqual(HolidayFiltering.resolveCornerBadge(for: verifiedDrop, todayIso: todayIso), .drop(percent: 22))

        let top10Offer = makeOffer(id: "t1", tagFlags: [.top10])
        XCTAssertEqual(HolidayFiltering.resolveCornerBadge(for: top10Offer, todayIso: todayIso), .top10)

        let urgentLastMinute = makeOffer(id: "lm1", departureDate: "2026-12-15", tagFlags: [.lastMinute])
        XCTAssertEqual(HolidayFiltering.resolveCornerBadge(for: urgentLastMinute, todayIso: todayIso), .lastMinuteUrgent)

        let regularAllInclusive = makeOffer(id: "ai1", departureDate: "2027-06-15", boardGroup: .allInclusive, cornerBadge: .allInclusive)
        XCTAssertNil(HolidayFiltering.resolveCornerBadge(for: regularAllInclusive, todayIso: todayIso))

        let fakeArbitrage = makeOffer(
            id: "a1",
            boardGroup: .ro,
            discountPercent: 18,
            referencePricePLN: 3000,
            discountSource: "arb"
        )
        XCTAssertNil(HolidayFiltering.resolveCornerBadge(for: fakeArbitrage, todayIso: todayIso))
    }

    func testHolidayFuzzyMatcherAndSearchDiscoveryHub() {
        let offers = [
            makeOffer(id: "1", hotel: "Sunrise Crystal Bay", country: "Egipt", region: "Hurghada", operatorName: "Coral Travel", stars: 5, departureDate: "2027-07-10", price: 2400, score: 88, rating: 4.8, reviewsCount: 300, tagFlags: [.firstMinute, .ultraOr24hAllInclusive]),
            makeOffer(id: "2", hotel: "Creta Maris Beach", country: "Grecja", region: "Kreta", operatorName: "Itaka", stars: 5, departureDate: "2027-06-12", price: 2900, score: 86, rating: 4.7, reviewsCount: 250, tagFlags: [.firstMinute]),
            makeOffer(id: "3", hotel: "Delphin Imperial", country: "Turcja", region: "Antalya", operatorName: "TUI", stars: 5, departureDate: "2026-12-14", price: 2100, score: 84, rating: 4.6, reviewsCount: 180, tagFlags: [.lastMinute, .top10]),
            makeOffer(id: "4", hotel: "Albatros Citadel", country: "Egipt", region: "Hurghada", operatorName: "Rainbow", stars: 5, departureDate: "2027-07-20", price: 2600, score: 82, rating: 4.6, reviewsCount: 210, tagFlags: [.firstMinute]),
            makeOffer(id: "5", hotel: "Titanic Mardan", country: "Egipt", region: "Sharm el Sheikh", operatorName: "Itaka", stars: 5, departureDate: "2027-08-02", price: 2700, score: 81, rating: 4.5, reviewsCount: 150, tagFlags: [.firstMinute]),
            makeOffer(id: "6", hotel: "Zanzibar Dream", country: "Zanzibar", region: "Nungwi", operatorName: "Itaka", stars: 4, departureDate: "2027-01-20", price: 4900, score: 79, rating: 4.5, reviewsCount: 90, tagFlags: [.exotic]),
        ]

        let docs = HolidayFuzzyMatcher.prepareDocuments(from: offers, todayIso: "2026-12-09")
        XCTAssertEqual(HolidayFuzzyMatcher.search(query: "sunrize", in: docs).first?.offer.id, "1")
        XCTAssertEqual(HolidayFuzzyMatcher.search(query: "Coral", in: docs).first?.offer.id, "1")
        XCTAssertFalse(HolidayFuzzyMatcher.search(query: "hurgada", in: docs).isEmpty)
        XCTAssertFalse(HolidayFuzzyMatcher.search(query: "First Minute", in: docs).isEmpty)
        XCTAssertTrue(HolidayFuzzyMatcher.search(query: "Lato 2027", in: docs).isEmpty)
        XCTAssertEqual(HolidayFuzzyMatcher.search(query: "5 gwiazdek", in: docs).count, 5)

        let partitioned = HolidayFuzzyMatcher.search(
            query: "Itaka",
            in: docs,
            matchesFilter: { $0.country == "Grecja" }
        )
        XCTAssertEqual(partitioned.inFilter.count, 1)
        XCTAssertEqual(partitioned.outsideFilterCount, 2)

        let hub = HolidayDiscoveryHubBuilder.build(
            offers: offers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertFalse(hub.isEmpty)
        XCTAssertEqual(hub.recommendedShelf?.title, "Polecane · Poznań")
        XCTAssertEqual(hub.popularCountries.count, 4)
        XCTAssertEqual(hub.valueShelf?.title, "Świetna cena do jakości")
        XCTAssertTrue(hub.countryShelves.contains { $0.title == "Top hotele: Egipt" })

        let tinyHub = HolidayDiscoveryHubBuilder.build(
            offers: Array(offers.prefix(2)),
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertFalse(tinyHub.isEmpty)
        XCTAssertTrue(tinyHub.quickPresets.contains { $0.id == "all_inclusive" })
        XCTAssertTrue(tinyHub.quickPresets.contains { $0.id == "five_stars" })

        let plainOffers = [
            makeOffer(id: "plain-1", hotel: "Plain One", country: "Grecja", stars: 4, departureDate: "2027-07-10", boardGroup: .bb, boardDescription: "Śniadania"),
            makeOffer(id: "plain-2", hotel: "Plain Two", country: "Turcja", stars: 4, departureDate: "2027-08-10", boardGroup: .bb, boardDescription: "Śniadania"),
        ]
        let plainTinyHub = HolidayDiscoveryHubBuilder.build(
            offers: plainOffers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertTrue(plainTinyHub.isEmpty)
    }

    func testInAppBrowserAwsWafAndAllowedDomainsAndRemoteImageFailure() {
        XCTAssertTrue(AllowedWebDomains.isAllowed("www.wakacje.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("www.tui.pl"))

        let url = URL(string: "https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/a-1.html")!
        let waf405 = HTTPURLResponse(
            url: url,
            statusCode: 405,
            httpVersion: nil,
            headerFields: ["x-amzn-waf-action": "challenge"]
        )!
        let waf403 = HTTPURLResponse(
            url: url,
            statusCode: 403,
            httpVersion: nil,
            headerFields: ["X-Amzn-Waf-Action": "captcha"]
        )!
        let plain403 = HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!

        XCTAssertTrue(BrowserModel.isAwsWafChallenge(waf405))
        XCTAssertTrue(BrowserModel.isAwsWafChallenge(waf403))
        XCTAssertFalse(BrowserModel.isAwsWafChallenge(plain403))
        XCTAssertFalse(BrowserModel.shouldCancelNavigationResponse(
            isForMainFrame: true,
            response: waf405,
            hasPaintedDestination: false
        ))
        XCTAssertTrue(BrowserModel.shouldCancelNavigationResponse(
            isForMainFrame: true,
            response: plain403,
            hasPaintedDestination: false
        ))

        let blankURL = URL(string: "about:blank")!
        XCTAssertEqual(
            AffiliateRedirect.externalOpenURL(current: blankURL, fallback: url, hasPainted: false),
            url
        )
        XCTAssertTrue(RemoteImage<EmptyView>.shouldMarkFailed(for: nil))

        let tuiThumb = URL(string: "https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/SSH1/w24/1.jpg?dstw=360&dsth=270&type=1&quality=80")!
        let upgraded = HolidayURLValidator.heroBannerImageURL(from: tuiThumb)
        XCTAssertTrue(upgraded.absoluteString.contains("dstw=720"))
        XCTAssertTrue(upgraded.absoluteString.contains("dsth=540"))
    }

    func testRichDiscoveryInterleavingUnderDefaultCheapestAndHighlightPacing() async {
        let countries = ["Egipt", "Grecja", "Hiszpania", "Turcja", "Portugalia", "Cypr"]
        let cheapLowRated = makeOffer(
            id: "cheap-bad",
            hotel: "Cheap Motel",
            country: "Malta",
            stars: 3,
            departureDate: "2026-12-12",
            nights: 3,
            boardGroup: .ro,
            price: 589,
            score: 20,
            rating: 3.1,
            reviewsCount: 15
        )
        let richOffers: [HolidayOffer] = (0..<36).map { index in
            makeOffer(
                id: "wk:\(index)",
                hotel: "Resort \(index)",
                country: countries[index % countries.count],
                departureDate: index % 3 == 0 ? "2026-12-12" : "2027-06-15",
                price: 1500 + index * 90,
                score: 92 - Double(index),
                rating: 4.7,
                reviewsCount: 180,
                tagFlags: index % 3 == 0 ? [.lastMinute, .top10] : [.firstMinute, .exotic]
            )
        }
        let allOffers = [cheapLowRated] + richOffers

        let plan = await Task.detached {
            HolidayDiscoveryPlanner.buildPlan(
                originOffers: allOffers,
                allCountryFallbackOffers: allOffers,
                showsOriginTag: false,
                originCityLabel: "Poznań",
                filter: HolidayFilterState(),
                todayIso: "2026-12-09"
            )
        }.value

        XCTAssertEqual(plan.filteredOffers.count, 37)
        XCTAssertEqual(plan.filteredOffers.first?.id, "cheap-bad")

        let inlineModules = plan.verticalEntries.compactMap { entry -> HolidayDiscoveryModule? in
            if case .module(let mod) = entry { return mod }
            return nil
        }
        XCTAssertFalse(inlineModules.isEmpty)
        for pair in zip(inlineModules, inlineModules.dropFirst()) {
            XCTAssertFalse(pair.0.isHeroBanner && pair.1.isHeroBanner)
        }
        let heroBanner = inlineModules.compactMap { mod -> HolidayHeroBanner? in
            if case .heroBanner(let banner) = mod { return banner }
            return nil
        }.first
        XCTAssertNotNil(heroBanner)
        XCTAssertNotEqual(heroBanner?.offer.id, "cheap-bad")

        let offerEntries = plan.verticalEntries.compactMap { entry -> (String, Bool)? in
            if case .offer(let offer, _, let highlighted) = entry { return (offer.id, highlighted) }
            return nil
        }
        let highlightedIndices = offerEntries.enumerated().compactMap { $0.element.1 ? $0.offset : nil }
        XCTAssertGreaterThanOrEqual(highlightedIndices.count, 2)
        XCTAssertLessThanOrEqual(highlightedIndices.filter { $0 < 4 }.count, 1)
        for pair in zip(highlightedIndices, highlightedIndices.dropFirst()) {
            XCTAssertGreaterThanOrEqual(pair.1 - pair.0, 4)
        }

        let router = AppRouter()
        router.selectTab(.holidays)
        XCTAssertEqual(router.holidaysResetToken, 0)
        router.selectTab(.holidays)
        XCTAssertEqual(router.holidaysResetToken, 1)
    }

    func testHighlightsAppearOnFirstPageUnderCheapestWithLiveLikeCatalogAndBannerFloor() {
        let countries = ["Egipt", "Grecja", "Hiszpania", "Turcja", "Portugalia", "Cypr"]
        let cheapThreeStar: [HolidayOffer] = (0..<200).map { index in
            makeOffer(
                id: "cheap:\(index)",
                hotel: "Budget Inn \(index)",
                country: countries[index % countries.count],
                stars: 3,
                origin: "BER",
                departureDate: "2026-12-14",
                nights: 5,
                boardGroup: .bb,
                price: 600 + index * 3,
                score: 30 + Double(index % 15),
                rating: 3.6,
                reviewsCount: 40
            )
        }
        let premiumFiveStar: [HolidayOffer] = (0..<1000).map { index in
            makeOffer(
                id: "prem:\(index)",
                hotel: "Grand Resort \(index)",
                country: countries[index % countries.count],
                stars: 5,
                origin: "POZ",
                departureDate: "2027-06-15",
                nights: 7,
                boardGroup: .allInclusive,
                price: 2500 + index * 2,
                score: 85 + Double(index % 10),
                rating: 4.8,
                reviewsCount: 250,
                tagFlags: [.top10, .firstMinute]
            )
        }

        let plan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: cheapThreeStar + premiumFiveStar,
            allCountryFallbackOffers: [],
            showsOriginTag: true,
            originCityLabel: "Poznań +1",
            originCityByCode: ["BER": "Berlin", "POZ": "Poznań"],
            filter: HolidayFilterState(),
            todayIso: "2026-12-09"
        )

        let offerEntries = plan.verticalEntries.compactMap { entry -> (String, Bool)? in
            if case .offer(let offer, _, let highlighted) = entry { return (offer.id, highlighted) }
            return nil
        }
        let highlightedIndices = offerEntries.enumerated().compactMap { $0.element.1 ? $0.offset : nil }
        let firstPageHighlights = highlightedIndices.filter { $0 < 25 }
        XCTAssertGreaterThanOrEqual(firstPageHighlights.count, 2)
        XCTAssertLessThanOrEqual(highlightedIndices.filter { $0 < 4 }.count, 1)
        for pair in zip(highlightedIndices, highlightedIndices.dropFirst()) {
            XCTAssertGreaterThanOrEqual(pair.1 - pair.0, 4)
        }

        let shelfCard = HolidayShelfCardPresentation.make(
            for: cheapThreeStar[0],
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: true,
            originCityByCode: ["BER": "Berlin"],
            region: .europePoland
        )
        XCTAssertEqual(shelfCard.topMetaText, "Berlin · Egipt")

        let onlyThreeStarPlan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: Array(cheapThreeStar.prefix(40)),
            allCountryFallbackOffers: [],
            showsOriginTag: false,
            originCityLabel: "Berlin",
            filter: HolidayFilterState(),
            todayIso: "2026-12-09"
        )
        let threeStarBanners = onlyThreeStarPlan.verticalEntries.compactMap { entry -> HolidayHeroBanner? in
            if case .module(.heroBanner(let banner)) = entry { return banner }
            return nil
        }
        XCTAssertTrue(threeStarBanners.isEmpty)
    }

    func testRapidAirportSwitchIgnoresStaleFailureAndDuplicateManifestCodesDoNotTrap() async {
        let duplicateOrigins = [
            HolidayOriginMeta(code: "POZ", city: "Poznań", name: "Poznań", country: "PL", tier: 1, gen: "g1", etag: "e1", offerCount: 10, updatedAt: 1),
            HolidayOriginMeta(code: "POZ", city: "Poznań", name: "Poznań", country: "PL", tier: 1, gen: "g2", etag: "e2", offerCount: 12, updatedAt: 2),
            HolidayOriginMeta(code: "WAW", city: "Warszawa", name: "Warszawa - Chopin", country: "PL", tier: 1, gen: "g3", etag: "e3", offerCount: 20, updatedAt: 3),
        ]
        let options = HolidayCatalog.airportOptions(from: duplicateOrigins)
        XCTAssertTrue(options.contains { $0.code == "POZ" })
        XCTAssertTrue(options.contains { $0.code == "WAW" })

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"WAW","city":"Warszawa","name":"Warszawa - Chopin","country":"PL","tier":1,"gen":"g2","etag":"\\"e2\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/POZ") {
                return (HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
            }
            let body = """
            {"v":1,"origin":"WAW","gen":"g2","updatedAt":1700000000000,"offers":[
              {"id":"wakacje.pl:99","h":"Warsaw Resort","c":"Grecja","r":"Kreta","o":"Itaka","s":5,"or":"WAW","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2599,"im":"https://i.wakacje.pl/no-index/hotel/w-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/warsaw-99.html","sh":"wakacje.pl","sc":80.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        vm.selectOrigin("POZ")
        vm.selectOrigin("WAW")
        await vm.waitForOriginFetchForTesting()

        XCTAssertEqual(vm.selectedOriginCode, "WAW")
        XCTAssertNil(vm.errorMessage)
        XCTAssertFalse(vm.isInitialLoading)
        XCTAssertEqual(vm.currentOriginOffers.first?.id, "wakacje.pl:99")
    }

    func testLossySnapshotDecodingDropsInvalidOfferAndKeepsValidOffers() throws {
        let json = """
        {
          "v": 1,
          "origin": "POZ",
          "gen": "g1",
          "updatedAt": 1700000000000,
          "offers": [
            {"id":"wakacje.pl:1","h":"Good One","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/good-1.html","sh":"wakacje.pl","sc":75.0},
            {"id":"wakacje.pl:bad","h":"Bad URL","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://evil.example.com/bad.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/bad.html","sh":"wakacje.pl","sc":70.0},
            {"id":"wakacje.pl:2","h":"Good Two","c":"Grecja","r":"Kreta","o":"Coral","s":4,"or":"POZ","d":"2026-12-22","n":7,"b":"hb","bd":"Half Board","z":2400,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/good-2.html","sh":"wakacje.pl","sc":72.0}
          ]
        }
        """.data(using: .utf8)!

        let snapshot = try JSONDecoder().decode(HolidayOriginSnapshot.self, from: json)
        XCTAssertEqual(snapshot.offers.map(\.id), ["wakacje.pl:1", "wakacje.pl:2"])
    }

    func testOriginCodeValidationRejectsMalformedCodes() async {
        XCTAssertTrue(APIClient.isValidHolidayOriginCode("POZ"))
        XCTAssertTrue(APIClient.isValidHolidayOriginCode("ALL"))
        XCTAssertTrue(APIClient.isValidHolidayOriginCode("A1"))
        XCTAssertTrue(APIClient.isValidHolidayOriginCode("ABCD"))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode(""))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("A"))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("ABCDE"))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("POZ "))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("POZ/x"))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("POZ?a=1"))
        XCTAssertFalse(APIClient.isValidHolidayOriginCode("POŻ"))

        var requestCount = 0
        StubURLProtocol.handler = { request in
            requestCount += 1
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data())
        }

        let client = makeClient()
        do {
            _ = try await APIClient.fetchHolidaysOriginSnapshot(originCode: "../etc", using: client)
            XCTFail("Expected invalid origin code to throw")
        } catch let error as APIError {
            guard case .invalidResponse = error else {
                XCTFail("Unexpected APIError: \(error)")
                return
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertEqual(requestCount, 0)
    }

    func testSelectOriginResetsFeedPlanAndUpdatesPlanningState() async {
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"KTW","city":"Katowice","name":"Katowice","country":"PL","tier":1,"gen":"g2","etag":"\\"e2\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"KTW","gen":"g2","updatedAt":1700000000000,"offers":[
              {"id":"wakacje.pl:ktw1","h":"Katowice Sun","c":"Grecja","r":"Kreta","o":"Itaka","s":4,"or":"KTW","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2200,"im":"https://i.wakacje.pl/no-index/hotel/k-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/ktw-1.html","sh":"wakacje.pl","sc":76.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        vm.setLoadedOffersForTesting([makeOffer(id: "poz1", origin: "POZ")], originCode: "POZ")
        XCTAssertEqual(vm.feedPlan.filteredOffers.map(\.id), ["poz1"])

        vm.selectOrigin("KTW")
        XCTAssertEqual(vm.feedPlan, .empty)
        XCTAssertTrue(vm.isInitialLoading)

        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertFalse(vm.isInitialLoading)
        XCTAssertFalse(vm.isPlanning)
        XCTAssertEqual(vm.feedPlan.filteredOffers.map(\.id), ["wakacje.pl:ktw1"])
    }

    func testSeedInitialOriginAndManifestGenChangeReloadActiveOrigin() async {
        var currentGen = "g1"
        var fetchedPaths: [String] = []
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            fetchedPaths.append(path)
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"gen":"g1","etag":"\\"ea\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"\(currentGen)","etag":"\\"ep\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let origin = path.hasSuffix("/POZ") ? "POZ" : "ALL"
            let offerId = "\(origin):\(currentGen)"
            let body = """
            {"v":1,"origin":"\(origin)","gen":"\(currentGen)","updatedAt":1700000000000,"offers":[
              {"id":"\(offerId)","h":"Hotel \(origin)","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"\(origin)","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/hotel-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.loadCurrentOriginIfNeeded()
        XCTAssertEqual(vm.selectedOriginCode, "ALL")

        vm.seedInitialOriginIfNeeded(cityId: "poznan")
        await vm.waitForOriginFetchForTesting()
        XCTAssertEqual(vm.selectedOriginCode, "POZ")
        XCTAssertEqual(vm.currentOriginOffers.first?.id, "POZ:g1")

        currentGen = "g2"
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.waitForOriginFetchForTesting()
        XCTAssertEqual(vm.currentOriginOffers.first?.id, "POZ:g2")
        XCTAssertTrue(fetchedPaths.contains("/holidays/origins/POZ"))
    }

    func testSmallOriginLazilyFetchesAllFallbackOnce() async {
        var allFetchCount = 0
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"gen":"g1","etag":"\\"ea\\"","offerCount":3,"updatedAt":1700000000000},
                  {"code":"IEG","city":"Zielona Góra","name":"Zielona Góra","country":"PL","tier":3,"gen":"g1","etag":"\\"ei\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/ALL") {
                allFetchCount += 1
                let body = """
                {"v":1,"origin":"ALL","gen":"g1","updatedAt":1700000000000,"offers":[
                  {"id":"all:1","h":"Alpha","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"WAW","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/a-1.html","sh":"wakacje.pl","sc":80.0},
                  {"id":"all:2","h":"Beta","c":"Grecja","r":"Kreta","o":"Coral","s":4,"or":"KRK","d":"2026-12-21","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2300,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/b-2.html","sh":"wakacje.pl","sc":78.0},
                  {"id":"all:3","h":"Gamma","c":"Turcja","r":"Antalya","o":"TUI","s":5,"or":"KTW","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2400,"im":"https://i.wakacje.pl/no-index/hotel/c-570-428.jpg","u":"https://www.wakacje.pl/oferty/turcja/antalya/belek/c-3.html","sh":"wakacje.pl","sc":76.0}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"IEG","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"ieg:1","h":"Small Airport Hotel","c":"Egipt","r":"Hurghada","o":"Itaka","s":4,"or":"IEG","d":"2026-12-20","n":7,"b":"hb","bd":"Half Board","z":2500,"im":"https://i.wakacje.pl/no-index/hotel/i-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/i-1.html","sh":"wakacje.pl","sc":70.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "zielona-gora", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        await vm.waitForAllFallbackForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertEqual(allFetchCount, 1)
        vm.updateCountries(["Malediwy"])
        await vm.waitForPlanForTesting()
        XCTAssertEqual(allFetchCount, 1)
        XCTAssertEqual(vm.feedPlan.emptyFallbackShelves.first?.title, "Najlepsze okazje")
    }

    func testAllFallbackFetchResetsOnFailureAndOriginSwitch() async {
        var allAttempts = 0
        var shouldFailAll = true
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"gen":"g1","etag":"\\"ea\\"","offerCount":3,"updatedAt":1700000000000},
                  {"code":"IEG","city":"Zielona Góra","name":"Zielona Góra","country":"PL","tier":3,"gen":"g1","etag":"\\"ei\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"SZY","city":"Olsztyn","name":"Olsztyn","country":"PL","tier":3,"gen":"g1","etag":"\\"es\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/ALL") {
                allAttempts += 1
                if shouldFailAll {
                    return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
                }
                let body = """
                {"v":1,"origin":"ALL","gen":"g1","updatedAt":1700000000000,"offers":[
                  {"id":"all:1","h":"Alpha","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"WAW","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/a-1.html","sh":"wakacje.pl","sc":80.0},
                  {"id":"all:2","h":"Beta","c":"Grecja","r":"Kreta","o":"Coral","s":4,"or":"KRK","d":"2026-12-21","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2300,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/b-2.html","sh":"wakacje.pl","sc":78.0},
                  {"id":"all:3","h":"Gamma","c":"Turcja","r":"Antalya","o":"TUI","s":5,"or":"BER","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2400,"im":"https://i.wakacje.pl/no-index/hotel/c-570-428.jpg","u":"https://www.wakacje.pl/oferty/turcja/antalya/belek/c-3.html","sh":"wakacje.pl","sc":76.0}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let origin = path.hasSuffix("/SZY") ? "SZY" : "IEG"
            let body = """
            {"v":1,"origin":"\(origin)","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"\(origin):1","h":"Tiny Airport Hotel","c":"Egipt","r":"Hurghada","o":"Itaka","s":4,"or":"\(origin)","d":"2026-12-20","n":7,"b":"hb","bd":"Half Board","z":2500,"im":"https://i.wakacje.pl/no-index/hotel/i-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/i-1.html","sh":"wakacje.pl","sc":70.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "zielona-gora", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        await vm.waitForAllFallbackForTesting()
        XCTAssertEqual(allAttempts, 1)

        vm.selectOrigin("SZY")
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        await vm.waitForAllFallbackForTesting()
        XCTAssertEqual(allAttempts, 2)

        shouldFailAll = false
        vm.updateCountries(["Malediwy"])
        await vm.waitForPlanForTesting()
        await vm.waitForAllFallbackForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(allAttempts, 3)
        XCTAssertEqual(vm.feedPlan.emptyFallbackShelves.first?.title, "Najlepsze okazje")
    }

    func testMultiOriginSelectionNormalizesAllAirportsAndFiltersCleanly() async {
        XCTAssertEqual(HolidayCatalog.knownOriginCodes.count, 17)
        XCTAssertTrue(HolidayCatalog.normalizedOriginSelection(HolidayCatalog.knownOriginCodes).isEmpty)
        XCTAssertTrue(HolidayCatalog.normalizedOriginSelection(["PL15"]).isEmpty)

        let options = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: HolidayCatalog.knownOriginCodes, in: options), "Wszystkie")
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: ["BER", "PRG"], in: options), "Berlin +1")
        XCTAssertEqual(HolidayCatalog.displayOriginsLabel(for: ["POZ", "BER"], in: options), "Poznań +1")

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"gen":"g1","etag":"\\"ea\\"","offerCount":4,"updatedAt":1700000000000},
                  {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"gen":"g1","etag":"\\"eb\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"gen":"g1","etag":"\\"ep\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/ALL") {
                let body = """
                {"v":1,"origin":"ALL","gen":"g1","updatedAt":1700000000000,"offers":[
                  {"id":"waw:1","h":"Warsaw Resort","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"WAW","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/a-1.html","sh":"wakacje.pl","sc":80.0},
                  {"id":"poz:1","h":"Poznan Resort","c":"Grecja","r":"Kreta","o":"Coral","s":4,"or":"POZ","d":"2026-12-21","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2200,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/grecja/kreta/heraklion/b-2.html","sh":"wakacje.pl","sc":78.0},
                  {"id":"ber:all","h":"Berlin Resort","c":"Turcja","r":"Antalya","o":"TUI","s":5,"or":"BER","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2000,"im":"https://i.wakacje.pl/no-index/hotel/c-570-428.jpg","u":"https://www.wakacje.pl/oferty/turcja/antalya/belek/c-3.html","sh":"wakacje.pl","sc":76.0},
                  {"id":"prg:all","h":"Prague Resort","c":"Hiszpania","r":"Majorka","o":"TUI","s":4,"or":"PRG","d":"2026-12-23","n":7,"b":"hb","bd":"Half Board","z":1950,"im":"https://i.wakacje.pl/no-index/hotel/d-570-428.jpg","u":"https://www.wakacje.pl/oferty/hiszpania/majorka/palma/d-4.html","sh":"wakacje.pl","sc":74.0}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasSuffix("/BER") {
                let body = """
                {"v":1,"origin":"BER","gen":"g1","updatedAt":1700000000000,"offers":[
                  {"id":"ber:1","h":"Berlin Direct","c":"Turcja","r":"Antalya","o":"TUI","s":5,"or":"BER","d":"2026-12-22","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2000,"im":"https://i.wakacje.pl/no-index/hotel/c-570-428.jpg","u":"https://www.wakacje.pl/oferty/turcja/antalya/belek/c-3.html","sh":"wakacje.pl","sc":76.0}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"PRG","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"prg:1","h":"Prague Direct","c":"Hiszpania","r":"Majorka","o":"TUI","s":4,"or":"PRG","d":"2026-12-23","n":7,"b":"hb","bd":"Half Board","z":1950,"im":"https://i.wakacje.pl/no-index/hotel/d-570-428.jpg","u":"https://www.wakacje.pl/oferty/hiszpania/majorka/palma/d-4.html","sh":"wakacje.pl","sc":74.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel()
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.originCode)), ["WAW", "POZ", "BER", "PRG"])

        vm.selectOrigins(["BER", "PRG"])
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.selectedOriginCityLabel, "Berlin +1")
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.originCode)), ["BER", "PRG"])

        vm.selectOrigins([])
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.selectedOriginCityLabel, "Wszystkie")
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.originCode)), ["WAW", "POZ", "BER", "PRG"])
    }

    func testBiggestDiscountSortVisibilityAndRowPresentation() {
        XCTAssertFalse(
            HolidaySortOption.visibleOptions(showsDealsChip: false, currentSort: .cheapest)
                .contains(.biggestDiscount)
        )
        XCTAssertTrue(
            HolidaySortOption.visibleOptions(showsDealsChip: false, currentSort: .biggestDiscount)
                .contains(.biggestDiscount)
        )
        XCTAssertTrue(
            HolidaySortOption.visibleOptions(showsDealsChip: true, currentSort: .cheapest)
                .contains(.biggestDiscount)
        )

        let expiredLastMinuteHot = makeOffer(
            id: "lm-expired",
            departureDate: "2027-01-25",
            boardGroup: .ro,
            tagFlags: [.lastMinute],
            cornerBadge: .hot
        )
        XCTAssertNil(HolidayFiltering.resolveCornerBadge(for: expiredLastMinuteHot, todayIso: "2026-12-09"))

        let overCapHist = makeOffer(
            id: "overcap",
            price: 1000,
            discountPercent: 61,
            referencePricePLN: 2600,
            discountSource: "hist"
        )
        XCTAssertFalse(overCapHist.hasVerifiedDiscount)

        let tinyDrop = makeOffer(
            id: "tiny",
            price: 900,
            discountPercent: 10,
            referencePricePLN: 999,
            discountSource: "hist"
        )
        XCTAssertFalse(tinyDrop.hasVerifiedDiscount)

        let validOpDrop = makeOffer(
            id: "op-ok",
            stars: 5,
            origin: "BER",
            price: 2000,
            rating: 4.8,
            discountPercent: 22,
            referencePricePLN: 2600,
            discountSource: "op",
            operatorCount: 2,
            maxOperatorPricePLN: 2250
        )
        XCTAssertTrue(validOpDrop.hasVerifiedDiscount)

        let presentation = HolidayRowPresentation.make(
            for: validOpDrop,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: true,
            originCityByCode: ["BER": "Berlin"],
            region: .europePoland
        )
        XCTAssertEqual(presentation.originBadgeText, "Berlin")
        XCTAssertEqual(presentation.cornerBadge, .drop(percent: 22))
        XCTAssertTrue(presentation.accessibilitySummary.contains("5 gwiazdek"))
        XCTAssertTrue(presentation.accessibilitySummary.contains("Obniżka 22 procent"))
        XCTAssertTrue(presentation.accessibilitySummary.contains("250"))
        XCTAssertTrue(presentation.accessibilitySummary.contains("taniej"))
        XCTAssertTrue(presentation.accessibilitySummary.contains("Berlin"))
    }

    func testPullRefreshFailureDoesNotLockCooldownAndCorruptStoreFileRemoved() async throws {
        var shouldFailOrigin = true
        var originRequests = 0
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            originRequests += 1
            if shouldFailOrigin {
                return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data("{}".utf8))
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"wakacje.pl:1","h":"Hotel One","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/hotel-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let currentDate = Date(timeIntervalSince1970: 1_796_800_000)
        let store = makeStore()
        let vm = makeViewModel(store: store, nowProvider: { currentDate })
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)

        await vm.refreshByPull()
        XCTAssertEqual(originRequests, 1)

        shouldFailOrigin = false
        await vm.refreshByPull()
        XCTAssertEqual(originRequests, 2)

        await vm.refreshByPull()
        XCTAssertEqual(originRequests, 2)

        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        let corruptURL = tempDir.appendingPathComponent("origin_KTW.json")
        try Data("{corrupt".utf8).write(to: corruptURL)
        XCTAssertTrue(FileManager.default.fileExists(atPath: corruptURL.path))
        let corruptSnapshot = await store.loadSnapshot(for: "KTW")
        XCTAssertNil(corruptSnapshot)
        XCTAssertFalse(FileManager.default.fileExists(atPath: corruptURL.path))

        let entries: [HolidayFeedEntry] = (0..<5).map { idx in
            let offer = makeOffer(id: "e-\(idx)")
            let presentation = HolidayRowPresentation.make(
                for: offer,
                todayIso: "2026-12-09",
                referenceYear: 2026,
                showsOriginTag: false,
                originCityByCode: [:],
                region: .europePoland
            )
            return .offer(offer, presentation: presentation, isHighlighted: false)
        }
        XCTAssertEqual(HolidaysViewModel.sliceVerticalEntries(entries, maxOfferRows: 2).count, 2)
    }

    func testHolidayDiskCacheEnforcesLRUEvictionAndThirtyDayTTL() async {
        let baseDate = Date(timeIntervalSince1970: 1_800_000_000)
        let probeSnapshot = HolidayOriginSnapshot(
            origin: "WAW",
            gen: "g1",
            updatedAt: 1_800_000_000_000,
            offers: (0..<12).map { index in
                makeOffer(id: "waw:\(index)", hotel: "Grand Palace Resort \(index)", origin: "WAW")
            }
        )
        let rawSample = (try? JSONEncoder().encode(
            CachedHolidaySnapshot(snapshot: probeSnapshot, etag: "\"e1\"", savedAt: baseDate)
        )) ?? Data(repeating: 0x41, count: 4096)
        let encodedSampleSize = HolidayDiskCache.compressPayload(rawSample).count
        let capBytes = encodedSampleSize * 2 + 64

        let cache = HolidayDiskCache(
            directoryURL: tempDir.appendingPathComponent("lru-cache", isDirectory: true),
            maxBytes: capBytes,
            ttlSeconds: HolidayDiskCache.defaultTTLSeconds
        )

        let pozSnap = HolidayOriginSnapshot(origin: "POZ", gen: "g1", updatedAt: 1, offers: probeSnapshot.offers)
        let ktwSnap = HolidayOriginSnapshot(origin: "KTW", gen: "g1", updatedAt: 1, offers: probeSnapshot.offers)
        let gdnSnap = HolidayOriginSnapshot(origin: "GDN", gen: "g1", updatedAt: 1, offers: probeSnapshot.offers)

        await cache.saveSnapshot(pozSnap, originCode: "POZ", etag: "\"p\"", now: baseDate)
        await cache.saveSnapshot(ktwSnap, originCode: "KTW", etag: "\"k\"", now: baseDate.addingTimeInterval(10))

        let touchedPoz = await cache.loadSnapshot(for: "POZ", now: baseDate.addingTimeInterval(20))
        XCTAssertNotNil(touchedPoz)

        await cache.saveSnapshot(gdnSnap, originCode: "GDN", etag: "\"g\"", now: baseDate.addingTimeInterval(30))

        let cachedFiles = await cache.cachedFileNames()
        let totalBytes = await cache.totalSizeBytes()
        XCTAssertLessThanOrEqual(totalBytes, capBytes)
        XCTAssertTrue(cachedFiles.contains("origin_POZ.json"))
        XCTAssertTrue(cachedFiles.contains("origin_GDN.json"))
        XCTAssertFalse(cachedFiles.contains("origin_KTW.json"))

        let withinTTL = baseDate.addingTimeInterval(29 * 24 * 60 * 60)
        let validBeforeExpiry = await cache.loadSnapshot(for: "GDN", now: withinTTL)
        XCTAssertNotNil(validBeforeExpiry)

        let pastTTL = baseDate.addingTimeInterval(31 * 24 * 60 * 60)
        let expiredPoz = await cache.loadSnapshot(for: "POZ", now: pastTTL)
        XCTAssertNil(expiredPoz)
        let filesAfterExpiry = await cache.cachedFileNames()
        XCTAssertFalse(filesAfterExpiry.contains("origin_POZ.json"))

        let indexedStore = HolidayStore(
            directoryURL: tempDir.appendingPathComponent("indexed-store", isDirectory: true),
            defaultsSuiteName: defaultsSuiteName,
            maxCacheBytes: capBytes,
            cacheTTLSeconds: HolidayDiskCache.defaultTTLSeconds
        )
        XCTAssertFalse(indexedStore.hasCachedSnapshot(for: "POZ"))
        await indexedStore.saveSnapshot(pozSnap, originCode: "POZ", etag: "\"p\"", now: baseDate)
        await indexedStore.saveSnapshot(ktwSnap, originCode: "KTW", etag: "\"k\"", now: baseDate.addingTimeInterval(10))
        XCTAssertTrue(indexedStore.hasCachedSnapshot(for: "POZ"))
        XCTAssertTrue(indexedStore.hasCachedSnapshot(for: "KTW"))

        _ = await indexedStore.loadSnapshot(for: "POZ", now: baseDate.addingTimeInterval(20))
        await indexedStore.saveSnapshot(gdnSnap, originCode: "GDN", etag: "\"g\"", now: baseDate.addingTimeInterval(30))
        XCTAssertTrue(indexedStore.hasCachedSnapshot(for: "POZ"))
        XCTAssertTrue(indexedStore.hasCachedSnapshot(for: "GDN"))
        XCTAssertFalse(indexedStore.hasCachedSnapshot(for: "KTW"))

        let expiredFromStore = await indexedStore.loadSnapshot(for: "POZ", now: pastTTL)
        XCTAssertNil(expiredFromStore)
        XCTAssertFalse(indexedStore.hasCachedSnapshot(for: "POZ"))
    }

    func testLaunchURLMapsAllAirportsAndBoardsAndPassesThroughTuiAndUnknown() {
        let airportMap: [(String, String)] = [
            ("WAW", "z-warszawy-chopin"),
            ("WMI", "z-warszawy-modlin"),
            ("RDO", "z-warszawy-radom"),
            ("SZZ", "ze-szczecina"),
            ("KTW", "z-katowic"),
            ("GDN", "z-gdanska"),
            ("KRK", "z-krakowa"),
            ("WRO", "z-wroclawia"),
            ("POZ", "z-poznania"),
            ("BER", "z-berlina"),
            ("RZE", "z-rzeszowa"),
            ("LCJ", "z-lodzi"),
            ("LUZ", "z-lublina"),
            ("BZG", "z-bydgoszczy"),
            ("PRG", "z-pragi"),
            ("IEG", "z-zielonej-gory"),
            ("SZY", "z-olsztyna"),
        ]
        XCTAssertEqual(airportMap.count, 17)

        for (code, expectedToken) in airportMap {
            let offer = makeOffer(
                origin: code,
                departureDate: "2027-01-14",
                nights: 5,
                boardGroup: .allInclusive
            )
            let url = HolidayURLValidator.launchURL(for: offer)
            XCTAssertEqual(
                url.query,
                "od-2027-01-14,5-dni,all-inclusive,\(expectedToken)",
                "Airport \(code) should map to \(expectedToken)"
            )
        }

        let boardMap: [(HolidayBoardGroup, String)] = [
            (.allInclusive, "all-inclusive"),
            (.hb, "HB"),
            (.bb, "BB"),
            (.ro, "wlasne"),
            (.prog, "ZO"),
            (.fb, "FB"),
        ]
        for (board, expectedToken) in boardMap {
            let offer = makeOffer(
                origin: "POZ",
                departureDate: "2027-06-10",
                nights: 7,
                boardGroup: board
            )
            let url = HolidayURLValidator.launchURL(for: offer)
            XCTAssertEqual(url.query, "od-2027-06-10,7-dni,\(expectedToken),z-poznania")
        }

        let tuiOffer = makeOffer(
            origin: "POZ",
            offerURL: "https://www.tui.pl/wypoczynek/egipt/hurghada/sunrise/OfferCodeWS/POZHRG20270114",
            sourceHost: "tui.pl"
        )
        XCTAssertEqual(HolidayURLValidator.launchURL(for: tuiOffer), tuiOffer.offerURL)

        let unknownOriginOffer = makeOffer(origin: "XXX")
        XCTAssertEqual(HolidayURLValidator.launchURL(for: unknownOriginOffer), unknownOriginOffer.offerURL)
    }

    func testHotelGroupingVariantAPreservesSortOrderAndPolishNightsGrammar() {
        XCTAssertEqual(HolidayFormatters.nightsLabel(1), "1 noc")
        XCTAssertEqual(HolidayFormatters.nightsLabel(2), "2 noce")
        XCTAssertEqual(HolidayFormatters.nightsLabel(3), "3 noce")
        XCTAssertEqual(HolidayFormatters.nightsLabel(4), "4 noce")
        XCTAssertEqual(HolidayFormatters.nightsLabel(5), "5 nocy")
        XCTAssertEqual(HolidayFormatters.nightsLabel(7), "7 nocy")
        XCTAssertEqual(HolidayFormatters.nightsLabel(12), "12 nocy")

        let offers = [
            makeOffer(id: "r1", hotel: "Riu Palace Maldives", country: "Malediwy", region: "Atol Nilandhe", departureDate: "2027-01-14", nights: 5, boardGroup: .allInclusive, price: 14042),
            makeOffer(id: "r2", hotel: "Riu Palace Maldives", country: "Malediwy", region: "Atol Nilandhe", departureDate: "2027-03-30", nights: 3, boardGroup: .allInclusive, price: 15132),
            makeOffer(id: "s1", hotel: "Single Resort", country: "Egipt", region: "Hurghada", departureDate: "2026-12-15", nights: 1, boardGroup: .hb, price: 1834),
            makeOffer(id: "m1", hotel: "Mixed Board Hotel", country: "Grecja", region: "Kreta", departureDate: "2027-05-10", nights: 7, boardGroup: .bb, boardDescription: "Bed & Breakfast", price: 2100),
            makeOffer(id: "m2", hotel: "Mixed Board Hotel", country: "Grecja", region: "Kreta", departureDate: "2027-05-17", nights: 7, boardGroup: .hb, boardDescription: "Half Board", price: 2500),
        ]

        let sorted = HolidayFiltering.filterAndSort(offers, state: HolidayFilterState(), todayIso: "2026-12-09")
        let groups = HolidayHotelGroup.group(sorted)
        XCTAssertEqual(groups.count, 3)
        XCTAssertEqual(groups.map(\.primaryOffer.id), ["s1", "m1", "r1"])

        let singlePresentation = HolidayRowPresentation.make(
            for: groups[0],
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertTrue(singlePresentation.termPills.isEmpty)
        XCTAssertEqual(singlePresentation.tripSummaryText, "15 gru · 1 noc · Dwa posiłki")

        let mixedPresentation = HolidayRowPresentation.make(
            for: groups[1],
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(mixedPresentation.termPills.count, 2)
        XCTAssertTrue(mixedPresentation.termPills[0].label.contains("7 nocy"))
        XCTAssertTrue(mixedPresentation.termPills[0].label.contains("Śniadania"))
        XCTAssertTrue(mixedPresentation.termPills[1].label.contains("Dwa posiłki"))
        XCTAssertFalse(mixedPresentation.termPills[0].label.contains("7n"))
        XCTAssertFalse(mixedPresentation.termPills[0].label.contains("BB"))

        let riuPresentation = HolidayRowPresentation.make(
            for: groups[2],
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(riuPresentation.termPills.count, 2)
        XCTAssertTrue(riuPresentation.termPills[0].isPrimary)
        XCTAssertFalse(riuPresentation.termPills[1].isPrimary)
        XCTAssertTrue(riuPresentation.termPills[0].label.contains("14 sty · 5 nocy"))
        XCTAssertTrue(riuPresentation.termPills[1].label.contains("30 mar · 3 noce"))
        XCTAssertFalse(riuPresentation.termPills[0].label.contains("All Inclusive"))
        XCTAssertEqual(riuPresentation.tripSummaryText, "All Inclusive")
    }

    func testCoverCandidatesRanksLuxuryExteriorFiveStarAndScopesCountryFacets() {
        XCTAssertTrue(HolidayCatalog.exoticCountries.contains("Indonezja"))
        XCTAssertTrue(HolidayCatalog.exoticCountries.contains("Gambia"))

        let offers = [
            makeOffer(
                id: "budget3",
                hotel: "Budget Inn",
                country: "Grecja",
                stars: 3,
                price: 1200,
                imageURL: "https://i.wakacje.pl/no-index/hotel/budget-570-428.jpg",
                rating: 3.5,
                reviewsCount: 10
            ),
            makeOffer(
                id: "lobby5",
                hotel: "Lobby Palace",
                country: "Grecja",
                stars: 5,
                price: 9000,
                imageURL: "https://i.wakacje.pl/no-index/hotel/lobby-recepcja-570-428.jpg",
                rating: 4.8,
                reviewsCount: 200
            ),
            makeOffer(
                id: "tui5",
                hotel: "TUI Resort",
                country: "Grecja",
                stars: 5,
                price: 8500,
                imageURL: "https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/a.jpg?dstw=360&dsth=270",
                rating: 4.7,
                reviewsCount: 150
            ),
            makeOffer(
                id: "flagship5",
                hotel: "Stella Island Luxury",
                country: "Grecja",
                stars: 5,
                price: 7800,
                imageURL: "https://i.wakacje.pl/no-index/hotel/stella-exterior-570-428.jpg",
                rating: 4.85,
                reviewsCount: 320
            ),
            makeOffer(
                id: "second5",
                hotel: "Creta Maris",
                country: "Grecja",
                stars: 5,
                price: 5400,
                imageURL: "https://i.wakacje.pl/no-index/hotel/creta-maris-570-428.jpg",
                rating: 4.7,
                reviewsCount: 280
            ),
            makeOffer(
                id: "bali",
                hotel: "Bali Resort",
                country: "Indonezja",
                stars: 5,
                boardGroup: .bb,
                price: 6900,
                imageURL: "https://i.wakacje.pl/no-index/hotel/bali-570-428.jpg",
                rating: 4.8,
                reviewsCount: 90
            ),
        ]

        let greeceOffers = offers.filter { $0.country == "Grecja" }
        let candidates = HolidayCoverRanker.rankCoverCandidates(from: greeceOffers)
        XCTAssertEqual(candidates.count, 5)
        XCTAssertEqual(candidates.first?.absoluteString, "https://i.wakacje.pl/no-index/hotel/stella-exterior-570-428.jpg")
        XCTAssertEqual(candidates[1].absoluteString, "https://i.wakacje.pl/no-index/hotel/creta-maris-570-428.jpg")

        var boardOnlyFilter = HolidayFilterState()
        boardOnlyFilter.boards = [.allInclusive]
        boardOnlyFilter.countries = ["Grecja"]
        let plan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: offers,
            allCountryFallbackOffers: [],
            showsOriginTag: false,
            originCityLabel: "Poznań",
            filter: boardOnlyFilter,
            todayIso: "2026-12-09"
        )
        XCTAssertEqual(plan.countryFacets.map(\.country), ["Grecja"])
        XCTAssertEqual(plan.countryFacets.first?.coverCandidates.count, 5)
        XCTAssertEqual(plan.countryFacets.first?.group, .popular)
    }

    func testRoundTripTagFilteringPresentationAndFuzzySearch() {
        XCTAssertEqual(HolidayOfferTag.roundTrip.rawValue, 1024)

        let offers = [
            makeOffer(
                id: "rt1",
                hotel: "Cesarskie Miasta",
                country: "Maroko",
                region: "Wycieczka objazdowa",
                operatorName: "Rainbow",
                departureDate: "2026-12-18",
                boardGroup: .hb,
                price: 2877,
                tagFlags: [.roundTrip]
            ),
            makeOffer(
                id: "sum1",
                hotel: "Maxx Royal",
                country: "Turcja",
                region: "Antalya",
                departureDate: "2027-07-10",
                boardGroup: .allInclusive,
                price: 4999
            ),
            makeOffer(
                id: "lm1",
                hotel: "Rewaya Resort",
                country: "Egipt",
                region: "Hurghada",
                departureDate: "2026-12-15",
                boardGroup: .allInclusive,
                price: 1899,
                tagFlags: [.lastMinute]
            ),
        ]

        var roundTripFilter = HolidayFilterState()
        roundTripFilter.tripTypes = [.roundTrip]
        let filtered = HolidayFiltering.filterAndSort(offers, state: roundTripFilter, todayIso: "2026-12-09")
        XCTAssertEqual(filtered.map(\.id), ["rt1"])

        let rtPresentation = HolidayRowPresentation.make(
            for: offers[0],
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(rtPresentation.eyebrowText, "Maroko · Rainbow")
        XCTAssertTrue(rtPresentation.isRoundTrip)

        let docs = HolidayFuzzyMatcher.prepareDocuments(from: offers, todayIso: "2026-12-09")
        XCTAssertEqual(HolidayFuzzyMatcher.search(query: "objazdowe", in: docs).map(\.offer.id), ["rt1"])
    }

    func testSkeletonInitialLoadingAndOriginSwitchClearsMergedOffersForOfflineErrors() async {
        let coldVM = makeViewModel(defaultCityId: "poznan")
        XCTAssertTrue(coldVM.isInitialLoading)

        let cachedStore = makeStore()
        let snapshot = HolidayOriginSnapshot(
            origin: "POZ",
            gen: "g1",
            updatedAt: 1_700_000_000_000,
            offers: [makeOffer(id: "cached:1", origin: "POZ")]
        )
        await cachedStore.saveSnapshot(snapshot, originCode: "POZ", etag: "\"e1\"")
        let warmVM = makeViewModel(store: cachedStore, defaultCityId: "poznan")
        XCTAssertFalse(warmVM.isInitialLoading)

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"GDN","city":"Gdańsk","name":"Gdańsk","country":"PL","tier":1,"gen":"g2","etag":"\\"e2\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
        }

        let switchVM = makeViewModel(defaultCityId: "poznan")
        await switchVM.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        switchVM.setLoadedOffersForTesting([makeOffer(id: "poz:1", origin: "POZ")], originCode: "POZ")
        XCTAssertFalse(switchVM.currentOriginOffers.isEmpty)

        switchVM.selectOrigin("GDN")
        XCTAssertTrue(switchVM.currentOriginOffers.isEmpty)
        XCTAssertTrue(switchVM.isInitialLoading)
        XCTAssertTrue(switchVM.isAirportFilterActive)

        await switchVM.waitForOriginFetchForTesting()
        XCTAssertFalse(switchVM.isInitialLoading)
        XCTAssertNotNil(switchVM.errorMessage)
        XCTAssertFalse(switchVM.shouldShowSkeleton)
    }

    func testFrameOneSkeletonHoldsAcrossColdRegionUpdateAndWarmDiskCacheUntilPlanCommits() async {
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"g1","updatedAt":1700000000000,"offers":[
              {"id":"poz:1","h":"Hotel One","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2026-12-20","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2100,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/hotel-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let coldVM = makeViewModel(defaultCityId: "poznan")
        coldVM.updateRegion(.europePoland)
        XCTAssertTrue(coldVM.shouldShowSkeleton)
        await coldVM.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertTrue(coldVM.isHolidaysTabEnabled)
        XCTAssertTrue(coldVM.isInitialLoading)
        XCTAssertTrue(coldVM.shouldShowSkeleton)

        await coldVM.loadCurrentOriginIfNeeded()
        await coldVM.waitForPlanForTesting()
        XCTAssertTrue(coldVM.hasCompletedInitialPlan)
        XCTAssertFalse(coldVM.shouldShowSkeleton)

        let warmStore = makeStore()
        let snapshot = HolidayOriginSnapshot(
            origin: "POZ",
            gen: "g1",
            updatedAt: 1_700_000_000_000,
            offers: [makeOffer(id: "warm:1", origin: "POZ")]
        )
        await warmStore.saveSnapshot(snapshot, originCode: "POZ", etag: "\"e1\"")
        let warmVM = makeViewModel(store: warmStore, defaultCityId: "poznan")
        XCTAssertFalse(warmVM.isInitialLoading)
        XCTAssertFalse(warmVM.hasCompletedInitialPlan)
        XCTAssertTrue(warmVM.shouldShowSkeleton)

        await warmVM.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertTrue(warmVM.shouldShowSkeleton)
        await warmVM.loadCurrentOriginIfNeeded()
        await warmVM.waitForPlanForTesting()
        XCTAssertTrue(warmVM.hasCompletedInitialPlan)
        XCTAssertFalse(warmVM.shouldShowSkeleton)
        XCTAssertEqual(warmVM.feedPlan.filteredOffers.map(\.id), ["warm:1"])
    }

    func testMultiOriginDistinctAirportTermPillsAndPolishOfferCountGrammar() {
        XCTAssertEqual(HolidayFormatters.offersCountText(1), "1 oferta")
        XCTAssertEqual(HolidayFormatters.offersCountText(2), "2 oferty")
        XCTAssertEqual(HolidayFormatters.offersCountText(5), "5 ofert")
        XCTAssertEqual(HolidayFormatters.offersCountCTA(1), "Pokaż 1 ofertę")
        XCTAssertEqual(HolidayFormatters.offersCountCTA(3), "Pokaż 3 oferty")
        XCTAssertEqual(HolidayFormatters.offersCountCTA(12), "Pokaż 12 ofert")

        let berlinTerm = makeOffer(id: "ber:1", hotel: "Royal Bay", origin: "BER", departureDate: "2027-01-14", nights: 5, price: 2100)
        let poznanTerm = makeOffer(id: "poz:1", hotel: "Royal Bay", origin: "POZ", departureDate: "2027-01-21", nights: 7, price: 2450)
        let group = HolidayHotelGroup.group([berlinTerm, poznanTerm]).first!
        XCTAssertTrue(group.hasDistinctOrigins)

        let multiOriginPresentation = HolidayRowPresentation.make(
            for: group,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: true,
            originCityByCode: ["BER": "Berlin", "POZ": "Poznań"],
            region: .europePoland
        )
        XCTAssertEqual(multiOriginPresentation.termPills.count, 2)
        XCTAssertTrue(multiOriginPresentation.termPills[0].label.contains("Berlin"))
        XCTAssertTrue(multiOriginPresentation.termPills[1].label.contains("Poznań"))
        XCTAssertTrue(multiOriginPresentation.termPills[1].accessibilityLabel.contains("Wylot: Poznań"))

        let sameOriginGroup = HolidayHotelGroup.group([
            poznanTerm,
            makeOffer(id: "poz:2", hotel: "Royal Bay", origin: "POZ", departureDate: "2027-02-01", nights: 7, price: 2600),
        ]).first!
        XCTAssertFalse(sameOriginGroup.hasDistinctOrigins)
        let sameOriginPresentation = HolidayRowPresentation.make(
            for: sameOriginGroup,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: true,
            originCityByCode: ["POZ": "Poznań"],
            region: .europePoland
        )
        XCTAssertFalse(sameOriginPresentation.termPills[0].label.contains("Poznań"))
    }

    func testInlineTermPillsAreCappedAndTermsSheetFormatsAndSortsAllTerms() {
        let terms: [HolidayOffer] = (0..<7).map { index in
            makeOffer(
                id: "term:\(index)",
                hotel: "Grand Marina",
                country: "Grecja",
                region: "Kreta",
                operatorName: index % 2 == 0 ? "Itaka" : "Rainbow",
                origin: index % 2 == 0 ? "POZ" : "WAW",
                departureDate: String(format: "2027-07-%02d", 10 - index),
                nights: 7,
                price: 2100 + index * 150
            )
        }
        let fourTermsGroup = HolidayHotelGroup.group(Array(terms.prefix(4))).first!
        let fourPresentation = HolidayRowPresentation.make(
            for: fourTermsGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: true,
            originCityByCode: ["POZ": "Poznań", "WAW": "Warszawa"],
            region: .europePoland
        )
        XCTAssertEqual(fourPresentation.termPills.count, 4)
        XCTAssertEqual(fourPresentation.overflowTermsCount, 0)
        XCTAssertNil(fourPresentation.moreTermsLabel)
        XCTAssertEqual(fourPresentation.allTerms.count, 4)

        let sevenTermsGroup = HolidayHotelGroup.group(terms).first!
        let cappedPresentation = HolidayRowPresentation.make(
            for: sevenTermsGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: true,
            originCityByCode: ["POZ": "Poznań", "WAW": "Warszawa"],
            region: .europePoland
        )
        XCTAssertEqual(cappedPresentation.termPills.count, HolidayRowPresentation.maxInlineTermPills)
        XCTAssertEqual(cappedPresentation.overflowTermsCount, 3)
        XCTAssertEqual(cappedPresentation.moreTermsLabel, "+3 więcej")
        XCTAssertEqual(cappedPresentation.allTerms.count, 7)

        let earliestSorted = HolidayHotelTermsSheet.sortedTerms(terms, by: .earliest)
        XCTAssertEqual(earliestSorted.first?.departureDate, "2027-07-04")
        XCTAssertEqual(earliestSorted.last?.departureDate, "2027-07-10")

        let cheapestSorted = HolidayHotelTermsSheet.sortedTerms(earliestSorted, by: .cheapest)
        XCTAssertEqual(cheapestSorted.first?.pricePerPerson, 2100)
        XCTAssertEqual(
            HolidayHotelTermsSheet.formattedDateRange(for: terms[0], referenceYear: 2027),
            "10 lip – 17 lip"
        )
        XCTAssertEqual(
            HolidayHotelTermsSheet.airportLabel(for: "POZ", originCityByCode: ["POZ": "Poznań"]),
            "Poznań (POZ)"
        )

        let ratedStarOffer = makeOffer(stars: 5, rating: 4.85, reviewsCount: 800)
        let ratedNoStarOffer = makeOffer(stars: 0, rating: 4.85, reviewsCount: 800)
        let unratedStarOffer = makeOffer(stars: 5, rating: nil, reviewsCount: nil)
        let bareOffer = makeOffer(stars: 0, rating: nil, reviewsCount: nil)
        XCTAssertEqual(
            HolidayHotelTermsSheet.headerMetaDisplayText(for: ratedStarOffer, termsCount: 7, region: .europePoland),
            "★★★★★ · Wyjątkowy · 7 ofert"
        )
        XCTAssertEqual(
            HolidayHotelTermsSheet.headerMetaDisplayText(for: ratedNoStarOffer, termsCount: 7, region: .europePoland),
            "Wyjątkowy · 7 ofert"
        )
        XCTAssertEqual(
            HolidayHotelTermsSheet.headerMetaDisplayText(for: unratedStarOffer, termsCount: 7, region: .europePoland),
            "★★★★★ · 7 ofert"
        )
        XCTAssertEqual(
            HolidayHotelTermsSheet.headerMetaDisplayText(for: bareOffer, termsCount: 7, region: .europePoland),
            "7 ofert"
        )
    }

    func testProgramBoardFilterAndSheetBoardVisibility() {
        let cityBreakOffer = makeOffer(
            id: "cb1",
            hotel: "Rome Central",
            country: "Włochy",
            region: "Rzym",
            stars: 3,
            nights: 3,
            boardGroup: .bb,
            boardDescription: "Śniadania",
            price: 1299,
            tagFlags: [.cityBreak]
        )
        let programOffer = makeOffer(
            id: "prog1",
            hotel: "Gruzja Objazd",
            country: "Gruzja",
            region: "Wycieczka objazdowa",
            stars: 3,
            nights: 7,
            boardGroup: .prog,
            boardDescription: "Zgodnie z programem",
            price: 3299,
            tagFlags: [.roundTrip]
        )
        let beachOffer = makeOffer(
            id: "beach1",
            hotel: "Maxx Royal",
            country: "Turcja",
            region: "Antalya",
            stars: 5,
            nights: 7,
            boardGroup: .allInclusive,
            boardDescription: "All Inclusive",
            price: 3999
        )

        XCTAssertEqual(HolidayBoardFilter.program.label, "Wg programu")
        XCTAssertTrue(HolidayBoardFilter.program.matches(programOffer))
        XCTAssertFalse(HolidayBoardFilter.program.matches(beachOffer))

        let availableBoardsWithoutProg = HolidayFilterSheet.collectAvailableBoards(from: [cityBreakOffer, beachOffer])
        let visibleBoardsWithoutProg = HolidayFilterSheet.visibleBoards(
            available: availableBoardsWithoutProg,
            selected: []
        )
        XCTAssertFalse(visibleBoardsWithoutProg.contains(.program))
        XCTAssertTrue(visibleBoardsWithoutProg.contains(.allInclusive))
        XCTAssertTrue(visibleBoardsWithoutProg.contains(.bedAndBreakfast))

        let visibleBoardsWithSelectedProg = HolidayFilterSheet.visibleBoards(
            available: availableBoardsWithoutProg,
            selected: [.program]
        )
        XCTAssertTrue(visibleBoardsWithSelectedProg.contains(.program))
    }

    func testRoomOnlyBoardIsOmittedFromCardsAndTermPillsAndTermsCountIsRemoved() {
        let singleRoomOnly = makeOffer(
            id: "ro-single",
            hotel: "City Stay",
            country: "Malta",
            region: "Sliema",
            departureDate: "2026-12-16",
            nights: 3,
            boardGroup: .ro,
            boardDescription: "Własne",
            price: 571
        )
        let singlePresentation = HolidayRowPresentation.make(
            for: singleRoomOnly,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(singlePresentation.tripSummaryText, "16 gru · 3 noce")
        XCTAssertFalse(singlePresentation.tripSummaryText.contains("Własne"))
        XCTAssertFalse(singlePresentation.accessibilitySummary.contains("Własne"))

        let mixedRoomOnly = makeOffer(
            id: "ro-term",
            hotel: "Harbor Suites",
            country: "Malta",
            region: "Valletta",
            departureDate: "2026-12-16",
            nights: 3,
            boardGroup: .ro,
            boardDescription: "Room Only",
            price: 571
        )
        let mixedBreakfast = makeOffer(
            id: "bb-term",
            hotel: "Harbor Suites",
            country: "Malta",
            region: "Valletta",
            departureDate: "2026-12-16",
            nights: 2,
            boardGroup: .bb,
            boardDescription: "Bed & Breakfast",
            price: 614
        )
        let group = HolidayHotelGroup.group([mixedRoomOnly, mixedBreakfast]).first!
        let mixedPresentation = HolidayRowPresentation.make(
            for: group,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        let expectedRoomOnlyPrice = Region.europePoland.localPrice(571)
        let expectedBreakfastPrice = Region.europePoland.localPrice(614)
        XCTAssertEqual(mixedPresentation.tripSummaryText, "")
        XCTAssertEqual(mixedPresentation.termPills.count, 2)
        XCTAssertEqual(mixedPresentation.termPills[0].label, "16 gru · 3 noce · \(expectedRoomOnlyPrice)")
        XCTAssertEqual(mixedPresentation.termPills[1].label, "16 gru · 2 noce · Śniadania · \(expectedBreakfastPrice)")
        XCTAssertFalse(mixedPresentation.termPills[0].label.contains("Własne"))
        XCTAssertFalse(mixedPresentation.termPills[0].accessibilityLabel.contains("Własne"))
    }

    func testArtworkCatalogMapsNormalizedCountriesAndScopesFilterSheet() {
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Turcja"), "holiday_country_turcja")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Włochy"), "holiday_country_wlochy")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Zjednoczone Emiraty Arabskie"), "holiday_country_emiraty")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Wyspy Zielonego Przylądka"), "holiday_country_zielony_przyladek")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Ziel. Przylądek"), "holiday_country_zielony_przyladek")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Zanzibar"), "holiday_country_tanzania")
        XCTAssertEqual(HolidayArtworkCatalog.countryAssetName(for: "Mauritius"), "holiday_country_mauritius")
        XCTAssertNil(HolidayArtworkCatalog.countryAssetName(for: "Czarnogóra"))
        XCTAssertNil(HolidayArtworkCatalog.countryAssetName(for: "Jordania"))
        XCTAssertNil(HolidayArtworkCatalog.countryAssetName(for: "Nieznany Kraj"))
        XCTAssertNil(HolidayArtworkCatalog.bundledImage(forAssetName: "nonexistent_holiday_asset"))

        let egyptBeach = makeOffer(
            id: "eg-beach",
            hotel: "Red Sea Resort",
            country: "Egipt",
            region: "Hurghada",
            departureDate: "2027-01-15",
            boardGroup: .allInclusive,
            price: 2200
        )
        let moroccoRoundTrip = makeOffer(
            id: "ma-rt",
            hotel: "Imperial Tour",
            country: "Maroko",
            region: "Wycieczka objazdowa",
            departureDate: "2027-01-15",
            boardGroup: .prog,
            price: 2900,
            tagFlags: [.roundTrip]
        )
        let egyptSummer = makeOffer(
            id: "eg-summer",
            hotel: "Summer Palace",
            country: "Egipt",
            region: "Marsa Alam",
            departureDate: "2027-07-10",
            boardGroup: .hb,
            price: 2600,
            tagFlags: [.firstMinute]
        )

        var scopedFilter = HolidayFilterState()
        scopedFilter.countries = ["Egipt"]
        scopedFilter.dateWindow = HolidayDateWindow(fromIso: "2027-01-01", toIso: "2027-02-01")
        let scoped = HolidayFilterSheet.topBarScopedOffers(
            from: [egyptBeach, moroccoRoundTrip, egyptSummer],
            filter: scopedFilter
        )
        XCTAssertEqual(scoped.map(\.id), ["eg-beach"])
        XCTAssertFalse(HolidayFilterSheet.collectAvailableTripTypes(from: scoped).contains(.roundTrip))
        XCTAssertFalse(HolidayFilterSheet.collectAvailableTripTypes(from: scoped).contains(.firstMinute))
        XCTAssertEqual(HolidayFilterSheet.collectAvailableBoards(from: scoped), [.allInclusive])
    }

    func testDateWindowChecksBothDepartureAndReturnDates() {
        let range = HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-14")
        XCTAssertTrue(range.matches(departureIso: "2027-06-01", nights: 13))
        XCTAssertFalse(range.matches(departureIso: "2027-06-01", nights: 14))
        XCTAssertTrue(range.matches(departureIso: "2027-06-02", nights: 12))
        XCTAssertFalse(range.matches(departureIso: "2027-06-02", nights: 13))
        XCTAssertTrue(range.matches(departureIso: "2027-06-03", nights: 11))
        XCTAssertFalse(range.matches(departureIso: "2027-06-03", nights: 12))
        XCTAssertFalse(range.matches(departureIso: "2027-06-14", nights: 1))
        XCTAssertFalse(range.matches(departureIso: "2027-05-31", nights: 7))

        let singleDay = HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-01")
        XCTAssertTrue(singleDay.matches(departureIso: "2027-06-01", nights: 7))
        XCTAssertTrue(singleDay.matches(departureIso: "2027-06-01", nights: 14))
        XCTAssertFalse(singleDay.matches(departureIso: "2027-06-02", nights: 7))
        XCTAssertFalse(singleDay.matches(departureIso: "2027-05-31", nights: 7))

        let openEnded = HolidayDateWindow(fromIso: "2027-06-01", toIso: nil)
        XCTAssertTrue(openEnded.matches(departureIso: "2027-06-01", nights: 14))
        XCTAssertTrue(openEnded.matches(departureIso: "2027-06-20", nights: 7))
        XCTAssertFalse(openEnded.matches(departureIso: "2027-05-31", nights: 7))

        let fitsRange = makeOffer(id: "fit", departureDate: "2027-06-02", nights: 12)
        let overflowsRange = makeOffer(id: "overflow", departureDate: "2027-06-02", nights: 13)
        let departsOnEndDay = makeOffer(id: "end-day", departureDate: "2027-06-14", nights: 1)
        var filter = HolidayFilterState()
        filter.dateWindow = range

        let filtered = HolidayFiltering.filterAndSort(
            [fitsRange, overflowsRange, departsOnEndDay],
            state: filter,
            todayIso: "2027-05-01"
        )
        XCTAssertEqual(filtered.map(\.id), ["fit"])

        let scoped = HolidayFilterSheet.topBarScopedOffers(
            from: [fitsRange, overflowsRange, departsOnEndDay],
            filter: filter
        )
        XCTAssertEqual(scoped.map(\.id), ["fit"])
    }

    func testHighestRatedBayesianScoringBenchmarksAndHotelGroupOrdering() {
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 5.0, reviewsCount: 1) ?? 0, 3.8235, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.9, reviewsCount: 5) ?? 0, 3.9000, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.6, reviewsCount: 500) ?? 0, 4.5273, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.65, reviewsCount: 420) ?? 0, 4.5596, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.70, reviewsCount: 600) ?? 0, 4.6308, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.85, reviewsCount: 800) ?? 0, 4.7882, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.8, reviewsCount: 0) ?? 0, 3.8000, accuracy: 0.001)
        XCTAssertEqual(HolidayScoring.bayesianRating(rating: 4.8, reviewsCount: nil) ?? 0, 3.8000, accuracy: 0.001)
        XCTAssertNil(HolidayScoring.bayesianRating(rating: nil, reviewsCount: 100))
        XCTAssertNil(HolidayScoring.bayesianRating(rating: 0, reviewsCount: 100))
        XCTAssertNil(HolidayScoring.bayesianRating(rating: .nan, reviewsCount: 100))

        let benchmarks = [
            makeOffer(id: "liberty", hotel: "Liberty Fabay", country: "Turcja", price: 7349, score: 11.9, rating: 5.0, reviewsCount: 1),
            makeOffer(id: "delphin-deluxe", hotel: "Delphin Deluxe", country: "Turcja", price: 3668, score: 49.9, rating: 4.6, reviewsCount: 500),
            makeOffer(id: "delphin-botanik", hotel: "Delphin Botanik", country: "Turcja", price: 3732, score: 51.4, rating: 4.65, reviewsCount: 420),
            makeOffer(id: "rixos", hotel: "Rixos Deal", country: "Turcja", price: 3400, score: 71.6, rating: 4.7, reviewsCount: 600),
            makeOffer(id: "maxx", hotel: "Maxx Royal", country: "Turcja", price: 12500, score: 36.8, rating: 4.85, reviewsCount: 800),
            makeOffer(id: "boutique", hotel: "Boutique New", country: "Turcja", price: 5500, score: 18.2, rating: 4.9, reviewsCount: 5),
            makeOffer(id: "no-count", hotel: "Rated No Count", country: "Turcja", price: 4000, score: 16.7, rating: 4.8, reviewsCount: 0),
            makeOffer(id: "bad-5star", hotel: "Cheap Bad 5", country: "Turcja", price: 2100, score: 24.7, rating: 3.3, reviewsCount: 180),
            makeOffer(id: "unrated", hotel: "Unrated LM", country: "Turcja", price: 1300, score: 31.9, rating: nil, reviewsCount: nil),
        ]

        let highestSorted = HolidayFiltering.sortOffers(benchmarks, by: .highestRated)
        XCTAssertEqual(
            highestSorted.map(\.id),
            ["maxx", "rixos", "delphin-botanik", "delphin-deluxe", "boutique", "liberty", "no-count", "bad-5star", "unrated"]
        )

        let recommendedSorted = HolidayFiltering.sortOffers(benchmarks, by: .recommended)
        XCTAssertEqual(recommendedSorted.first?.id, "rixos")
        XCTAssertEqual(recommendedSorted.last?.id, "liberty")

        let tiedScoreHighTrust = makeOffer(id: "a", score: 50.0, rating: 4.6, reviewsCount: 400)
        let tiedScoreLowTrust = makeOffer(id: "b", score: 50.0, rating: 5.0, reviewsCount: 1)
        XCTAssertTrue(HolidayScoring.compareRecommended(tiedScoreHighTrust, tiedScoreLowTrust))
        XCTAssertFalse(HolidayScoring.compareRecommended(tiedScoreLowTrust, tiedScoreHighTrust))

        let expensiveTerm = makeOffer(id: "delphin-exp", hotel: "Delphin Deluxe", country: "Turcja", region: "Alanya", departureDate: "2027-07-01", price: 4900, rating: 4.6, reviewsCount: 500)
        let cheapTerm = makeOffer(id: "delphin-cheap", hotel: "Delphin Deluxe", country: "Turcja", region: "Alanya", departureDate: "2027-06-10", price: 3668, rating: 4.6, reviewsCount: 500)
        let grouped = HolidayHotelGroup.group(HolidayFiltering.sortOffers([expensiveTerm, cheapTerm], by: .highestRated))
        XCTAssertEqual(grouped.count, 1)
        XCTAssertEqual(grouped.first?.primaryOffer.id, "delphin-cheap")

        for item in benchmarks {
            XCTAssertFalse(HolidayScoring.compareHighestRated(item, item))
            XCTAssertFalse(HolidayScoring.compareRecommended(item, item))
        }
    }

    func testOneReviewHotelRejectedByHighRatingTierBadgeAndQualityModules() {
        let oneReview = makeOffer(id: "lib", hotel: "Liberty Fabay", country: "Turcja", stars: 5, price: 2500, rating: 5.0, reviewsCount: 1)
        let provenGreat = makeOffer(id: "del", hotel: "Delphin Deluxe", country: "Turcja", stars: 5, price: 3668, rating: 4.6, reviewsCount: 500)
        let provenExceptional = makeOffer(id: "max", hotel: "Maxx Royal", country: "Turcja", stars: 5, price: 8500, rating: 4.85, reviewsCount: 800)

        XCTAssertFalse(HolidayRatingTier.exceptional.matches(oneReview))
        XCTAssertFalse(HolidayRatingTier.great.matches(oneReview))
        XCTAssertTrue(HolidayRatingTier.veryGood.matches(oneReview))
        XCTAssertTrue(HolidayRatingTier.great.matches(provenGreat))
        XCTAssertTrue(HolidayRatingTier.exceptional.matches(provenExceptional))

        let oneReviewPresentation = HolidayRowPresentation.make(
            for: oneReview,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(oneReviewPresentation.ratingText, "· Bardzo dobry")

        let provenPresentation = HolidayRowPresentation.make(
            for: provenExceptional,
            todayIso: "2026-12-09",
            referenceYear: 2026,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(provenPresentation.ratingText, "· Wyjątkowy")

        let valueSelection = HolidayDiscoveryPlanner.selectValueForMoney(
            from: [oneReview, provenGreat, provenExceptional],
            limit: 10,
            excluding: []
        )
        XCTAssertEqual(valueSelection.map(\.id), ["del", "max"])
    }

    func testEmptyStateFilterResetAndSheetClearCTAAndGroupedSearchCounts() async {
        let store = makeStore()
        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        let offers = [
            makeOffer(id: "t1", hotel: "Delphin Deluxe", country: "Turcja", region: "Alanya", departureDate: "2026-12-15", price: 3600, score: 80),
            makeOffer(id: "t2", hotel: "Delphin Deluxe", country: "Turcja", region: "Alanya", departureDate: "2026-12-22", price: 3800, score: 78),
            makeOffer(id: "e1", hotel: "Delphin Egypt", country: "Egipt", region: "Hurghada", departureDate: "2026-12-18", price: 2400, score: 75),
            makeOffer(id: "e2", hotel: "Delphin Egypt", country: "Egipt", region: "Hurghada", departureDate: "2026-12-25", price: 2600, score: 74),
        ]
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        vm.updateSort(.highestRated)
        vm.updateCountries(["Turcja"])
        vm.updateDateRange(DayRange(startOffset: 2, endOffset: 10))
        var filterWithBoard = vm.filter
        filterWithBoard.boards = [.allInclusive]
        vm.applyFilterSheet(filterWithBoard)
        vm.clearAllFilters()
        vm.rebuildPlanSynchronously()

        XCTAssertEqual(vm.filter.sort, .highestRated)
        XCTAssertFalse(vm.filter.isNarrowedBeyondTopBars)
        XCTAssertNil(store.loadDateWindow(todayIso: vm.todayIso))

        var initialSheet = HolidayFilterState()
        initialSheet.countries = ["Japonia"]
        initialSheet.minStars = .fiveOnly
        initialSheet.boards = [.allInclusive]
        var clearedSheet = initialSheet
        clearedSheet.minStars = nil
        clearedSheet.boards = []
        let clearCTA = HolidayFilterSheet.footerCTA(matchingCount: 0, initial: initialSheet, draft: clearedSheet)
        XCTAssertTrue(clearCTA.isEnabled)
        XCTAssertEqual(clearCTA.title, "Wyczyść filtry")
        let unchangedCTA = HolidayFilterSheet.footerCTA(matchingCount: 0, initial: initialSheet, draft: initialSheet)
        XCTAssertFalse(unchangedCTA.isEnabled)

        let clearDestinationsCTA = HolidayDestinationPickerSheet.footerCTA(
            matchingCount: 0,
            initial: ["Turcja"],
            draft: []
        )
        XCTAssertTrue(clearDestinationsCTA.isEnabled)
        XCTAssertEqual(clearDestinationsCTA.title, "Wyczyść kierunki")

        let available: Set<String> = ["Egipt", "Grecja"]
        XCTAssertEqual(
            HolidayDestinationPickerSheet.toggleSelection("Egipt", in: ["Turcja"], available: available),
            ["Egipt"]
        )
        XCTAssertEqual(
            HolidayDestinationPickerSheet.toggleSelection("Egipt", in: ["Turcja", "Egipt"], available: available),
            []
        )

        let filteredEmptyCopy = HolidayEmptyStateView.copy(canClearFilters: true, hasFallbackShelves: true)
        XCTAssertEqual(filteredEmptyCopy.title, "Brak ofert dla wybranych filtrów")
        let originEmptyCopy = HolidayEmptyStateView.copy(canClearFilters: false, hasFallbackShelves: true)
        XCTAssertEqual(originEmptyCopy.title, "Brak ofert z tego lotniska")
        XCTAssertFalse(originEmptyCopy.message.contains("filtr"))
        let originNoShelfCopy = HolidayEmptyStateView.copy(canClearFilters: false, hasFallbackShelves: false)
        XCTAssertFalse(originNoShelfCopy.message.contains("polecane"))

        vm.updateCountries(["Turcja"])
        vm.rebuildPlanSynchronously()
        vm.openSearch()
        vm.selectHubQuery("Delphin")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.searchResultRows.count, 1)
        XCTAssertEqual(vm.inFilterSearchCount, 1)
        XCTAssertEqual(vm.outsideFilterSearchCount, 1)

        vm.setIgnoreFiltersInSearch(true)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.searchResultRows.count, 2)
        XCTAssertEqual(vm.inFilterSearchCount + vm.outsideFilterSearchCount, 2)
    }

    func testDiscoveryPlannerOmitsRedundantShelvesAndArtificialSeasons() {
        let countries = ["Egipt", "Grecja", "Hiszpania", "Turcja", "Portugalia", "Cypr"]
        let offers: [HolidayOffer] = (0..<36).map { index in
            makeOffer(
                id: "wk:\(index)",
                hotel: "Resort \(index)",
                country: countries[index % countries.count],
                departureDate: index % 2 == 0 ? "2026-12-12" : "2027-07-15",
                price: 1500 + index * 90,
                score: 90 - Double(index),
                rating: 4.7,
                reviewsCount: 250,
                tagFlags: index % 2 == 0 ? [.lastMinute, .top10] : [.firstMinute, .exotic],
                discountPercent: index % 3 == 0 ? 20 : nil,
                referencePricePLN: index % 3 == 0 ? 3000 + index * 90 : nil,
                discountSource: index % 3 == 0 ? "hist" : nil
            )
        }

        var recommendedFilter = HolidayFilterState()
        recommendedFilter.sort = .recommended
        let recommendedPlan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: offers,
            allCountryFallbackOffers: offers,
            showsOriginTag: false,
            originCityLabel: "Poznań",
            filter: recommendedFilter,
            todayIso: "2026-12-09"
        )
        let moduleIDs = recommendedPlan.verticalEntries.compactMap { entry -> String? in
            guard case .module(let module) = entry else { return nil }
            return module.id
        }
        XCTAssertFalse(moduleIDs.contains("shelf:recommended"))
        XCTAssertFalse(moduleIDs.contains("shelf:summer-2027"))

        var lastMinuteFilter = HolidayFilterState()
        lastMinuteFilter.tripTypes = [.lastMinute]
        let lmPlan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: offers,
            allCountryFallbackOffers: offers,
            showsOriginTag: false,
            originCityLabel: "Poznań",
            filter: lastMinuteFilter,
            todayIso: "2026-12-09"
        )
        let lmModuleIDs = lmPlan.verticalEntries.compactMap { entry -> String? in
            guard case .module(let module) = entry else { return nil }
            return module.id
        }
        XCTAssertFalse(lmModuleIDs.contains("shelf:departing-soon"))
    }

    func testAnalyticsFormatterValues() {
        let options = [HolidayCatalog.allAirportsOption] + HolidayCatalog.defaultAirports
        XCTAssertEqual(HolidayAnalyticsFormatter.originValue(for: [], in: options), "all")
        XCTAssertEqual(HolidayAnalyticsFormatter.originValue(for: ["waw"], in: options), "WAW")
        XCTAssertEqual(HolidayAnalyticsFormatter.originValue(for: ["POZ", "WAW"], in: options), "WAW,POZ")

        XCTAssertEqual(HolidayAnalyticsFormatter.dateWindowValue(nil), "clear")
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: nil)),
            "from_only"
        )
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: "2026-12-15")),
            "1d"
        )
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: "2026-12-20")),
            "2-7d"
        )
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: "2026-12-25")),
            "8-14d"
        )
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: "2027-01-05")),
            "15-30d"
        )
        XCTAssertEqual(
            HolidayAnalyticsFormatter.dateWindowValue(HolidayDateWindow(fromIso: "2026-12-15", toIso: "2027-02-01")),
            "31+d"
        )

        XCTAssertEqual(HolidayAnalyticsFormatter.countriesValue(for: []), "clear")
        XCTAssertEqual(HolidayAnalyticsFormatter.countriesValue(for: ["Grecja"]), "Grecja")
        XCTAssertEqual(HolidayAnalyticsFormatter.countriesValue(for: ["Turcja", "Egipt"]), "Egipt,Turcja")
        XCTAssertEqual(
            HolidayAnalyticsFormatter.countriesValue(for: ["Egipt", "Grecja", "Turcja", "Cypr"]),
            "multi_4"
        )

        var sheetFilter = HolidayFilterState()
        XCTAssertEqual(HolidayAnalyticsFormatter.filterSheetValue(for: sheetFilter), "clear")
        sheetFilter.tripTypes = [.lastMinute, .deals]
        sheetFilter.boards = [.allInclusive]
        sheetFilter.minStars = .fourPlus
        sheetFilter.minRating = .great
        sheetFilter.nightsBuckets = [.week]
        sheetFilter.maxPricePLN = 3000
        XCTAssertEqual(
            HolidayAnalyticsFormatter.filterSheetValue(for: sheetFilter),
            "trip:deals,last_minute|board:all_inclusive|stars:4+|rating:great|nights:6-8|max:3000"
        )

        XCTAssertEqual(HolidayAnalyticsFormatter.paginationValue(visibleCount: 50, pageSize: 25), "page_2")
        XCTAssertEqual(HolidayAnalyticsFormatter.toggleValue(name: "deals", isNowActive: true), "deals_on")
        XCTAssertEqual(HolidayAnalyticsFormatter.toggleValue(name: "deals", isNowActive: false), "deals_off")

        let offer = makeOffer(country: "Grecja", origin: "WAW")
        XCTAssertEqual(
            HolidayAnalyticsFormatter.outboundExtra(for: offer),
            ["country": "Grecja", "origin": "WAW"]
        )
    }

    func testAnalyticsFiltersAndPaginationAvoidNoOpDuplicates() {
        let spy = AnalyticsSpy()
        let vm = makeViewModel(defaultCityId: "poznan", analytics: spy.sink)
        let offers = (0..<30).map { index in
            makeOffer(id: "wk:\(index)", hotel: "Hotel \(index)", country: "Egipt", origin: "POZ", price: 2000 + index)
        }
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        spy.filters.removeAll()

        vm.selectOrigins(["POZ"])
        XCTAssertTrue(spy.filters.isEmpty)

        vm.selectOrigins(["WAW", "KTW"])
        XCTAssertEqual(spy.filters.last?.1, "origin")
        XCTAssertEqual(spy.filters.last?.2, "WAW,KTW")

        let countBeforeSync = spy.filters.count
        vm.syncCity(CatalogueStore.shared.defaultCity)
        XCTAssertEqual(spy.filters.count, countBeforeSync)

        vm.updateDateRange(DayRange(startOffset: 2, endOffset: 8))
        XCTAssertEqual(spy.filters.last?.1, "date_range")
        XCTAssertEqual(spy.filters.last?.2, "2-7d")

        let countBeforeSameDate = spy.filters.count
        vm.updateDateRange(DayRange(startOffset: 2, endOffset: 8))
        XCTAssertEqual(spy.filters.count, countBeforeSameDate)

        vm.updateDateRange(.defaultOpen)
        XCTAssertEqual(spy.filters.last?.1, "date_range")
        XCTAssertEqual(spy.filters.last?.2, "clear")

        let countBeforeSameClear = spy.filters.count
        vm.updateDateRange(.defaultOpen)
        XCTAssertEqual(spy.filters.count, countBeforeSameClear)

        vm.updateCountries(["Grecja"])
        XCTAssertEqual(spy.filters.last?.1, "destination")
        XCTAssertEqual(spy.filters.last?.2, "Grecja")

        vm.selectSingleCountry("Turcja")
        XCTAssertEqual(spy.filters.last?.1, "country_tile")
        XCTAssertEqual(spy.filters.last?.2, "Turcja")

        vm.updateCountries([])
        XCTAssertEqual(spy.filters.last?.1, "destination")
        XCTAssertEqual(spy.filters.last?.2, "clear")

        vm.updateSort(.highestRated)
        XCTAssertEqual(spy.filters.last?.1, "sort")
        XCTAssertEqual(spy.filters.last?.2, "highestRated")

        let countBeforeSameSort = spy.filters.count
        vm.updateSort(.highestRated)
        XCTAssertEqual(spy.filters.count, countBeforeSameSort)

        var sheetState = vm.filter
        sheetState.minStars = .fiveOnly
        sheetState.minRating = .great
        sheetState.nightsBuckets = [.week]
        sheetState.maxPricePLN = 4000
        vm.applyFilterSheet(sheetState)
        XCTAssertEqual(spy.filters.last?.1, "filter_sheet")
        XCTAssertEqual(spy.filters.last?.2, "stars:5+|rating:great|nights:6-8|max:4000")

        let countBeforeSameSheet = spy.filters.count
        vm.applyFilterSheet(sheetState)
        XCTAssertEqual(spy.filters.count, countBeforeSameSheet)

        var lastMinuteSheet = vm.filter
        lastMinuteSheet.tripTypes = [.lastMinute]
        lastMinuteSheet.boards = [.allInclusive]
        lastMinuteSheet.minStars = nil
        lastMinuteSheet.minRating = nil
        lastMinuteSheet.nightsBuckets = []
        lastMinuteSheet.maxPricePLN = nil
        vm.applyFilterSheet(lastMinuteSheet)
        XCTAssertEqual(spy.filters.last?.1, "filter_sheet")
        XCTAssertEqual(spy.filters.last?.2, "trip:last_minute|board:all_inclusive")

        vm.clearAllFilters()
        XCTAssertEqual(spy.filters.last?.1, "clear_all")
        XCTAssertEqual(spy.filters.last?.2, "all")

        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        let countBeforePage = spy.filters.count
        vm.loadNextPage()
        XCTAssertEqual(spy.filters.count, countBeforePage + 1)
        XCTAssertEqual(spy.filters.last?.1, "pagination")
        XCTAssertEqual(spy.filters.last?.2, "page_2")

        vm.loadNextPage()
        XCTAssertEqual(spy.filters.count, countBeforePage + 1)
    }

    func testAnalyticsSearchAndOfferTrackingWithoutKeystrokeSpam() async {
        let spy = AnalyticsSpy()
        let vm = makeViewModel(defaultCityId: "poznan", analytics: spy.sink)
        let turkey = makeOffer(id: "wakacje.pl:10", hotel: "Delphin Deluxe", country: "Turcja", origin: "POZ")
        let egypt = makeOffer(id: "wakacje.pl:20", hotel: "Sunrise Resort", country: "Egipt", origin: "POZ")
        vm.setLoadedOffersForTesting([turkey, egypt], originCode: "POZ")

        vm.openSearch()
        vm.openSearch()
        XCTAssertEqual(spy.filters.filter { $0.1 == "search_mode" && $0.2 == "open" }.count, 1)

        vm.updateSearchQuery("De")
        vm.updateSearchQuery("Del")
        vm.updateSearchQuery("Delphin")
        await vm.waitForSearchForTesting()
        XCTAssertTrue(spy.searches.isEmpty)

        vm.submitSearch()
        XCTAssertEqual(spy.searches.count, 1)
        XCTAssertEqual(spy.searches.first?.0, "holidays")
        XCTAssertEqual(spy.searches.first?.1, 7)
        XCTAssertEqual(spy.searches.first?.2, 1)

        let launchURL = HolidayURLValidator.launchURL(for: turkey)
        vm.recordOfferOpened(turkey, launchURL: launchURL)
        XCTAssertEqual(spy.searches.count, 1)
        XCTAssertEqual(spy.openedOffers.count, 1)
        XCTAssertEqual(spy.openedOffers.first?.0, "wakacje.pl:10")
        XCTAssertEqual(spy.openedOffers.first?.1, "Delphin Deluxe")
        XCTAssertEqual(spy.openedOffers.first?.2, "Turcja")
        XCTAssertEqual(spy.openedOffers.first?.3, "POZ")
        XCTAssertEqual(spy.openedOffers.first?.4, "wakacje.pl")
        XCTAssertEqual(spy.outbounds.count, 1)
        XCTAssertEqual(spy.outbounds.first?.0, launchURL)
        XCTAssertEqual(spy.outbounds.first?.1, "Delphin Deluxe")
        XCTAssertEqual(spy.outbounds.first?.2, "wakacje.pl:10")
        XCTAssertEqual(spy.outbounds.first?.3, .holiday)
        XCTAssertEqual(spy.outbounds.first?.4, ["country": "Turcja", "origin": "POZ"])

        vm.recordOfferShared(turkey, surface: "holidays_search")
        XCTAssertEqual(spy.shares.count, 1)
        XCTAssertEqual(spy.shares.first?.0, .holiday)
        XCTAssertEqual(spy.shares.first?.1, "wakacje.pl:10")
        XCTAssertEqual(spy.shares.first?.2, "Delphin Deluxe")
        XCTAssertEqual(spy.shares.first?.3, "holidays_search")

        vm.selectHubQuery("Egipt")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(spy.filters.last?.0, "holidays_search")
        XCTAssertEqual(spy.filters.last?.1, "hub_country")
        XCTAssertEqual(spy.filters.last?.2, "Egipt")
        XCTAssertEqual(spy.searches.count, 2)
        XCTAssertEqual(spy.searches.last?.1, 5)
        XCTAssertEqual(spy.searches.last?.2, 1)

        vm.setIgnoreFiltersInSearch(true)
        XCTAssertEqual(spy.filters.last?.1, "search_scope")
        XCTAssertEqual(spy.filters.last?.2, "all")

        vm.updateSearchQuery("Sunrise")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(spy.searches.count, 2)

        vm.dismissSearch()
        XCTAssertEqual(spy.searches.count, 3)
        XCTAssertEqual(spy.searches.last?.1, 7)
        XCTAssertEqual(spy.searches.last?.2, 1)
        XCTAssertEqual(spy.filters.last?.1, "search_mode")
        XCTAssertEqual(spy.filters.last?.2, "close")
    }

    func testSearchDiscoveryHubQuickPresetsFilterZeroMatchesAndHonorDealsThreshold() {
        XCTAssertTrue(HolidaySearchDiscoveryHubData.empty.quickPresets.isEmpty)

        let aiCapability = HolidayBrowseCapabilities(
            termCount: 2,
            boardMask: 1 << 0,
            flagsMask: 0,
            nightsMask: 0,
            hasLastMinute30d: false
        )
        let baseOffers = [
            makeOffer(
                id: "o1",
                hotel: "Alpha Beach",
                country: "Grecja",
                stars: 5,
                departureDate: "2027-07-10",
                boardGroup: .bb,
                boardDescription: "Bed & Breakfast",
                price: 2800,
                discountPercent: 18,
                referencePricePLN: 3400,
                discountSource: "hist",
                browseCapabilities: aiCapability
            ),
            makeOffer(
                id: "o2",
                hotel: "Beta Palms",
                country: "Zanzibar",
                stars: 4,
                departureDate: "2026-12-20",
                boardGroup: .hb,
                boardDescription: "Half Board",
                price: 4900,
                discountPercent: 15,
                referencePricePLN: 5800,
                discountSource: "op"
            ),
            makeOffer(
                id: "o3",
                hotel: "Gamma Bay",
                country: "Turcja",
                stars: 4,
                departureDate: "2027-06-15",
                boardGroup: .hb,
                boardDescription: "Half Board",
                price: 2100
            ),
        ]

        let partialHub = HolidayDiscoveryHubBuilder.build(
            offers: baseOffers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertEqual(
            partialHub.quickPresets.map(\.id),
            ["all_inclusive", "last_minute", "exotic", "five_stars"]
        )

        let extraOffers = baseOffers + [
            makeOffer(
                id: "o4",
                hotel: "City Loft",
                country: "Włochy",
                stars: 4,
                departureDate: "2027-05-10",
                boardGroup: .bb,
                boardDescription: "Bed & Breakfast",
                price: 1500,
                tagFlags: [.cityBreak],
                discountPercent: 20,
                referencePricePLN: 1900,
                discountSource: "hist"
            ),
        ]
        let fullHub = HolidayDiscoveryHubBuilder.build(
            offers: extraOffers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertEqual(
            fullHub.quickPresets.map(\.id),
            ["all_inclusive", "last_minute", "deals", "exotic", "city_break", "five_stars"]
        )

        let plainOffers = [
            makeOffer(
                id: "p1",
                hotel: "Plain Hotel",
                country: "Grecja",
                stars: 4,
                departureDate: "2027-07-10",
                boardGroup: .bb,
                boardDescription: "Bed & Breakfast",
                price: 2000
            ),
        ]
        let emptyPresetsHub = HolidayDiscoveryHubBuilder.build(
            offers: plainOffers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: "2026-12-09"
        )
        XCTAssertTrue(emptyPresetsHub.quickPresets.isEmpty)
    }

    func testHolidayFuzzyMatcherIndexesBrowseCapabilitiesAllInclusive() {
        let aiCap = HolidayBrowseCapabilities(
            termCount: 2,
            boardMask: 1 << 0,
            flagsMask: 0,
            nightsMask: 0,
            hasLastMinute30d: false
        )
        let uaiCap = HolidayBrowseCapabilities(
            termCount: 2,
            boardMask: 1 << 5,
            flagsMask: 0,
            nightsMask: 0,
            hasLastMinute30d: false
        )
        let bbOnlyCap = HolidayBrowseCapabilities(
            termCount: 1,
            boardMask: 1 << 2,
            flagsMask: 0,
            nightsMask: 0,
            hasLastMinute30d: false
        )

        let offers = [
            makeOffer(
                id: "ai-alt",
                hotel: "Blue Cove",
                boardGroup: .bb,
                boardDescription: "Bed & Breakfast",
                browseCapabilities: aiCap
            ),
            makeOffer(
                id: "uai-alt",
                hotel: "Royal Lagoon",
                boardGroup: .hb,
                boardDescription: "Half Board",
                browseCapabilities: uaiCap
            ),
            makeOffer(
                id: "bb-only",
                hotel: "Simple Stay",
                boardGroup: .bb,
                boardDescription: "Bed & Breakfast",
                browseCapabilities: bbOnlyCap
            ),
        ]

        let docs = HolidayFuzzyMatcher.prepareDocuments(from: offers, todayIso: "2026-12-09")
        let aiIDs = Set(HolidayFuzzyMatcher.search(query: "All Inclusive", in: docs).map(\.offer.id))
        XCTAssertEqual(aiIDs, ["ai-alt", "uai-alt"])

        let uaiIDs = Set(HolidayFuzzyMatcher.search(query: "All Inclusive 24h", in: docs).map(\.offer.id))
        XCTAssertEqual(uaiIDs, ["uai-alt"])

        let bbIDs = Set(HolidayFuzzyMatcher.search(query: "Śniadania", in: docs).map(\.offer.id))
        XCTAssertEqual(bbIDs, ["ai-alt", "bb-only"])
    }

    func testHolidayCoverRankerSharedURLTopKMatchesFullSortOracle() {
        let sharedURLOffers = [
            makeCoverOffer(id: "a", hotel: "H1", url: "https://i.wakacje.pl/no-index/hotel/u1.jpg", price: 5000),
            makeCoverOffer(id: "b", hotel: "H2", url: "https://i.wakacje.pl/no-index/hotel/u2.jpg", price: 4000),
            makeCoverOffer(id: "c", hotel: "H3", url: "https://i.wakacje.pl/no-index/hotel/u3.jpg", price: 3000),
            makeCoverOffer(id: "d", hotel: "H4", url: "https://i.wakacje.pl/no-index/hotel/u4.jpg", price: 2000),
            makeCoverOffer(id: "e", hotel: "H5", url: "https://i.wakacje.pl/no-index/hotel/u5.jpg", price: 1000),
            makeCoverOffer(id: "f", hotel: "H6", url: "https://i.wakacje.pl/no-index/hotel/u6.jpg", price: 500),
            makeCoverOffer(id: "g", hotel: "H1", url: "https://i.wakacje.pl/no-index/hotel/u2.jpg", price: 6000),
        ]
        let ranked = HolidayCoverRanker.rankCoverCandidates(from: sharedURLOffers, limit: 5)
        let expected = fullSortCoverOracle(from: sharedURLOffers, limit: 5)
        XCTAssertEqual(ranked.count, 5)
        XCTAssertEqual(ranked, expected)
        XCTAssertEqual(
            ranked.map(\.lastPathComponent),
            ["u2.jpg", "u3.jpg", "u4.jpg", "u5.jpg", "u6.jpg"]
        )

        let recoveryOffers = [
            makeCoverOffer(id: "a", hotel: "H1", url: "https://i.wakacje.pl/no-index/hotel/u1.jpg", price: 5000),
            makeCoverOffer(id: "b1", hotel: "H2", url: "https://i.wakacje.pl/no-index/hotel/u2.jpg", price: 4000),
            makeCoverOffer(id: "b2", hotel: "H2", url: "https://i.wakacje.pl/no-index/hotel/u7.jpg", price: 3500),
            makeCoverOffer(id: "c", hotel: "H3", url: "https://i.wakacje.pl/no-index/hotel/u3.jpg", price: 3000),
            makeCoverOffer(id: "d", hotel: "H4", url: "https://i.wakacje.pl/no-index/hotel/u4.jpg", price: 2000),
            makeCoverOffer(id: "e", hotel: "H5", url: "https://i.wakacje.pl/no-index/hotel/u5.jpg", price: 1000),
            makeCoverOffer(id: "g", hotel: "H1", url: "https://i.wakacje.pl/no-index/hotel/u2.jpg", price: 6000),
        ]
        let recovered = HolidayCoverRanker.rankCoverCandidates(from: recoveryOffers, limit: 5)
        XCTAssertEqual(recovered, fullSortCoverOracle(from: recoveryOffers, limit: 5))
        XCTAssertEqual(
            recovered.map(\.lastPathComponent),
            ["u2.jpg", "u7.jpg", "u3.jpg", "u4.jpg", "u5.jpg"]
        )

        var seed: UInt64 = 0x5EED_CAFE_1234_5678
        for trial in 0..<40 {
            let synthetic = makeSyntheticSharedURLBatch(trial: trial, seed: &seed)
            let actual = HolidayCoverRanker.rankCoverCandidates(from: synthetic, limit: 5)
            let oracle = fullSortCoverOracle(from: synthetic, limit: 5)
            XCTAssertEqual(actual, oracle, "Mismatch in synthetic shared-URL trial \(trial)")
        }
    }

    private func makeCoverOffer(
        id: String,
        hotel: String,
        url: String,
        price: Int,
        stars: Int = 5,
        rating: Double? = 4.6,
        reviewsCount: Int? = 120
    ) -> HolidayOffer {
        makeOffer(
            id: id,
            hotel: hotel,
            country: "Grecja",
            stars: stars,
            price: price,
            imageURL: url,
            rating: rating,
            reviewsCount: reviewsCount,
            catalogHotelId: hotel
        )
    }

    private func makeSyntheticSharedURLBatch(trial: Int, seed: inout UInt64) -> [HolidayOffer] {
        let count = 8 + Int(nextRand(&seed) % 14)
        let hotelPool = 3 + Int(nextRand(&seed) % 6)
        let urlPool = 3 + Int(nextRand(&seed) % 6)
        var offers: [HolidayOffer] = []
        offers.reserveCapacity(count)
        for idx in 0..<count {
            let hotelIdx = Int(nextRand(&seed) % UInt64(hotelPool))
            let urlIdx = Int(nextRand(&seed) % UInt64(urlPool))
            let stars = 3 + Int(nextRand(&seed) % 3)
            let price = 1000 + Int(nextRand(&seed) % 50) * 100
            let host = (nextRand(&seed) & 1) == 0 ? "i.wakacje.pl" : "cdn-1.fly.pl"
            let pathTag = (nextRand(&seed) % 5) == 0 ? "room-\(urlIdx)" : "exterior-\(urlIdx)"
            offers.append(
                makeCoverOffer(
                    id: "t\(trial)-o\(idx)",
                    hotel: "H\(hotelIdx)",
                    url: "https://\(host)/no-index/hotel/\(pathTag).jpg",
                    price: price,
                    stars: stars,
                    rating: 3.8 + Double(nextRand(&seed) % 12) * 0.1,
                    reviewsCount: 5 + Int(nextRand(&seed) % 50)
                )
            )
        }
        return offers
    }

    private func nextRand(_ state: inout UInt64) -> UInt64 {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return state >> 16
    }

    private func fullSortCoverOracle(from offers: [HolidayOffer], limit: Int) -> [URL] {
        let maxStars = offers.map(\.stars).max() ?? 0
        let sorted = offers.sorted { lhs, rhs in
            compareCoverOracle(lhs, rhs, maxStars: maxStars)
        }
        var urls: [URL] = []
        var seenURLs: Set<String> = []
        var seenHotels: Set<String> = []
        collectOraclePass(
            from: sorted,
            requireUniqueHotel: true,
            limit: limit,
            seenURLs: &seenURLs,
            seenHotels: &seenHotels,
            into: &urls
        )
        collectOraclePass(
            from: sorted,
            requireUniqueHotel: false,
            limit: limit,
            seenURLs: &seenURLs,
            seenHotels: &seenHotels,
            into: &urls
        )
        return urls
    }

    private func collectOraclePass(
        from sorted: [HolidayOffer],
        requireUniqueHotel: Bool,
        limit: Int,
        seenURLs: inout Set<String>,
        seenHotels: inout Set<String>,
        into urls: inout [URL]
    ) {
        var index = 0
        while index < sorted.count && urls.count < limit {
            appendOracleOffer(
                sorted[index],
                requireUniqueHotel: requireUniqueHotel,
                seenURLs: &seenURLs,
                seenHotels: &seenHotels,
                into: &urls
            )
            index += 1
        }
    }

    private func appendOracleOffer(
        _ offer: HolidayOffer,
        requireUniqueHotel: Bool,
        seenURLs: inout Set<String>,
        seenHotels: inout Set<String>,
        into urls: inout [URL]
    ) {
        let urlKey = offer.imageURL.absoluteString
        let hotelKey = offer.catalogHotelId ?? HolidayHotelGroup.groupKey(for: offer)
        guard !seenURLs.contains(urlKey) else { return }
        guard !requireUniqueHotel || !seenHotels.contains(hotelKey) else { return }
        seenURLs.insert(urlKey)
        seenHotels.insert(hotelKey)
        urls.append(offer.imageURL)
    }

    private func compareCoverOracle(_ lhs: HolidayOffer, _ rhs: HolidayOffer, maxStars: Int) -> Bool {
        let lhsStar = (maxStars >= 5 ? lhs.stars == 5 : lhs.stars == maxStars) ? 1 : 0
        let rhsStar = (maxStars >= 5 ? rhs.stars == 5 : rhs.stars == maxStars) ? 1 : 0
        if lhsStar != rhsStar { return lhsStar > rhsStar }
        let lhsRating = oracleRatingTier(lhs)
        let rhsRating = oracleRatingTier(rhs)
        if lhsRating != rhsRating { return lhsRating > rhsRating }
        let lhsImage = oracleImageTier(lhs.imageURL)
        let rhsImage = oracleImageTier(rhs.imageURL)
        if lhsImage != rhsImage { return lhsImage > rhsImage }
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson > rhs.pricePerPerson }
        let lhsBayes = HolidayScoring.bayesianRating(for: lhs) ?? -1
        let rhsBayes = HolidayScoring.bayesianRating(for: rhs) ?? -1
        if lhsBayes != rhsBayes { return lhsBayes > rhsBayes }
        return lhs.id < rhs.id
    }

    private func oracleRatingTier(_ offer: HolidayOffer) -> Int {
        let rating = offer.rating ?? 0
        let reviews = offer.reviewsCount ?? 0
        if rating >= 4.3 && reviews >= 20 { return 3 }
        if rating >= 4.3 { return 2 }
        if rating >= 4.0 { return 1 }
        return 0
    }

    private func oracleImageTier(_ url: URL) -> Int {
        if HolidayCoverRanker.isInteriorImageURL(url) { return 0 }
        return url.host?.lowercased() == "i.wakacje.pl" ? 2 : 1
    }

    func testSearchIsSearchingLifecycleLastMinuteWindowIndexReuseAndPagination() async {
        let vm = makeViewModel(defaultCityId: "poznan")
        var offers: [HolidayOffer] = (0..<65).map { index in
            makeOffer(
                id: "lm:\(index)",
                hotel: "Resort Horizon \(index)",
                country: "Turcja",
                origin: "POZ",
                departureDate: "2026-12-29",
                price: 2200 + index * 10,
                signalFlags: [],
                tagFlags: []
            )
        }
        offers.append(
            makeOffer(
                id: "future:1",
                hotel: "Summer Bay",
                country: "Grecja",
                origin: "POZ",
                departureDate: "2027-07-20",
                price: 3100,
                signalFlags: [],
                tagFlags: []
            )
        )
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")

        XCTAssertFalse(vm.isSearching)
        vm.openSearch()
        vm.selectHubQuery("Last Minute")
        XCTAssertTrue(vm.isSearching)

        await vm.waitForSearchForTesting()
        XCTAssertFalse(vm.isSearching)
        XCTAssertEqual(vm.totalSearchResultCount, 65)
        XCTAssertEqual(vm.searchResultRows.count, HolidaysViewModel.searchPageSize)
        XCTAssertTrue(vm.hasMoreSearchResults)

        vm.loadMoreSearchResults()
        XCTAssertEqual(vm.searchResultRows.count, HolidaysViewModel.searchPageSize * 2)
        XCTAssertTrue(vm.hasMoreSearchResults)

        vm.loadMoreSearchResults()
        XCTAssertEqual(vm.searchResultRows.count, 65)
        XCTAssertFalse(vm.hasMoreSearchResults)

        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 66)
        vm.dismissSearch()
        XCTAssertFalse(vm.isSearching)
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 66)

        vm.openSearch()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 66)

        vm.updateSearchQuery("Grecja")
        XCTAssertTrue(vm.isSearching)
        vm.updateSearchQuery("G")
        XCTAssertFalse(vm.isSearching)

        vm.setLoadedOffersForTesting([offers[0]], originCode: "WAW")
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 0)
    }

    func testFeedScrollResetTokenAndInjectedImagePrefetcher() async {
        var prefetchedBatches: [([URL], Int)] = []
        let vm = makeViewModel(
            defaultCityId: "poznan",
            imagePrefetcher: { urls, maxPixelSize in
                prefetchedBatches.append((urls, maxPixelSize))
            }
        )
        let offers = (0..<40).map { index in
            makeOffer(
                id: "scroll:\(index)",
                hotel: "Hotel Scroll \(index)",
                country: index.isMultiple(of: 2) ? "Egipt" : "Grecja",
                origin: "POZ",
                departureDate: "2026-12-15",
                price: 2000 + index * 25,
                imageURL: "https://i.wakacje.pl/no-index/hotel/scroll-\(index)-570-428.jpg"
            )
        }
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        XCTAssertEqual(vm.feedScrollResetToken, 0)

        vm.updateSort(.highestRated)
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 1)
        XCTAssertFalse(prefetchedBatches.isEmpty)
        XCTAssertEqual(prefetchedBatches.last?.1, HolidaysViewModel.thumbnailPrefetchPixelSize)

        vm.updateSort(.highestRated)
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 1)

        vm.updateCountries(["Grecja"])
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 2)

        vm.updateDateRange(DayRange(startOffset: 2, endOffset: 15))
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 3)

        var sheetFilter = vm.filter
        sheetFilter.minStars = .fiveOnly
        vm.applyFilterSheet(sheetFilter)
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 4)

        vm.clearAllFilters()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 5)

        let countBeforePage = prefetchedBatches.count
        vm.loadNextPage()
        await vm.waitForLoadMoreForTesting()
        XCTAssertEqual(vm.feedScrollResetToken, 5)
        XCTAssertGreaterThan(prefetchedBatches.count, countBeforePage)
    }

    func testTravelersPersistenceAndMidnightRolloverAndFilteredCalendarMetrics() async {
        let store = makeStore()
        var now = Date(timeIntervalSince1970: 1_796_800_000)
        let vm = makeViewModel(store: store, nowProvider: { now }, defaultCityId: "poznan")

        let family = HolidayTravelers(adults: 3, children: 2)
        vm.updateTravelers(family)
        XCTAssertEqual(store.loadTravelers(), family)

        let reloadedVM = makeViewModel(store: store, nowProvider: { now }, defaultCityId: "poznan")
        XCTAssertEqual(reloadedVM.filter.travelers, family)

        let offers = [
            makeOffer(id: "today", hotel: "Today Hotel", country: "Egipt", departureDate: "2026-12-09", boardGroup: .allInclusive, price: 2100),
            makeOffer(id: "future-ai", hotel: "Future Egypt", country: "Egipt", departureDate: "2026-12-15", boardGroup: .allInclusive, price: 2400),
            makeOffer(id: "future-bb", hotel: "Future Greece", country: "Grecja", departureDate: "2026-12-18", boardGroup: .bb, boardDescription: "Śniadania", price: 1900),
        ]
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        XCTAssertEqual(vm.calendarDayCounts?["2026-12-15"], 1)
        XCTAssertEqual(vm.calendarDayCounts?["2026-12-18"], 1)

        vm.updateCountries(["Grecja"])
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts?["2026-12-15"])
        XCTAssertEqual(vm.calendarDayCounts?["2026-12-18"], 1)
        XCTAssertEqual(vm.calendarDayMinPrices?["2026-12-18"], 1900)

        vm.updateCountries([])
        var aiFilter = vm.filter
        aiFilter.boards = [.allInclusive]
        vm.applyFilterSheet(aiFilter)
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.calendarDayCounts?["2026-12-15"], 1)
        XCTAssertNil(vm.calendarDayCounts?["2026-12-18"])

        vm.clearAllFilters()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(store.loadTravelers(), .default)

        vm.updateDateRange(DayRange(startOffset: 0, endOffset: 0))
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.filter.dateWindow, HolidayDateWindow(fromIso: "2026-12-09", toIso: "2026-12-09"))

        now = Date(timeIntervalSince1970: 1_796_886_400)
        vm.refreshTodayCache()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.todayIso, "2026-12-10")
        XCTAssertNil(vm.filter.dateWindow)
        XCTAssertNil(store.loadDateWindow(todayIso: "2026-12-10"))
        XCTAssertFalse(vm.feedPlan.filteredOffers.contains { $0.id == "today" })
        XCTAssertEqual(Set(vm.feedPlan.filteredOffers.map(\.id)), ["future-ai", "future-bb"])

        XCTAssertEqual(
            HolidaysViewModel.prunedDateWindow(
                HolidayDateWindow(fromIso: "2026-12-09", toIso: "2026-12-15"),
                todayIso: "2026-12-10"
            ),
            HolidayDateWindow(fromIso: "2026-12-10", toIso: "2026-12-15")
        )
        XCTAssertNil(
            HolidaysViewModel.prunedDateWindow(
                HolidayDateWindow(fromIso: "2026-12-09", toIso: "2026-12-10"),
                todayIso: "2026-12-10"
            )
        )
    }

    func testV2ShardDecoderMapsPerOfferCityBreakAndRoundTripFlBits() throws {
        let catalogJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "updatedAt": 1809129600000,
          "countries": ["Włochy"],
          "regions": ["Rzym"],
          "operators": ["Rainbow"],
          "boards": ["AI", "HB", "BB", "FB", "RO", "UAI", "PROG"],
          "origins": ["POZ"],
          "sources": ["r.pl"],
          "hotels": [
            ["h0", "Roma Central", 0, 0, 4, 460, 120, "https://grafiki.r.pl/img/roma.jpg", "", 0]
          ]
        }
        """.data(using: .utf8)!
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: catalogJSON)

        let shardJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "POZ",
          "shardKey": "2027-06",
          "baseDay": "2027-06-01",
          "count": 4,
          "h": [0, 0, 0, 0],
          "src": [0, 0, 0, 0],
          "d": [1, 2, 3, 4],
          "ni": [7, 3, 8, 5],
          "b": [2, 2, 2, 2],
          "op": [0, 0, 0, 0],
          "z": [2100, 1500, 3200, 2900],
          "r": [0, 0, 0, 0],
          "u": [
            "/wlochy/roma-central",
            "/wlochy/roma-central",
            "/wlochy/roma-central",
            "/wlochy/roma-central"
          ],
          "fl": [0, 256, 512, 832],
          "oc": [1, 1, 1, 1],
          "sc": [800, 810, 820, 830]
        }
        """.data(using: .utf8)!
        let shard = try JSONDecoder().decode(HolidayV2TermsShard.self, from: shardJSON)
        let decoded = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog)
        XCTAssertEqual(decoded.count, 4)

        XCTAssertFalse(HolidayFiltering.matchesTripType(decoded[0], type: .cityBreak))
        XCTAssertFalse(HolidayFiltering.matchesTripType(decoded[0], type: .roundTrip))

        XCTAssertTrue(HolidayFiltering.matchesTripType(decoded[1], type: .cityBreak))
        XCTAssertFalse(HolidayFiltering.matchesTripType(decoded[1], type: .roundTrip))

        XCTAssertFalse(HolidayFiltering.matchesTripType(decoded[2], type: .cityBreak))
        XCTAssertTrue(HolidayFiltering.matchesTripType(decoded[2], type: .roundTrip))

        XCTAssertTrue(HolidayFiltering.matchesTripType(decoded[3], type: .cityBreak))
        XCTAssertTrue(HolidayFiltering.matchesTripType(decoded[3], type: .roundTrip))
        XCTAssertTrue(HolidayFiltering.matchesTripType(decoded[3], type: .firstMinute))
    }

    func testSearchExcludesExpiredOffersFromOutsideFilterAndAfterMidnightRollover() async {
        var now = Date(timeIntervalSince1970: 1_796_800_000)
        let vm = makeViewModel(nowProvider: { now }, defaultCityId: "poznan")
        let expired = makeOffer(
            id: "expired",
            hotel: "Past Mirage",
            country: "Egipt",
            departureDate: "2026-12-08",
            price: 1999
        )
        let today = makeOffer(
            id: "today",
            hotel: "Midnight Mirage",
            country: "Egipt",
            departureDate: "2026-12-09",
            price: 2199
        )
        let future = makeOffer(
            id: "future",
            hotel: "Future Mirage",
            country: "Grecja",
            departureDate: "2026-12-15",
            price: 2499
        )

        let prepared = HolidayFuzzyMatcher.prepareDocuments(
            from: [expired, today, future],
            todayIso: "2026-12-09"
        )
        XCTAssertEqual(prepared.map(\.offer.id), ["today", "future"])
        XCTAssertNotEqual(
            HolidaySearchIndexFingerprint(
                offerRevision: 1,
                offerCount: 3,
                languageCode: "pl",
                todayIso: "2026-12-09"
            ),
            HolidaySearchIndexFingerprint(
                offerRevision: 1,
                offerCount: 3,
                languageCode: "pl",
                todayIso: "2026-12-10"
            )
        )

        vm.setLoadedOffersForTesting([expired, today, future], originCode: "POZ")
        XCTAssertFalse(vm.filter.isNarrowedBeyondTopBars)
        vm.openSearch()
        vm.selectHubQuery("Past Mirage")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.inFilterSearchCount, 0)
        XCTAssertEqual(vm.outsideFilterSearchCount, 0)
        XCTAssertEqual(vm.totalSearchResultCount, 0)
        XCTAssertTrue(vm.searchResultRows.isEmpty)

        vm.selectHubQuery("Mirage")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(Set(vm.searchResultRows.map(\.offer.id)), ["today", "future"])
        XCTAssertEqual(vm.inFilterSearchCount, 2)
        XCTAssertEqual(vm.outsideFilterSearchCount, 0)
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 2)

        now = Date(timeIntervalSince1970: 1_796_886_400)
        vm.refreshTodayCache()
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.todayIso, "2026-12-10")
        XCTAssertEqual(vm.searchResultRows.map(\.offer.id), ["future"])
        XCTAssertEqual(vm.inFilterSearchCount, 1)
        XCTAssertEqual(vm.outsideFilterSearchCount, 0)
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 1)

        vm.setIgnoreFiltersInSearch(true)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.searchResultRows.map(\.offer.id), ["future"])
        XCTAssertEqual(vm.inFilterSearchCount, 1)
        XCTAssertEqual(vm.outsideFilterSearchCount, 0)

        vm.selectHubQuery("Midnight Mirage")
        vm.setIgnoreFiltersInSearch(true)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.totalSearchResultCount, 0)
        XCTAssertEqual(vm.inFilterSearchCount, 0)
        XCTAssertEqual(vm.outsideFilterSearchCount, 0)
        XCTAssertTrue(vm.searchResultRows.isEmpty)

        vm.updateCountries(["Egipt"])
        await vm.waitForPlanForTesting()
        vm.selectHubQuery("Mirage")
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.inFilterSearchCount, 0)
        XCTAssertEqual(vm.outsideFilterSearchCount, 1)
        vm.setIgnoreFiltersInSearch(true)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.searchResultRows.map(\.offer.id), ["future"])
    }

    func testFilterSheetKeepsFirstMinuteAvailableForUnbackedLastMinuteSlice() {
        let todayIso = "2026-12-09"
        let lastMinuteOnly = makeOffer(
            id: "lm:1",
            hotel: "Sun Bay",
            departureDate: "2026-12-20",
            boardGroup: .allInclusive,
            tagFlags: [.lastMinute]
        )
        var lastMinuteFilter = HolidayFilterState()
        lastMinuteFilter.tripTypes = [.lastMinute]

        let nilFallbackFacets = HolidayFilterSheet.resolveAvailableFacets(
            offers: [lastMinuteOnly],
            facetSourceOffers: nil,
            filter: lastMinuteFilter,
            todayIso: todayIso
        )
        XCTAssertTrue(nilFallbackFacets.tripTypes.contains(.lastMinute))
        XCTAssertTrue(nilFallbackFacets.tripTypes.contains(.firstMinute))

        let emptyFallbackFacets = HolidayFilterSheet.resolveAvailableFacets(
            offers: [lastMinuteOnly],
            facetSourceOffers: [],
            filter: lastMinuteFilter,
            todayIso: todayIso
        )
        XCTAssertTrue(emptyFallbackFacets.tripTypes.contains(.firstMinute))

        let visibleAfterUncheck = HolidayFilterSheet.visibleTripTypes(
            available: nilFallbackFacets.tripTypes,
            selected: [],
            showsDealsChip: false
        )
        XCTAssertTrue(visibleAfterUncheck.contains(.firstMinute))

        var firstMinuteDraft = HolidayFilterState()
        firstMinuteDraft.tripTypes = [.firstMinute]
        XCTAssertFalse(HolidayFilterSheet.shouldDeferCount(
            initial: lastMinuteFilter,
            draft: lastMinuteFilter,
            facetSourceOffers: nil
        ))
        XCTAssertTrue(HolidayFilterSheet.shouldDeferCount(
            initial: lastMinuteFilter,
            draft: firstMinuteDraft,
            facetSourceOffers: nil
        ))
        XCTAssertFalse(HolidayFilterSheet.shouldDeferCount(
            initial: lastMinuteFilter,
            draft: firstMinuteDraft,
            facetSourceOffers: [lastMinuteOnly]
        ))

        var datedLastMinute = lastMinuteFilter
        datedLastMinute.dateWindow = HolidayDateWindow(fromIso: "2026-12-10", toIso: "2026-12-30")
        let datedFacets = HolidayFilterSheet.resolveAvailableFacets(
            offers: [lastMinuteOnly],
            facetSourceOffers: nil,
            filter: datedLastMinute,
            todayIso: todayIso
        )
        XCTAssertFalse(datedFacets.tripTypes.contains(.firstMinute))
        XCTAssertFalse(HolidayFilterSheet.shouldDeferCount(
            initial: datedLastMinute,
            draft: firstMinuteDraft,
            facetSourceOffers: nil
        ))
    }

    func testFilterSheetDefersLastMinuteCountOnV2BrowseAndAllowsApply() {
        let browseCapabilities = HolidayBrowseCapabilities(
            termCount: 4,
            boardMask: 1,
            flagsMask: 0,
            nightsMask: 2,
            hasLastMinute30d: false
        )
        let v2BrowseOffer = makeOffer(
            id: "v2:browse",
            hotel: "Coral Palm",
            departureDate: "2027-07-10",
            browseCapabilities: browseCapabilities
        )
        let legacyOffer = makeOffer(
            id: "v1:offer",
            hotel: "Coral Palm",
            departureDate: "2027-07-10"
        )

        let browseInitial = HolidayFilterState()
        var lastMinuteDraft = browseInitial
        lastMinuteDraft.tripTypes = [.lastMinute]
        var multiTripDraft = browseInitial
        multiTripDraft.tripTypes = [.lastMinute, .deals]

        XCTAssertTrue(HolidayFilterSheet.shouldDeferCount(
            offers: [v2BrowseOffer],
            initial: browseInitial,
            draft: lastMinuteDraft,
            facetSourceOffers: [v2BrowseOffer]
        ))
        XCTAssertTrue(HolidayFilterSheet.shouldDeferCount(
            offers: [v2BrowseOffer],
            initial: browseInitial,
            draft: lastMinuteDraft,
            facetSourceOffers: nil
        ))
        XCTAssertTrue(HolidayFilterSheet.shouldDeferCount(
            offers: [v2BrowseOffer],
            initial: browseInitial,
            draft: multiTripDraft,
            facetSourceOffers: [v2BrowseOffer]
        ))
        XCTAssertFalse(HolidayFilterSheet.shouldDeferCount(
            offers: [legacyOffer],
            initial: browseInitial,
            draft: lastMinuteDraft,
            facetSourceOffers: []
        ))

        var datedInitial = browseInitial
        datedInitial.dateWindow = HolidayDateWindow(fromIso: "2027-07-01", toIso: "2027-07-20")
        var datedDraft = datedInitial
        datedDraft.tripTypes = [.lastMinute]
        XCTAssertFalse(HolidayFilterSheet.shouldDeferCount(
            offers: [v2BrowseOffer],
            initial: datedInitial,
            draft: datedDraft,
            facetSourceOffers: [v2BrowseOffer]
        ))

        let deferredCTA = HolidayFilterSheet.footerCTA(
            matchingCount: 0,
            initial: browseInitial,
            draft: lastMinuteDraft,
            allowsDeferredLastMinute: true
        )
        XCTAssertEqual(deferredCTA.title, "Zastosuj")
        XCTAssertTrue(deferredCTA.isEnabled)

        let lockedCTA = HolidayFilterSheet.footerCTA(
            matchingCount: 0,
            initial: browseInitial,
            draft: lastMinuteDraft
        )
        XCTAssertFalse(lockedCTA.isEnabled)
    }

    func testOfferRowDetectsOverflowTermURLRefreshForTermPillsStrip() {
        let baseTerms = (0..<6).map { index in
            makeOffer(
                id: "term:\(index)",
                hotel: "Azure Bay",
                departureDate: String(format: "2027-06-%02d", 10 + index),
                price: 2000 + index * 50,
                offerURL: "https://fly.pl/wycieczka/egipt/azure-bay/oldtoken\(index)123456/"
            )
        }
        var refreshedTerms = baseTerms
        refreshedTerms[5] = makeOffer(
            id: "term:5",
            hotel: "Azure Bay",
            departureDate: "2027-06-15",
            price: 2250,
            offerURL: "https://fly.pl/wycieczka/egipt/azure-bay/newtoken5123456/"
        )

        let oldGroup = HolidayHotelGroup(id: "g1", primaryOffer: baseTerms[0], terms: baseTerms)
        let newGroup = HolidayHotelGroup(id: "g1", primaryOffer: refreshedTerms[0], terms: refreshedTerms)
        let oldPresentation = HolidayRowPresentation.make(
            for: oldGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .fallback
        )
        let newPresentation = HolidayRowPresentation.make(
            for: newGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .fallback
        )

        XCTAssertEqual(oldPresentation.termPills, newPresentation.termPills)
        XCTAssertEqual(oldPresentation.overflowTermsCount, 2)
        XCTAssertNotEqual(oldPresentation, newPresentation)

        let oldRow = HolidayOfferRow(
            offer: oldGroup.primaryOffer,
            presentation: oldPresentation,
            isHighlighted: false,
            onSelect: { _ in },
            onOpenInSafari: { _ in },
            onShare: { _ in },
            onShowAllTerms: { _ in }
        )
        let newRow = HolidayOfferRow(
            offer: newGroup.primaryOffer,
            presentation: newPresentation,
            isHighlighted: false,
            onSelect: { _ in },
            onOpenInSafari: { _ in },
            onShare: { _ in },
            onShowAllTerms: { _ in }
        )
        XCTAssertNotEqual(oldRow, newRow)

        let browseCaps = HolidayBrowseCapabilities(
            termCount: 5,
            boardMask: 1,
            flagsMask: 0,
            nightsMask: 2,
            hasLastMinute30d: false
        )
        let oldBrowse = makeOffer(
            id: "browse:1",
            hotel: "Azure Bay",
            offerURL: "https://fly.pl/wycieczka/egipt/azure-bay/oldbrowse123456/",
            browseCapabilities: browseCaps
        )
        let newBrowse = makeOffer(
            id: "browse:1",
            hotel: "Azure Bay",
            offerURL: "https://fly.pl/wycieczka/egipt/azure-bay/newbrowse123456/",
            browseCapabilities: browseCaps
        )
        let oldBrowsePres = HolidayRowPresentation.make(
            for: oldBrowse,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .fallback
        )
        let newBrowsePres = HolidayRowPresentation.make(
            for: newBrowse,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .fallback
        )
        XCTAssertTrue(oldBrowsePres.termPills.isEmpty)
        XCTAssertEqual(oldBrowsePres.overflowTermsCount, 4)
        XCTAssertEqual(newBrowsePres.overflowTermsCount, 4)
        XCTAssertNotEqual(oldBrowsePres, newBrowsePres)
    }
}

@MainActor
private final class AnalyticsSpy {
    var filters: [(String, String, String)] = []
    var searches: [(String, Int, Int)] = []
    var openedOffers: [(String, String, String?, String?, String?)] = []
    var outbounds: [(URL, String?, String?, ContentKind?, [String: String])] = []
    var shares: [(ContentKind, String, String?, String?)] = []

    var sink: HolidayAnalyticsSink {
        HolidayAnalyticsSink(
            holidayOfferOpened: { [self] in openedOffers.append(($0, $1, $2, $3, $4)) },
            outbound: { [self] in outbounds.append(($0, $1, $2, $3, $4)) },
            shareTapped: { [self] in shares.append(($0, $1, $2, $3)) },
            searchUsed: { [self] in searches.append(($0, $1, $2)) },
            filterChanged: { [self] in filters.append(($0, $1, $2)) }
        )
    }
}
