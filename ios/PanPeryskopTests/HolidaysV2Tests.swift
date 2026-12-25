import Foundation
import XCTest
@testable import PanPeryskop

private final class LockedList<Element: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [Element] = []

    func append(_ value: Element) {
        lock.lock()
        items.append(value)
        lock.unlock()
    }

    var values: [Element] {
        lock.lock()
        defer { lock.unlock() }
        return items
    }
}

@MainActor
final class HolidaysV2Tests: XCTestCase {
    private nonisolated(unsafe) var tempDir: URL!
    private nonisolated(unsafe) var defaultsSuiteName: String!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("HolidaysV2Tests-\(UUID().uuidString)", isDirectory: true)
        defaultsSuiteName = "HolidaysV2Tests.\(UUID().uuidString)"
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

    private func makeHTTPClient(baseURL: String) -> HTTPClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return HTTPClient(baseURL: baseURL, session: URLSession(configuration: config))
    }

    private func makeStore() -> HolidayStore {
        HolidayStore(directoryURL: tempDir, defaultsSuiteName: defaultsSuiteName)
    }

    private func makeViewModel(
        store: HolidayStore? = nil,
        nowProvider: @escaping () -> Date = { Date(timeIntervalSince1970: 1_809_129_600) },
        defaultCityId: String? = nil
    ) -> HolidaysViewModel {
        HolidaysViewModel(
            httpClient: makeHTTPClient(baseURL: "https://api.test.local"),
            v2Client: makeHTTPClient(baseURL: "https://cdn.test.local"),
            store: store ?? makeStore(),
            nowProvider: nowProvider,
            defaultCityIdProvider: { defaultCityId },
            analytics: .live,
            imagePrefetcher: { _, _ in }
        )
    }

    private func makeSampleCatalogJSON() -> Data {
        """
        {
          "v": 2,
          "gen": "20270501",
          "updatedAt": 1809129600000,
          "countries": ["Egipt", "Grecja", "Turcja", "Malta", "Portugalia", "Hiszpania"],
          "regions": ["Hurghada", "Kreta", "Antalya", "Mellieha", "Azory", "Majorka"],
          "operators": ["Itaka", "Rainbow", "Coral Travel", "TUI", "Exim Tours"],
          "boards": ["AI", "HB", "BB", "FB", "RO", "UAI", "PROG"],
          "origins": ["WAW", "POZ", "BER", "PRG"],
          "sources": ["fly.pl", "dreamtours.pl", "r.pl", "wakacje.pl", "urlop.pl", "tui.pl"],
          "hotels": [
            ["h0", "Sunrise Crystal", 0, 0, 5, 475, 320, "https://cdn-1.fly.pl/img/sunrise.jpg", "egipt,hurghada/sunrise-crystal", 34],
            ["h1", "Creta Maris", 1, 1, 5, 465, 210, "https://cdn.dreamtours.pl/img/creta.jpg", "", 4],
            ["h2", "Delphin Imperial", 2, 2, 5, 480, 500, "https://grafiki.r.pl/img/delphin.jpg", "", 0],
            ["h3", "Oasis Bay", 3, 3, 4, 440, 95, "https://i.wakacje.pl/no-index/hotel/oasis-570-428.jpg", "", 8],
            ["h4", "Azoris Garden", 4, 4, 4, 430, 80, "https://cdn.urlop.pl/hotels/azoris.jpg", "", 0],
            ["h5", "TUI Magic Life", 5, 5, 5, 460, 150, "https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/magic.jpg?dstw=360&dsth=270&type=1&quality=80", "", 0],
            ["h6", "Blocked Tester Img", 0, 0, 4, 400, 10, "https://fbsmaster.fly.pl/tester/4/img.jpg", "egipt/blocked", 0]
          ]
        }
        """.data(using: .utf8)!
    }

    private func makeOffer(
        id: String,
        hotel: String = "Resort",
        country: String = "Egipt",
        origin: String = "POZ",
        departureDate: String = "2027-06-05",
        nights: Int = 7,
        price: Int = 2200
    ) -> HolidayOffer {
        HolidayOffer(
            id: id,
            hotelName: hotel,
            country: country,
            region: "Hurghada",
            operatorName: "Itaka",
            stars: 5,
            originCode: origin,
            departureDate: departureDate,
            nights: nights,
            boardGroup: .allInclusive,
            boardDescription: "All Inclusive",
            pricePerPerson: price,
            imageURL: URL(string: "https://cdn-1.fly.pl/img/hotel.jpg")!,
            offerURL: URL(string: "https://fly.pl/wycieczka/egipt,hurghada/resort/token123456789012/")!,
            sourceHost: "fly.pl",
            score: 80.0,
            rating: 4.7,
            reviewsCount: 200
        )
    }

    func testCatalogDecodesTenElementTuplesAndRoundTrips() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeSampleCatalogJSON())
        XCTAssertEqual(catalog.v, 2)
        XCTAssertEqual(catalog.gen, "20270501")
        XCTAssertEqual(catalog.hotels.count, 7)

        let first = catalog.hotels[0]
        XCTAssertEqual(first.hotelId, "h0")
        XCTAssertEqual(first.name, "Sunrise Crystal")
        XCTAssertEqual(first.countryIdx, 0)
        XCTAssertEqual(first.regionIdx, 0)
        XCTAssertEqual(first.stars, 5)
        XCTAssertEqual(first.ratingX100, 475)
        XCTAssertEqual(first.reviewsCount, 320)
        XCTAssertEqual(first.imgPath, "https://cdn-1.fly.pl/img/sunrise.jpg")
        XCTAssertEqual(first.hotelSlug, "egipt,hurghada/sunrise-crystal")
        XCTAssertEqual(first.hotelTagsMask, 34)

        let reencoded = try JSONEncoder().encode(catalog)
        let roundTripped = try JSONDecoder().decode(HolidayV2Catalog.self, from: reencoded)
        XCTAssertEqual(roundTripped, catalog)
    }

    func testAllSixProviderURLReconstructionsAndTesterRejection() throws {
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "egipt,hurghada/sunrise-crystal",
                token: "pcIXoyTq4OfferToken12345"
            )?.absoluteString,
            "https://fly.pl/wycieczka/egipt,hurghada/sunrise-crystal/pcIXoyTq4OfferToken12345/"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "",
                token: "/wycieczka/albania,riwiera-albal%c2%84ska,durres/amara-13/abcDEF1234567890/"
            )?.absoluteString,
            "https://fly.pl/wycieczka/albania,riwiera-albal%c2%84ska,durres/amara-13/abcDEF1234567890/"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 1,
                hotelSlug: "",
                token: "/wakacje/grecja/kreta/creta-maris-102051"
            )?.absoluteString,
            "https://dreamtours.pl/wakacje/grecja/kreta/creta-maris-102051"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 2,
                hotelSlug: "",
                token: "/turcja-antalya/delphin-imperial"
            )?.absoluteString,
            "https://r.pl/turcja-antalya/delphin-imperial"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 3,
                hotelSlug: "",
                token: "/oferty/malta/mellieha/oasis-441850.html"
            )?.absoluteString,
            "https://www.wakacje.pl/oferty/malta/mellieha/oasis-441850.html"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 4,
                hotelSlug: "",
                token: "/wakacje/portugalia/azory/terceira/angra-do-heroismo/azoris-angra-garden/ftr-189349-123/"
            )?.absoluteString,
            "https://www.urlop.pl/wakacje/portugalia/azory/terceira/angra-do-heroismo/azoris-angra-garden/ftr-189349-123/"
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 5,
                hotelSlug: "",
                token: "/wypoczynek/hiszpania/majorka/magic/OfferCodeWS/ABC12345678901234"
            )?.absoluteString,
            "https://www.tui.pl/wypoczynek/hiszpania/majorka/magic/OfferCodeWS/ABC12345678901234"
        )

        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "egipt,hurghada/sunrise",
                token: "https://fbsmaster.fly.pl/tester/4/offer/TOPT/2/0/p2So6T6ezedU40vs"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "",
                token: "/tester/4/offer/TOPT/2/0/p2So6T6ezedU40vs"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "tester/4",
                token: "p2So6T6ezedU40vs"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "",
                token: "tokenOnlyWithoutSlug"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 1,
                hotelSlug: "grecja/kreta",
                token: "missingLeadingSlash"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 0,
                hotelSlug: "egipt/sunrise",
                token: "abc?operator=BVBX"
            )
        )
    }

    func testShardDecoderMapsBoardsDatesDiscountsAndSkipsBlockedRows() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeSampleCatalogJSON())
        let browseJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "ALL",
          "baseDay": "2027-05-01",
          "count": 8,
          "h":  [0, 1, 2, 3, 4, 5, 0, 6],
          "or": [0, 1, 2, 3, 0, 1, 0, 0],
          "src":[0, 1, 2, 3, 4, 5, 0, 0],
          "d":  [0, 31, 400, 10, 15, 20, 5, 5],
          "ni": [7, 7, 10, 5, 7, 7, 7, 7],
          "b":  [0, 1, 2, 3, 4, 5, 0, 0],
          "op": [0, 1, 1, 2, 4, 3, 0, 0],
          "z":  [2000, 2400, 2800, 1500, 3100, 3500, 1999, 1800],
          "r":  [2500, 0, 0, 0, 0, 4200, 0, 0],
          "u":  [
            "flyTokenABCDEF1234567890",
            "/wakacje/grecja/kreta/creta-maris-102051",
            "/turcja-antalya/delphin-imperial",
            "/oferty/malta/mellieha/oasis-441850.html",
            "/wakacje/portugalia/azory/terceira/angra/azoris/ftr-189349-123/",
            "/wypoczynek/hiszpania/majorka/magic/OfferCodeWS/ABC12345678901234",
            "/tester/4/offer/TOPT/2/0/blockedToken123456",
            "validTokenButBlockedImage123"
          ],
          "fl": [2, 0, 8, 0, 0, 1, 0, 0],
          "oc": [1, 1, 1, 1, 1, 3, 1, 1],
          "sc": [915, 850, 820, 750, 740, 880, 990, 990],
          "mp": [0, 0, 0, 0, 0, 4200, 0, 0],
          "tc": [12, 4, 8, 2, 3, 6, 1, 1],
          "bm": [1, 2, 4, 8, 16, 32, 1, 1],
          "fm": [2, 0, 8, 0, 0, 1, 0, 0],
          "nm": [2, 2, 4, 1, 2, 2, 2, 2],
          "lm": [1, 0, 0, 1, 1, 1, 1, 1]
        }
        """.data(using: .utf8)!

        let shard = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: browseJSON)
        let offers = HolidayV2ShardDecoder.decode(browseShard: shard, catalog: catalog)

        XCTAssertEqual(offers.count, 6)
        XCTAssertEqual(offers[0].sourceHost, "fly.pl")
        XCTAssertEqual(offers[0].originCode, "WAW")
        XCTAssertEqual(offers[0].departureDate, "2027-05-01")
        XCTAssertEqual(offers[0].boardGroup, .allInclusive)
        XCTAssertFalse(offers[0].isAllInclusive24h)
        XCTAssertTrue(offers[0].hasVerifiedDiscount)
        XCTAssertEqual(offers[0].discountPercent, 20)
        XCTAssertEqual(offers[0].discountSource, "hist")
        XCTAssertEqual(offers[0].rating, 4.75)
        XCTAssertEqual(offers[0].reviewsCount, 320)
        XCTAssertEqual(offers[0].score, 91.5)

        XCTAssertEqual(offers[1].sourceHost, "dreamtours.pl")
        XCTAssertEqual(offers[1].originCode, "POZ")
        XCTAssertEqual(offers[1].departureDate, "2027-06-01")
        XCTAssertEqual(offers[1].boardGroup, .hb)

        XCTAssertEqual(offers[2].sourceHost, "r.pl")
        XCTAssertEqual(offers[2].originCode, "BER")
        XCTAssertEqual(offers[2].departureDate, HolidayFormatters.isoByAddingDays(400, to: "2027-05-01"))
        XCTAssertEqual(offers[2].boardGroup, .bb)
        XCTAssertTrue(offers[2].signalFlags.contains(.lastMinute))

        XCTAssertEqual(offers[3].sourceHost, "wakacje.pl")
        XCTAssertEqual(offers[3].originCode, "PRG")
        XCTAssertEqual(offers[3].boardGroup, .fb)

        XCTAssertEqual(offers[4].sourceHost, "urlop.pl")
        XCTAssertEqual(offers[4].boardGroup, .ro)

        XCTAssertEqual(offers[5].sourceHost, "tui.pl")
        XCTAssertEqual(offers[5].boardGroup, .allInclusive)
        XCTAssertTrue(offers[5].isAllInclusive24h)
        XCTAssertTrue(offers[5].tagFlags.contains(.ultraOr24hAllInclusive))
        XCTAssertEqual(offers[5].discountSource, "op")
        XCTAssertEqual(offers[5].operatorSpreadSavingsPLN, 700)
    }

    func testTermShardKeyCalculationForAggregateTenDayAndSingleMonthlyOrigins() {
        let jun1To14 = HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-14")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "ALL", dateWindow: jun1To14),
            ["2027-06-d1", "2027-06-d2"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "PL15", dateWindow: jun1To14),
            ["2027-06-d1", "2027-06-d2"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "POZ", dateWindow: jun1To14),
            ["2027-06"]
        )

        let jun25ToJul5 = HolidayDateWindow(fromIso: "2027-06-25", toIso: "2027-07-05")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "ALL", dateWindow: jun25ToJul5),
            ["2027-06-d3", "2027-07-d1"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "PL15", dateWindow: jun25ToJul5),
            ["2027-06-d3", "2027-07-d1"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "WAW", dateWindow: jun25ToJul5),
            ["2027-06", "2027-07"]
        )

        let jun25ToJul1 = HolidayDateWindow(fromIso: "2027-06-25", toIso: "2027-07-01")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "ALL", dateWindow: jun25ToJul1),
            ["2027-06-d3"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "POZ", dateWindow: jun25ToJul1),
            ["2027-06"]
        )

        let jun1To11 = HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-11")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "PL15", dateWindow: jun1To11),
            ["2027-06-d1"]
        )

        let singleDay = HolidayDateWindow(fromIso: "2027-06-15", toIso: "2027-06-15")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "ALL", dateWindow: singleDay),
            ["2027-06-d2"]
        )

        let yearRollover = HolidayDateWindow(fromIso: "2026-12-28", toIso: "2027-01-05")
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "ALL", dateWindow: yearRollover),
            ["2026-12-d3", "2027-01-d1"]
        )
        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(forOrigin: "BER", dateWindow: yearRollover),
            ["2026-12", "2027-01"]
        )

        XCTAssertEqual(
            HolidayV2ShardDecoder.termShardKeys(
                forOrigin: "ALL",
                dateWindow: jun25ToJul5,
                availableKeys: ["2027-06-d3"]
            ),
            ["2027-06-d3"]
        )
    }

    func testShardCacheEnforcesFourShardLRUEvictionAndPersistsViaDiskCache() async throws {
        let diskCache = HolidayDiskCache(directoryURL: tempDir)
        let shardCache = HolidayV2ShardCache(diskCache: diskCache)
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeSampleCatalogJSON())
        await shardCache.storeCatalog(catalog, rawData: makeSampleCatalogJSON())

        for month in 1...4 {
            let key = String(format: "2027-%02d", month)
            let offer = makeOffer(id: "m:\(month)", departureDate: "\(key)-05")
            await shardCache.storeTermShard(
                decodedOffers: [offer],
                origin: "POZ",
                key: key,
                gen: "20270501"
            )
        }
        let countAtFour = await shardCache.inMemoryTermShardCount
        XCTAssertEqual(countAtFour, 4)

        let touchedMonth1 = await shardCache.cachedTermShardOffers(origin: "POZ", key: "2027-01", gen: "20270501")
        XCTAssertEqual(touchedMonth1?.first?.id, "m:1")

        let fifthTermJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "POZ", "shardKey": "2027-05", "baseDay": "2027-05-01",
          "count": 1, "h": [0], "src": [0], "d": [4], "ni": [7], "b": [0], "op": [0],
          "z": [2100], "r": [0], "u": ["diskPersistedToken1234567890"], "fl": [0], "oc": [1]
        }
        """.data(using: .utf8)!
        let decodedFifth = HolidayV2ShardDecoder.decode(
            termsShard: try JSONDecoder().decode(HolidayV2TermsShard.self, from: fifthTermJSON),
            catalog: catalog
        )
        await shardCache.storeTermShard(
            decodedOffers: decodedFifth,
            rawData: fifthTermJSON,
            origin: "POZ",
            key: "2027-05",
            gen: "20270501"
        )

        let countAfterFifth = await shardCache.inMemoryTermShardCount
        XCTAssertEqual(countAfterFifth, 4)

        let month1StillCached = await shardCache.cachedTermShardOffers(origin: "POZ", key: "2027-01", gen: "20270501")
        let month2Evicted = await shardCache.cachedTermShardOffers(origin: "POZ", key: "2027-02", gen: "20270501")
        let month5Cached = await shardCache.cachedTermShardOffers(origin: "POZ", key: "2027-05", gen: "20270501")
        XCTAssertNotNil(month1StillCached)
        XCTAssertNil(month2Evicted)
        XCTAssertEqual(month5Cached?.count, 1)

        let coldCache = HolidayV2ShardCache(diskCache: diskCache)
        let reloadedCatalog = await coldCache.loadCatalog(forGen: "20270501")
        XCTAssertEqual(reloadedCatalog?.hotels.count, 7)
        let reloadedFifth = await coldCache.loadTermShardOffers(
            origin: "POZ",
            key: "2027-05",
            gen: "20270501",
            catalog: catalog
        )
        XCTAssertEqual(reloadedFifth?.first?.departureDate, "2027-05-05")
    }

    func testCalendarShardParsingAndMultiOriginMerge() throws {
        let berJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "BER", "updatedAt": 1809129600000,
          "days": {
            "2027-06-01": { "count": 120, "minPrice": 1899, "minAiPrice": 2199 },
            "2027-06-02": { "count": 90, "minPrice": 2100, "minAiPrice": null }
          }
        }
        """.data(using: .utf8)!
        let prgJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "PRG", "updatedAt": 1809129600000,
          "days": {
            "2027-06-01": { "count": 45, "minPrice": 1750, "minAiPrice": 2050 },
            "2027-06-03": { "count": 30, "minPrice": 2300, "minAiPrice": 2600 }
          }
        }
        """.data(using: .utf8)!

        let ber = try JSONDecoder().decode(HolidayV2CalendarShard.self, from: berJSON)
        let prg = try JSONDecoder().decode(HolidayV2CalendarShard.self, from: prgJSON)
        let merged = HolidayV2ShardDecoder.mergeCalendarMetrics([ber, prg])

        XCTAssertEqual(merged.dayCounts["2027-06-01"], 165)
        XCTAssertEqual(merged.dayCounts["2027-06-02"], 90)
        XCTAssertEqual(merged.dayCounts["2027-06-03"], 30)
        XCTAssertEqual(merged.dayMinPrices["2027-06-01"], 1750)
        XCTAssertEqual(merged.dayMinPrices["2027-06-02"], 2100)
        XCTAssertEqual(merged.dayMinPrices["2027-06-03"], 2300)
        XCTAssertEqual(merged.dayMinAiPrices["2027-06-01"], 2050)
        XCTAssertNil(merged.dayMinAiPrices["2027-06-02"])
        XCTAssertEqual(merged.dayMinAiPrices["2027-06-03"], 2600)
    }

    func testLazySearchDocumentsReleaseOnDismissAndLazyRowPaginationAndOriginCap() async {
        let vm = makeViewModel(defaultCityId: "poznan")
        let offers = (0..<60).map { index in
            makeOffer(
                id: "lazy:\(index)",
                hotel: "Hotel Alpha \(index)",
                origin: "POZ",
                price: 2000 + index * 10
            )
        }
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")

        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 0)
        XCTAssertEqual(vm.feedPlan.groupedHotels.count, 60)
        XCTAssertEqual(vm.feedPlan.materializedRowCount, HolidaysViewModel.pageSize)
        XCTAssertEqual(vm.loadMoreState.visibleRowCount, HolidaysViewModel.pageSize)
        XCTAssertEqual(vm.loadMoreState.prefetchIDs.count, HolidaysViewModel.prefetchThreshold)

        let firstPageOfferEntries = vm.loadMoreState.entries.filter { entry in
            if case .offer = entry { return true }
            return false
        }
        XCTAssertEqual(firstPageOfferEntries.count, HolidaysViewModel.pageSize)

        vm.loadNextPage()
        await vm.waitForLoadMoreForTesting()
        XCTAssertEqual(vm.feedPlan.materializedRowCount, HolidaysViewModel.pageSize)
        XCTAssertEqual(vm.loadMoreState.visibleRowCount, 50)
        XCTAssertFalse(vm.loadMoreState.isLoadingMore)
        let secondPageOfferEntries = vm.loadMoreState.entries.filter { entry in
            if case .offer = entry { return true }
            return false
        }
        XCTAssertEqual(secondPageOfferEntries.count, 50)

        vm.openSearch()
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 60)
        XCTAssertFalse(vm.searchDiscoveryHub.isEmpty)
        XCTAssertFalse(vm.isBuildingSearchHub)
        XCTAssertFalse(vm.isSearchHubLoading)

        vm.dismissSearch()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 60)
        XCTAssertFalse(vm.searchDiscoveryHub.isEmpty)

        vm.openSearch()
        XCTAssertFalse(vm.isBuildingSearchHub)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 60)
        vm.dismissSearch()

        for code in ["WAW", "KTW", "GDN", "KRK", "WRO"] {
            vm.setLoadedOffersForTesting([makeOffer(id: "\(code):1", origin: code)], originCode: code)
        }
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 0)
        XCTAssertTrue(vm.searchDiscoveryHub.isEmpty)
        XCTAssertLessThanOrEqual(vm.retainedOriginCountForTesting, HolidaysViewModel.maxRetainedOriginsInMemory)
    }

    func testV2ViewModelEndToEndBrowseTermsCalendarAndV1Fallback() async {
        let catalogData = makeSampleCatalogJSON()
        let requestedPaths = LockedList<String>()

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            requestedPaths.append("\(host)\(path)")

            if host == "cdn.test.local" && path == "/manifest.json" {
                let body = """
                {
                  "v": 2,
                  "enabled": true,
                  "disabledMessage": null,
                  "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 550000,
                  "totalHotels": 22000,
                  "activeSources": ["fly.pl", "r.pl", "dreamtours.pl", "wakacje.pl"],
                  "origins": [
                    {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":550000,"hotelCount":22000,"minPricePln":1200,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-06-d1","2027-06-d2","2027-06-d3"]},
                    {"code":"PL15","city":"Cała Polska","name":"Cała Polska","country":"PL","tier":0,"offerCount":510000,"hotelCount":21000,"minPricePln":1250,"browsePath":"v2/browse/PL15.20270501.json","calendarPath":"v2/calendar/PL15.20270501.json","termShards":["2027-06-d1","2027-06-d2"]},
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":40000,"hotelCount":8000,"minPricePln":1400,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-06"]},
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":25000,"hotelCount":6000,"minPricePln":1300,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-06"]},
                    {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"offerCount":15000,"hotelCount":4000,"minPricePln":1350,"browsePath":"v2/browse/PRG.20270501.json","calendarPath":"v2/calendar/PRG.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["ETag": "\"v2m1\""])!, body)
            }

            if host == "cdn.test.local" && path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }

            if host == "cdn.test.local" && path == "/v2/calendar/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","updatedAt":1809129600000,"days":{
                  "2027-06-02":{"count":420,"minPrice":1899,"minAiPrice":2100},
                  "2027-08-15":{"count":610,"minPrice":2299,"minAiPrice":2499}
                }}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }

            if host == "cdn.test.local" && path == "/v2/browse/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","baseDay":"2027-05-01","count":2,
                  "h":[0,1],"or":[0,1],"src":[0,1],"d":[32,45],"ni":[7,7],"b":[0,1],"op":[0,1],
                  "z":[1999,2399],"r":[0,0],
                  "u":["browseTokenABCDEF1234567890","/wakacje/grecja/kreta/creta-maris-102051"],
                  "fl":[0,0],"oc":[1,1],"sc":[900,820],"tc":[10,5],"bm":[1,2],"fm":[0,0],"nm":[2,2],"lm":[0,0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }

            if host == "cdn.test.local" && path == "/v2/terms/ALL/2027-06-d1.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d1","baseDay":"2027-06-01","count":2,
                  "h":[0,1],"or":[0,1],"src":[0,1],"d":[1,1],"ni":[12,13],"b":[0,0],"op":[0,1],
                  "z":[2100,2050],"r":[0,0],
                  "u":["fitTokenABCDEF1234567890","/wakacje/grecja/kreta/overflow-102051"],
                  "fl":[0,0],"oc":[1,1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }

            if host == "cdn.test.local" && path == "/v2/terms/ALL/2027-06-d2.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d2","baseDay":"2027-06-01","count":1,
                  "h":[2],"or":[2],"src":[2],"d":[10],"ni":[3],"b":[0],"op":[1],
                  "z":[1850],"r":[0],"u":["/turcja-antalya/delphin-imperial"],"fl":[0],"oc":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }

            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let may1 = Date(timeIntervalSince1970: 1_809_129_600)
        let vm = makeViewModel(nowProvider: { may1 })
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        XCTAssertTrue(vm.isV2Active)
        XCTAssertTrue(vm.isHolidaysTabEnabled)
        XCTAssertFalse(vm.airportOptions.contains { $0.code == "PL15" })

        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.currentOriginOffers.count, 2)
        XCTAssertEqual(vm.calendarDayCounts?["2027-06-02"], 420)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-06-02"], 1899)
        XCTAssertEqual(vm.calendarDayCounts?["2027-08-15"], 610)

        let jun1Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-01")!
        let jun14Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-14")!
        vm.updateDateRange(DayRange(startOffset: jun1Offset, endOffset: jun14Offset))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        let paths = requestedPaths.values
        XCTAssertTrue(paths.contains("cdn.test.local/v2/terms/ALL/2027-06-d1.20270501.json"))
        XCTAssertTrue(paths.contains("cdn.test.local/v2/terms/ALL/2027-06-d2.20270501.json"))
        XCTAssertEqual(vm.currentOriginOffers.count, 2)
        XCTAssertFalse(vm.currentOriginOffers.contains { $0.hotelName == "Creta Maris" })
        XCTAssertEqual(vm.calendarDayCounts?["2027-08-15"], 610)

        vm.updateDateRange(.defaultOpen)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.currentOriginOffers.count, 2)
        XCTAssertTrue(vm.currentOriginOffers.contains { $0.hotelName == "Creta Maris" })
    }

    func testV2AllAndMultiOriginRouteToTenDayAndParallelMonthlyShards() async {
        let catalogData = makeSampleCatalogJSON()
        let requestedPaths = LockedList<String>()

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            requestedPaths.append(path)

            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 550000, "totalHotels": 22000,
                  "activeSources": ["fly.pl", "r.pl"],
                  "origins": [
                    {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":550000,"hotelCount":22000,"minPricePln":1200,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-06-d1","2027-06-d2"]},
                    {"code":"PL15","city":"Cała Polska","name":"Cała Polska","country":"PL","tier":0,"offerCount":510000,"hotelCount":21000,"minPricePln":1250,"browsePath":"v2/browse/PL15.20270501.json","calendarPath":"v2/calendar/PL15.20270501.json","termShards":["2027-06-d1","2027-06-d2"]},
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":25000,"hotelCount":6000,"minPricePln":1300,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-06"]},
                    {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"offerCount":15000,"hotelCount":4000,"minPricePln":1350,"browsePath":"v2/browse/PRG.20270501.json","calendarPath":"v2/calendar/PRG.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path == "/v2/calendar/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","updatedAt":1809129600000,"days":{"2027-06-05":{"count":300,"minPrice":1999,"minAiPrice":2200}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/calendar/BER.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"BER","updatedAt":1809129600000,"days":{"2027-06-05":{"count":80,"minPrice":1800,"minAiPrice":2000}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/calendar/PRG.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"PRG","updatedAt":1809129600000,"days":{"2027-06-05":{"count":40,"minPrice":1700,"minAiPrice":1950}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/ALL/2027-06-d1.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d1","baseDay":"2027-06-01","count":1,
                  "h":[0],"or":[1],"src":[0],"d":[4],"ni":[7],"b":[0],"op":[0],
                  "z":[2100],"r":[0],"u":["allTokenABCDEF1234567890"],"fl":[0],"oc":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/ALL/2027-06-d2.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d2","baseDay":"2027-06-01","count":0,
                  "h":[],"or":[],"src":[],"d":[],"ni":[],"b":[],"op":[],"z":[],"r":[],"u":[],"fl":[],"oc":[]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/BER/2027-06.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"BER","shardKey":"2027-06","baseDay":"2027-06-01","count":1,
                  "h":[0],"src":[0],"d":[4],"ni":[7],"b":[0],"op":[0],
                  "z":[1800],"r":[0],"u":["berTokenABCDEF1234567890"],"fl":[0],"oc":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/PRG/2027-06.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"PRG","shardKey":"2027-06","baseDay":"2027-06-01","count":1,
                  "h":[2],"src":[2],"d":[4],"ni":[7],"b":[0],"op":[1],
                  "z":[1700],"r":[0],"u":["/turcja-antalya/delphin-imperial"],"fl":[0],"oc":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let may1 = Date(timeIntervalSince1970: 1_809_129_600)
        let vm = makeViewModel(nowProvider: { may1 })
        let jun1Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-01")!
        let jun14Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-14")!
        vm.updateDateRange(DayRange(startOffset: jun1Offset, endOffset: jun14Offset))

        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/ALL/2027-06-d1.20270501.json"))
        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/ALL/2027-06-d2.20270501.json"))
        XCTAssertEqual(vm.currentOriginOffers.map(\.originCode), ["POZ"])
        XCTAssertEqual(vm.calendarDayCounts?["2027-06-05"], 300)

        vm.selectOrigins(["BER", "PRG"])
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/BER/2027-06.20270501.json"))
        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/PRG/2027-06.20270501.json"))
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.originCode)), ["BER", "PRG"])
        XCTAssertEqual(vm.calendarDayCounts?["2027-06-05"], 120)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-06-05"], 1700)
    }

    func testV2Offline404FallsBackCleanlyToLegacyV1() async {
        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "cdn.test.local" {
                return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"v1g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"v1g1","updatedAt":1700000000000,"offers":[
              {"id":"v1:1","h":"Legacy Fallback Hotel","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2199,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/legacy-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertFalse(vm.isV2Active)
        XCTAssertTrue(vm.isHolidaysTabEnabled)

        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.currentOriginOffers.map(\.id), ["v1:1"])
    }

    func testStaleDiskV2ManifestDoesNotResurrectAfterV1Fallback() async {
        let store = makeStore()
        let staleManifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "20270501",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.20270501.json",
            catalogEtag: "\"cat1\"",
            seoSummaryPath: "v2/seo/summary.20270501.json",
            totalOffers: 1000,
            totalHotels: 100,
            activeSources: ["fly.pl"],
            origins: [
                HolidayV2OriginManifestEntry(
                    code: "POZ",
                    city: "Poznań",
                    name: "Poznań",
                    country: "PL",
                    tier: 1,
                    offerCount: 500,
                    hotelCount: 50,
                    minPricePln: 1500,
                    browsePath: "v2/browse/POZ.20270501.json",
                    calendarPath: "v2/calendar/POZ.20270501.json",
                    termShards: ["2027-06"]
                ),
            ]
        )
        await store.diskCache.saveV2Manifest(staleManifest, etag: "\"stale\"", now: Date(timeIntervalSince1970: 1_809_129_600))

        let requestedURLs = LockedList<String>()
        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            requestedURLs.append("\(host)\(path)")
            if host == "cdn.test.local" {
                return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"v1g1","etag":"\\"e1\\"","offerCount":1,"updatedAt":1700000000000},
                  {"code":"WAW","city":"Warszawa","name":"Warszawa","country":"PL","tier":1,"gen":"v1g1","etag":"\\"e2\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let origin = path.hasSuffix("/WAW") ? "WAW" : "POZ"
            let body = """
            {"v":1,"origin":"\(origin)","gen":"v1g1","updatedAt":1700000000000,"offers":[
              {"id":"v1:\(origin)","h":"Legacy \(origin)","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"\(origin)","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2199,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/legacy-1.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertFalse(vm.isV2Active)

        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertFalse(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.map(\.id), ["v1:POZ"])

        vm.selectOrigin("WAW")
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertFalse(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.map(\.id), ["v1:WAW"])
        XCTAssertFalse(requestedURLs.values.contains { $0.hasPrefix("cdn.test.local/v2/") })
    }

    func testColdLaunchWithPersistedDateWindowFallsBackToV1WhenV2TermsFail() async {
        let store = makeStore()
        store.saveDateWindow(HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-14"))
        let catalogData = makeSampleCatalogJSON()

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "cdn.test.local" && path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 500, "totalHotels": 50, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if host == "cdn.test.local" {
                return (HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"v1g1","etag":"\\"e1\\"","offerCount":2,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"v1g1","updatedAt":1700000000000,"offers":[
              {"id":"v1:fit","h":"Fits Range","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2027-06-02","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2199,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/fit-1.html","sh":"wakacje.pl","sc":75.0},
              {"id":"v1:overflow","h":"Overflows Range","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2027-06-12","n":7,"b":"all_inclusive","bd":"All Inclusive","z":1999,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/overflow-2.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()

        XCTAssertFalse(vm.isV2Active)
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.feedPlan.filteredOffers.map(\.id), ["v1:fit"])
    }

    func testPullRefreshOnAllOriginsSurvivesV2ToV1AndV1ToV2Transitions() async {
        let catalogData = makeSampleCatalogJSON()
        let v2Available = LockedList<Bool>()
        v2Available.append(true)

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            let isV2Online = v2Available.values.last ?? true

            if host == "cdn.test.local" {
                guard isV2Online else {
                    return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
                }
                if path == "/manifest.json" {
                    let body = """
                    {
                      "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                      "updatedAt": 1809129600000,
                      "catalogPath": "v2/hotels/catalog.20270501.json",
                      "catalogEtag": "\\"cat1\\"",
                      "seoSummaryPath": "v2/seo/summary.20270501.json",
                      "totalOffers": 500, "totalHotels": 50, "activeSources": ["fly.pl"],
                      "origins": [
                        {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-06-d1"]}
                      ]
                    }
                    """.data(using: .utf8)!
                    return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
                }
                if path == "/v2/hotels/catalog.20270501.json" {
                    return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
                }
                if path == "/v2/calendar/ALL.20270501.json" {
                    let body = """
                    {"v":2,"gen":"20270501","origin":"ALL","updatedAt":1809129600000,"days":{"2027-06-05":{"count":100,"minPrice":1999,"minAiPrice":2100}}}
                    """.data(using: .utf8)!
                    return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
                }
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","baseDay":"2027-05-01","count":1,
                  "h":[0],"or":[1],"src":[0],"d":[35],"ni":[7],"b":[0],"op":[0],
                  "z":[1999],"r":[0],"u":["allPullToken1234567890"],"fl":[0],"oc":[1],"sc":[880],"tc":[5],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }

            if path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"gen":"v1g1","etag":"\\"ea\\"","offerCount":2,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"ALL","gen":"v1g1","updatedAt":1700000000000,"offers":[
              {"id":"v1:waw","h":"Warsaw Legacy","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"WAW","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2199,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/waw-1.html","sh":"wakacje.pl","sc":75.0},
              {"id":"v1:ber","h":"Berlin Legacy","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"BER","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":1999,"im":"https://i.wakacje.pl/no-index/hotel/b-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/ber-2.html","sh":"wakacje.pl","sc":75.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        var currentNow = Date(timeIntervalSince1970: 1_809_129_600)
        let vm = makeViewModel(nowProvider: { currentNow })
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.map(\.originCode), ["POZ"])

        v2Available.append(false)
        currentNow = currentNow.addingTimeInterval(120)
        await vm.refreshByPull()
        await vm.waitForPlanForTesting()
        XCTAssertFalse(vm.isV2Active)
        XCTAssertEqual(Set(vm.currentOriginOffers.map(\.id)), ["v1:waw", "v1:ber"])

        v2Available.append(true)
        currentNow = currentNow.addingTimeInterval(120)
        await vm.refreshByPull()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.map(\.originCode), ["POZ"])
    }

    func testOpenEndedDateWindowInterleavesMultiOriginTermShardsFairly() async throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeSampleCatalogJSON())
        let months = ["2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11"]
        let manifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "20270501",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.20270501.json",
            catalogEtag: "\"cat1\"",
            seoSummaryPath: "v2/seo/summary.20270501.json",
            totalOffers: 1000,
            totalHotels: 100,
            activeSources: ["fly.pl", "r.pl"],
            origins: [
                HolidayV2OriginManifestEntry(
                    code: "BER",
                    city: "Berlin",
                    name: "Berlin",
                    country: "DE",
                    tier: 2,
                    offerCount: 500,
                    hotelCount: 50,
                    minPricePln: 1500,
                    browsePath: "v2/browse/BER.20270501.json",
                    calendarPath: "v2/calendar/BER.20270501.json",
                    termShards: months
                ),
                HolidayV2OriginManifestEntry(
                    code: "PRG",
                    city: "Praga",
                    name: "Praga",
                    country: "CZ",
                    tier: 2,
                    offerCount: 500,
                    hotelCount: 50,
                    minPricePln: 1500,
                    browsePath: "v2/browse/PRG.20270501.json",
                    calendarPath: "v2/calendar/PRG.20270501.json",
                    termShards: months
                ),
            ]
        )

        let requestedPaths = LockedList<String>()
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            requestedPaths.append(path)
            let isPrg = path.contains("/PRG/")
            let origin = isPrg ? "PRG" : "BER"
            let month = path.contains("2027-07") ? "2027-07" : "2027-06"
            let hotelIdx = isPrg ? 2 : 0
            let srcIdx = isPrg ? 2 : 0
            let token = isPrg ? "/turcja-antalya/delphin-imperial" : "openEndedBerToken12345678"
            let body = """
            {"v":2,"gen":"20270501","origin":"\(origin)","shardKey":"\(month)","baseDay":"\(month)-01","count":1,
              "h":[\(hotelIdx)],"src":[\(srcIdx)],"d":[4],"ni":[7],"b":[0],"op":[0],
              "z":[2000],"r":[0],"u":["\(token)"],"fl":[0],"oc":[1]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let cache = HolidayV2ShardCache(diskCache: HolidayDiskCache(directoryURL: tempDir))
        let fullOutcome = await HolidayV2Loader.loadTermsOffers(
            origins: ["BER", "PRG"],
            dateWindow: HolidayDateWindow(fromIso: "2027-06-01", toIso: nil),
            manifest: manifest,
            catalog: catalog,
            client: makeHTTPClient(baseURL: "https://cdn.test.local"),
            cache: cache,
            now: Date(timeIntervalSince1970: 1_809_129_600)
        )

        XCTAssertTrue(fullOutcome.succeeded)
        XCTAssertFalse(fullOutcome.isTruncated)
        XCTAssertEqual(requestedPaths.values.count, 12)
        XCTAssertEqual(Set(fullOutcome.offers.map(\.originCode)), ["BER", "PRG"])

        let cappedPaths = LockedList<String>()
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            cappedPaths.append(path)
            let isPrg = path.contains("/PRG/")
            let origin = isPrg ? "PRG" : "BER"
            let month = path.contains("2027-07") ? "2027-07" : "2027-06"
            let hotelIdx = isPrg ? 2 : 0
            let srcIdx = isPrg ? 2 : 0
            let token = isPrg ? "/turcja-antalya/delphin-imperial" : "openEndedBerToken12345678"
            let body = """
            {"v":2,"gen":"20270501","origin":"\(origin)","shardKey":"\(month)","baseDay":"\(month)-01","count":1,
              "h":[\(hotelIdx)],"src":[\(srcIdx)],"d":[4],"ni":[7],"b":[0],"op":[0],
              "z":[2000],"r":[0],"u":["\(token)"],"fl":[0],"oc":[1],"sc":[800]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let cappedCache = HolidayV2ShardCache(
            diskCache: HolidayDiskCache(directoryURL: tempDir.appendingPathComponent("capped", isDirectory: true))
        )
        let outcome = await HolidayV2Loader.loadTermsOffers(
            origins: ["BER", "PRG"],
            dateWindow: HolidayDateWindow(fromIso: "2027-06-01", toIso: nil),
            maxShards: 4,
            manifest: manifest,
            catalog: catalog,
            client: makeHTTPClient(baseURL: "https://cdn.test.local"),
            cache: cappedCache,
            now: Date(timeIntervalSince1970: 1_809_129_600)
        )

        XCTAssertTrue(outcome.succeeded)
        XCTAssertTrue(outcome.isTruncated)
        let fetched = Set(cappedPaths.values)
        XCTAssertEqual(fetched, [
            "/v2/terms/BER/2027-06.20270501.json",
            "/v2/terms/PRG/2027-06.20270501.json",
            "/v2/terms/BER/2027-07.20270501.json",
            "/v2/terms/PRG/2027-07.20270501.json",
        ])
        XCTAssertEqual(Set(outcome.offers.map(\.originCode)), ["BER", "PRG"])
        XCTAssertEqual(outcome.offers.count, 4)
    }

    func testConfigurableBaseURLAndPathValidation() async {
        XCTAssertEqual(
            APIClient.resolvedHolidaysV2BaseURL(environment: [:], infoDictionary: nil),
            "https://holidays-cdn.panperyskop.app"
        )
        XCTAssertEqual(
            APIClient.resolvedHolidaysV2BaseURL(
                environment: [:],
                infoDictionary: ["HolidaysCDNBaseURL": "https://staging-cdn.panperyskop.app/"]
            ),
            "https://staging-cdn.panperyskop.app"
        )
        XCTAssertEqual(
            APIClient.resolvedHolidaysV2BaseURL(
                environment: ["HOLIDAYS_CDN_BASE_URL": "https://env-cdn.example.com/"],
                infoDictionary: ["HolidaysCDNBaseURL": "https://staging-cdn.panperyskop.app"]
            ),
            "https://env-cdn.example.com"
        )

        let client = makeHTTPClient(baseURL: "https://cdn.test.local")
        do {
            _ = try await APIClient.fetchHolidaysV2Catalog(path: "../etc/passwd", using: client)
            XCTFail("Expected traversal path to throw")
        } catch let error as APIError {
            guard case .invalidResponse = error else {
                XCTFail("Unexpected error: \(error)")
                return
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        do {
            _ = try await APIClient.fetchHolidaysV2TermsShard(
                origin: "ALL",
                key: "2027-06-d9",
                gen: "g1",
                using: client
            )
            XCTFail("Expected invalid decade key to throw")
        } catch let error as APIError {
            guard case .invalidResponse = error else {
                XCTFail("Unexpected error: \(error)")
                return
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testBerAndPrgFallbackToAllBrowseShardAndKeepV2ManifestWithTypedErrors() async {
        let catalogData = makeSampleCatalogJSON()
        let failAll = LockedList<Bool>()
        failAll.append(false)

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            guard host == "cdn.test.local" else {
                return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 900, "totalHotels": 90, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":900,"hotelCount":90,"minPricePln":1400,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-06-d1"]},
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-06"]},
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":250,"hotelCount":25,"minPricePln":1400,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-06"]},
                    {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"offerCount":150,"hotelCount":15,"minPricePln":1450,"browsePath":"v2/browse/PRG.20270501.json","calendarPath":"v2/calendar/PRG.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path.hasPrefix("/v2/calendar/") {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","updatedAt":1809129600000,"days":{"2027-06-05":{"count":10,"minPrice":1900,"minAiPrice":2000}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/POZ.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","baseDay":"2027-05-01","count":1,
                  "h":[0],"src":[0],"d":[35],"ni":[7],"b":[0],"op":[0],
                  "z":[2100],"r":[0],"u":["pozBrowseToken1234567890"],"fl":[0],"oc":[1],"sc":[850],"tc":[4],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/ALL.20270501.json" {
                if failAll.values.last == true {
                    return (HTTPURLResponse(url: request.url!, statusCode: 408, httpVersion: nil, headerFields: nil)!, Data())
                }
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","baseDay":"2027-05-01","count":2,
                  "h":[0,1],"or":[1,2],"src":[0,0],"d":[35,36],"ni":[7,7],"b":[0,0],"op":[0,0],
                  "z":[2100,1890],"r":[0,0],
                  "u":["allPozToken1234567890123","allBerToken1234567890123"],
                  "fl":[0,0],"oc":[1,1],"sc":[850,860],"tc":[4,3],"bm":[1,1],"fm":[0,0],"nm":[2,2],"lm":[0,0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/BER.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/v2/browse/PRG.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 408, httpVersion: nil, headerFields: nil)!, Data())
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.map(\.originCode), ["POZ"])

        vm.selectOrigin("BER")
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.currentOriginOffers.map(\.originCode), ["BER"])

        failAll.append(true)
        vm.selectOrigin("PRG")
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
        XCTAssertEqual(vm.errorMessage, HolidayLoadFailureKind.timeout.polishMessage)
        XCTAssertEqual(HolidayLoadFailureKind.classify(URLError(.timedOut)), .timeout)
        XCTAssertEqual(HolidayLoadFailureKind.classify(URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(HolidayLoadFailureKind.classify(APIError.server(statusCode: 500, message: nil)), .server)
    }

    func testV2OriginBrowseFallbackEvictsLRUAndLastMinuteTargetOnlyForSoleLastMinute() async throws {
        XCTAssertEqual(
            HolidaysViewModel.resolveV2FetchTarget(
                dateWindow: nil,
                tripTypes: [.lastMinute],
                todayIso: "2027-05-01"
            ),
            .lastMinute(HolidayDateWindow(fromIso: "2027-05-01", toIso: "2027-05-31"))
        )
        XCTAssertEqual(
            HolidaysViewModel.resolveV2FetchTarget(
                dateWindow: nil,
                tripTypes: [.lastMinute, .firstMinute],
                todayIso: "2027-05-01"
            ),
            .browse
        )

        let catalogData = makeSampleCatalogJSON()
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 1000, "totalHotels": 100, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"WAW","city":"Warszawa","name":"Warszawa","country":"PL","tier":1,"offerCount":250,"hotelCount":25,"minPricePln":1500,"browsePath":"v2/browse/WAW.20270501.json","calendarPath":"v2/calendar/WAW.20270501.json","termShards":["2027-05","2027-06"]},
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":250,"hotelCount":25,"minPricePln":1500,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-05","2027-06"]},
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":250,"hotelCount":25,"minPricePln":1400,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-05","2027-06"]},
                    {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"offerCount":250,"hotelCount":25,"minPricePln":1450,"browsePath":"v2/browse/PRG.20270501.json","calendarPath":"v2/calendar/PRG.20270501.json","termShards":["2027-05","2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path.hasPrefix("/v2/calendar/") {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","updatedAt":1809129600000,"days":{"2027-05-29":{"count":5,"minPrice":1800,"minAiPrice":1900}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasPrefix("/v2/browse/") {
                let origin = String(path.dropFirst("/v2/browse/".count).prefix(3))
                let body = """
                {"v":2,"gen":"20270501","origin":"\(origin)","baseDay":"2027-05-01","count":1,
                  "h":[0],"src":[0],"d":[28],"ni":[7],"b":[0],"op":[0],
                  "z":[1899],"r":[0],"u":["token\(origin)1234567890123"],"fl":[0],"oc":[1],"sc":[840],"tc":[3],"bm":[1],"fm":[0],"nm":[2],"lm":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/PRG/2027-05.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"PRG","shardKey":"2027-05","baseDay":"2027-05-01","count":1,
                  "h":[0],"src":[0],"d":[28],"ni":[7],"b":[0],"op":[0],
                  "z":[1899],"r":[0],"u":["prgLastMinToken123456789"],"fl":[0],"oc":[1],"sc":[840]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()

        for code in ["WAW", "BER", "PRG"] {
            vm.selectOrigin(code)
            await vm.waitForOriginFetchForTesting()
            await vm.waitForPlanForTesting()
        }
        XCTAssertLessThanOrEqual(
            vm.retainedV2BrowseFallbackCountForTesting,
            HolidaysViewModel.maxRetainedOriginsInMemory
        )
        XCTAssertFalse(vm.currentV2OriginFallbackOffers().isEmpty)

        var lmFilter = vm.filter
        lmFilter.tripTypes = [.lastMinute]
        vm.applyFilterSheet(lmFilter)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        let group = try XCTUnwrap(vm.feedPlan.groupedHotels.first)
        let terms = await vm.loadHotelTerms(for: group)
        XCTAssertEqual(terms.map(\.departureDate), ["2027-05-29"])
    }

    func testV2CalendarMetricsUnfilteredAiOnlyCountryAndDateWindowBranches() async {
        let catalogData = makeSampleCatalogJSON()
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 550000, "totalHotels": 22000, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":550000,"hotelCount":22000,"minPricePln":1200,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-06-d1","2027-06-d2"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path == "/v2/calendar/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","updatedAt":1809129600000,"days":{
                  "2027-04-30":{"count":99,"minPrice":1500,"minAiPrice":1700},
                  "2027-06-02":{"count":420,"minPrice":1899,"minAiPrice":2100},
                  "2027-07-10":{"count":510,"minPrice":2050,"minAiPrice":null},
                  "2027-08-15":{"count":610,"minPrice":2299,"minAiPrice":2499},
                  "2027-09-01":{"count":300,"minPrice":2150,"minAiPrice":null}
                }}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","baseDay":"2027-05-01","count":2,
                  "h":[0,1],"or":[0,1],"src":[0,1],"d":[32,33],"ni":[7,7],"b":[0,1],"op":[0,1],
                  "z":[1999,2399],"r":[0,0],
                  "u":["browseCalToken1234567890","/wakacje/grecja/kreta/creta-maris-102051"],
                  "fl":[0,0],"oc":[1,1],"sc":[900,820],"tc":[10,5],"bm":[1,2],"fm":[0,0],"nm":[2,2],"lm":[0,0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/ALL/2027-06-d1.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d1","baseDay":"2027-06-01","count":1,
                  "h":[0],"or":[0],"src":[0],"d":[1],"ni":[7],"b":[0],"op":[0],
                  "z":[2100],"r":[0],"u":["termsCalToken12345678901"],"fl":[0],"oc":[1]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/ALL/2027-06-d2.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"ALL","shardKey":"2027-06-d2","baseDay":"2027-06-01","count":0,
                  "h":[],"or":[],"src":[],"d":[],"ni":[],"b":[],"op":[],"z":[],"r":[],"u":[],"fl":[],"oc":[]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        var currentNow = Date(timeIntervalSince1970: 1_809_129_600)
        let vm = makeViewModel(nowProvider: { currentNow })
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()

        XCTAssertEqual(vm.calendarDayCounts?["2027-06-02"], 420)
        XCTAssertEqual(vm.calendarDayCounts?["2027-08-15"], 610)
        XCTAssertNil(vm.calendarDayCounts?["2027-04-30"])
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-06-02"], 1899)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-08-15"], 2299)

        var aiOnly = vm.filter
        aiOnly.boards = [.allInclusive]
        vm.applyFilterSheet(aiOnly)
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-06-02"], 2100)
        XCTAssertNil(vm.calendarDayMinPrices?["2027-07-10"])
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-08-15"], 2499)
        XCTAssertNil(vm.calendarDayMinPrices?["2027-04-30"])

        var aiPlus24h = vm.filter
        aiPlus24h.boards = [.allInclusive, .allInclusive24h]
        vm.applyFilterSheet(aiPlus24h)
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-08-15"], 2499)

        var ai24hOnly = vm.filter
        ai24hOnly.boards = [.allInclusive24h]
        vm.applyFilterSheet(ai24hOnly)
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertNil(vm.calendarDayMinPrices)

        var hbOnly = vm.filter
        hbOnly.boards = [.halfBoard]
        vm.applyFilterSheet(hbOnly)
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertNil(vm.calendarDayMinPrices)

        vm.applyFilterSheet(HolidayFilterState())
        await vm.waitForPlanForTesting()
        vm.updateCountries(["Grecja"])
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertNil(vm.calendarDayMinPrices)
        let countryMonths = CalendarMonthGrid.buildMonths(
            offsets: Array(0...120),
            availableDayCounts: vm.calendarDayCounts,
            dayMinPrices: vm.calendarDayMinPrices,
            now: currentNow
        )
        XCTAssertTrue(countryMonths.allSatisfy { $0.totalEvents == nil })

        let jun1Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-01")!
        let jun14Offset = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-14")!
        vm.updateDateRange(DayRange(startOffset: jun1Offset, endOffset: jun14Offset))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertNil(vm.calendarDayMinPrices)

        vm.updateCountries([])
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.calendarDayCounts?["2027-08-15"], 610)
        XCTAssertEqual(vm.calendarDayMinPrices?["2027-08-15"], 2299)

        vm.updateDateRange(.defaultOpen)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        vm.applyFilterSheet(aiOnly)
        await vm.waitForPlanForTesting()
        currentNow = Date(timeIntervalSince1970: 1_818_720_000)
        vm.refreshTodayCache()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.todayIso, "2027-08-20")
        XCTAssertNil(vm.calendarDayCounts)
        XCTAssertNil(vm.calendarDayMinPrices)
    }

    func testColdStartV2CatalogFailureOnBerAndPrgKeepsV2AndRecoversOnPullRefresh() async {
        let catalogData = makeSampleCatalogJSON()
        let catalogStatus = LockedList<Int>()
        catalogStatus.append(500)
        let requestedPaths = LockedList<String>()

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            requestedPaths.append("\(host)\(path)")

            guard host == "cdn.test.local" else {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 400, "totalHotels": 40, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":250,"hotelCount":25,"minPricePln":1400,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-06"]},
                    {"code":"PRG","city":"Praga","name":"Praga","country":"CZ","tier":2,"offerCount":150,"hotelCount":15,"minPricePln":1450,"browsePath":"v2/browse/PRG.20270501.json","calendarPath":"v2/calendar/PRG.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/hotels/catalog.20270501.json" {
                let status = catalogStatus.values.last ?? 200
                guard status == 200 else {
                    return (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data())
                }
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path == "/v2/calendar/BER.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"BER","updatedAt":1809129600000,"days":{"2027-06-05":{"count":20,"minPrice":1800,"minAiPrice":1950}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/BER.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"BER","baseDay":"2027-05-01","count":1,
                  "h":[0],"src":[0],"d":[35],"ni":[7],"b":[0],"op":[0],
                  "z":[1800],"r":[0],"u":["berRecoveredToken1234567"],"fl":[0],"oc":[1],"sc":[860],"tc":[4],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let berVM = makeViewModel(defaultCityId: "berlin")
        XCTAssertEqual(berVM.selectedOriginCodes, ["BER"])
        await berVM.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "berlin", force: true)
        await berVM.loadCurrentOriginIfNeeded()
        await berVM.waitForPlanForTesting()

        XCTAssertTrue(berVM.isV2Active)
        XCTAssertNotNil(berVM.v2Manifest)
        XCTAssertFalse(berVM.shouldShowSkeleton)
        XCTAssertTrue(berVM.currentOriginOffers.isEmpty)
        XCTAssertEqual(berVM.errorMessage, HolidayLoadFailureKind.server.polishMessage)
        XCTAssertFalse(requestedPaths.values.contains { $0.hasPrefix("api.test.local/") })

        catalogStatus.append(200)
        await berVM.refreshByPull()
        await berVM.waitForPlanForTesting()

        XCTAssertTrue(berVM.isV2Active)
        XCTAssertNil(berVM.errorMessage)
        XCTAssertEqual(berVM.currentOriginOffers.map(\.originCode), ["BER"])

        catalogStatus.append(408)
        let prgVM = makeViewModel(defaultCityId: "praga")
        XCTAssertEqual(prgVM.selectedOriginCodes, ["PRG"])
        await prgVM.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "praga", force: true)
        await prgVM.loadCurrentOriginIfNeeded()
        await prgVM.waitForPlanForTesting()

        XCTAssertTrue(prgVM.isV2Active)
        XCTAssertNotNil(prgVM.v2Manifest)
        XCTAssertEqual(prgVM.errorMessage, HolidayLoadFailureKind.timeout.polishMessage)
        XCTAssertFalse(requestedPaths.values.contains { $0.hasPrefix("api.test.local/") })
    }
}
