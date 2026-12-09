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
        maxOperatorPricePLN: Int? = nil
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
            maxOperatorPricePLN: maxOperatorPricePLN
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

        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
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
        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore(), nowProvider: { currentDate })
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

        XCTAssertEqual(HolidayFormatters.dateRangePill(nil, referenceYear: 2026), "Wybierz daty")
        XCTAssertEqual(HolidayFormatters.dateRangePill(window, referenceYear: 2026), "15 gru – 10 sty 2027")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2026-12-15", referenceYear: 2026), "15.12")
        XCTAssertEqual(HolidayFormatters.cardDepartureDate("2027-01-20", referenceYear: 2026), "20.01.27")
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

    func testCornerBadgeCascadeAndSearchByOperatorName() {
        let todayIso = "2026-12-09"
        let baseFilter = HolidayFilterState()

        let verifiedDrop = makeOffer(
            id: "d1",
            discountPercent: 22,
            referencePricePLN: 3200,
            discountSource: "hist"
        )
        XCTAssertEqual(
            HolidayFiltering.resolveCornerBadge(for: verifiedDrop, filter: baseFilter, todayIso: todayIso),
            .drop(percent: 22)
        )

        let fakeArbitrage = makeOffer(
            id: "a1",
            boardGroup: .ro,
            discountPercent: 18,
            referencePricePLN: 3000,
            discountSource: "arb"
        )
        XCTAssertNil(HolidayFiltering.resolveCornerBadge(for: fakeArbitrage, filter: baseFilter, todayIso: todayIso))

        let allInclusiveOffer = makeOffer(id: "allinc1", boardGroup: .allInclusive)
        XCTAssertEqual(
            HolidayFiltering.resolveCornerBadge(for: allInclusiveOffer, filter: baseFilter, todayIso: todayIso),
            .allInclusive
        )
        var onlyAllInclusive = HolidayFilterState()
        onlyAllInclusive.boards = [.allInclusive]
        XCTAssertNil(HolidayFiltering.resolveCornerBadge(for: allInclusiveOffer, filter: onlyAllInclusive, todayIso: todayIso))

        let coralOffer = makeOffer(id: "op1", hotel: "Palace", operatorName: "Coral Travel")
        XCTAssertTrue(HolidayFiltering.matchesSearch(coralOffer, query: "Coral"))
        XCTAssertTrue(HolidayFiltering.matchesSearch(coralOffer, query: "egipt"))
        XCTAssertFalse(HolidayFiltering.matchesSearch(coralOffer, query: "Rainbow"))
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

    func testDiscoveryPlannerDetachedSendableDiversityAndNoAdjacentBanners() async {
        let countries = ["Egipt", "Grecja", "Hiszpania", "Turcja", "Portugalia", "Cypr"]
        let offers: [HolidayOffer] = (0..<24).map { index in
            makeOffer(
                id: "wk:\(index)",
                hotel: "Hotel \(index)",
                country: countries[index % countries.count],
                departureDate: index % 2 == 0 ? "2026-12-12" : "2027-02-10",
                price: 1500 + index * 100,
                score: 90 - Double(index),
                tagFlags: index % 2 == 0 ? [.lastMinute] : [.exotic]
            )
        }

        let plan = await Task.detached {
            HolidayDiscoveryPlanner.buildPlan(
                originOffers: offers,
                allCountryFallbackOffers: offers,
                originCode: "POZ",
                originCityLabel: "Poznań",
                filter: HolidayFilterState(),
                todayIso: "2026-12-09"
            )
        }.value

        XCTAssertEqual(plan.filteredOffers.count, 24)
        XCTAssertFalse(plan.topModules.isEmpty)
        let inlineModules = plan.verticalEntries.compactMap { entry -> HolidayDiscoveryModule? in
            if case .module(let mod) = entry { return mod }
            return nil
        }
        for pair in zip(inlineModules, inlineModules.dropFirst()) {
            XCTAssertFalse(pair.0.isHeroBanner && pair.1.isHeroBanner)
        }

        let router = AppRouter()
        router.selectTab(.holidays)
        XCTAssertEqual(router.holidaysResetToken, 0)
        router.selectTab(.holidays)
        XCTAssertEqual(router.holidaysResetToken, 1)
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

        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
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

    func testToggleQuickAllInclusivePreservesOtherBoards() {
        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
        vm.filter.boards = [.allInclusive, .halfBoard]

        vm.toggleQuickAllInclusive()
        XCTAssertEqual(vm.filter.boards, [.halfBoard])

        vm.toggleQuickAllInclusive()
        XCTAssertEqual(vm.filter.boards, [.allInclusive, .halfBoard])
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

        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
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

        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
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

        let vm = HolidaysViewModel(httpClient: makeClient(), store: makeStore())
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "zielona-gora", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        await vm.waitForAllFallbackForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertEqual(allFetchCount, 1)
        vm.updateCountries(["Malediwy"])
        await vm.waitForPlanForTesting()
        XCTAssertEqual(allFetchCount, 1)
        XCTAssertEqual(vm.feedPlan.emptyFallbackShelves.first?.title, "Najlepsze okazje z Polski")
    }

    func testBiggestDiscountSortVisibilityCornerBadgeAndAccessibilitySummary() {
        XCTAssertFalse(
            HolidaySortOption.visibleOptions(showsDealsChip: false, currentSort: .recommended)
                .contains(.biggestDiscount)
        )
        XCTAssertTrue(
            HolidaySortOption.visibleOptions(showsDealsChip: false, currentSort: .biggestDiscount)
                .contains(.biggestDiscount)
        )
        XCTAssertTrue(
            HolidaySortOption.visibleOptions(showsDealsChip: true, currentSort: .recommended)
                .contains(.biggestDiscount)
        )

        let expiredLastMinuteHot = makeOffer(
            id: "lm-expired",
            departureDate: "2027-01-25",
            boardGroup: .ro,
            tagFlags: [.lastMinute],
            cornerBadge: .hot
        )
        XCTAssertNil(
            HolidayFiltering.resolveCornerBadge(
                for: expiredLastMinuteHot,
                filter: HolidayFilterState(),
                todayIso: "2026-12-09"
            )
        )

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
            price: 2000,
            rating: 4.8,
            discountPercent: 22,
            referencePricePLN: 2600,
            discountSource: "op",
            operatorCount: 2,
            maxOperatorPricePLN: 2250
        )
        XCTAssertTrue(validOpDrop.hasVerifiedDiscount)

        let summary = HolidayOfferRow.makeAccessibilitySummary(
            offer: validOpDrop,
            cornerBadge: .drop(percent: 22),
            referenceYear: 2026,
            region: .europePoland
        )
        XCTAssertTrue(summary.contains("5 gwiazdek"))
        XCTAssertTrue(summary.contains("Obniżka 22 procent"))
        XCTAssertTrue(summary.contains("250"))
        XCTAssertTrue(summary.contains("taniej"))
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
        let vm = HolidaysViewModel(httpClient: makeClient(), store: store, nowProvider: { currentDate })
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
        XCTAssertNil(store.loadSnapshot(for: "KTW"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: corruptURL.path))

        let entries: [HolidayFeedEntry] = (0..<5).map { idx in
            .offer(makeOffer(id: "e-\(idx)"), isHighlighted: false)
        }
        XCTAssertEqual(HolidaysViewModel.sliceVerticalEntries(entries, maxOfferRows: 2).count, 2)
    }
}
