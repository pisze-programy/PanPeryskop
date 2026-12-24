import Foundation
import XCTest
@testable import PanPeryskop

private final class ParityLockedList<Element: Sendable>: @unchecked Sendable {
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

private final class ParityLockedGate: @unchecked Sendable {
    private let lock = NSLock()
    private let semaphore = DispatchSemaphore(value: 0)
    private var entered = false
    private var released = false

    func enterAndWait(timeout: DispatchTime) {
        lock.lock()
        entered = true
        let alreadyReleased = released
        lock.unlock()
        guard !alreadyReleased else { return }
        _ = semaphore.wait(timeout: timeout)
    }

    func release() {
        lock.lock()
        guard !released else {
            lock.unlock()
            return
        }
        released = true
        lock.unlock()
        semaphore.signal()
    }

    var isEntered: Bool {
        lock.lock()
        defer { lock.unlock() }
        return entered
    }
}

@MainActor
final class HolidaysV2ParityTests: XCTestCase {
    private nonisolated(unsafe) var tempDir: URL!
    private nonisolated(unsafe) var defaultsSuiteName: String!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("HolidaysV2ParityTests-\(UUID().uuidString)", isDirectory: true)
        defaultsSuiteName = "HolidaysV2ParityTests.\(UUID().uuidString)"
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

    private func makeStore(maxCacheBytes: Int = HolidayDiskCache.defaultMaxBytes) -> HolidayStore {
        HolidayStore(
            directoryURL: tempDir,
            defaultsSuiteName: defaultsSuiteName,
            maxCacheBytes: maxCacheBytes
        )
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
            analytics: .live
        )
    }

    private func makeWave1CatalogData() -> Data {
        """
        {
          "v": 2,
          "gen": "20270501",
          "updatedAt": 1809129600000,
          "countries": ["Maroko", "Egipt", "Malta", "Grecja"],
          "regions": ["Wycieczka objazdowa", "Marsa Alam", "St Julians", "Kreta"],
          "operators": ["Rainbow", "Itaka", "Coral Travel"],
          "boards": ["AI", "HB", "BB", "FB", "RO", "UAI", "PROG"],
          "origins": ["WAW", "POZ", "BER", "PRG"],
          "sources": ["fly.pl", "dreamtours.pl", "r.pl", "wakacje.pl", "urlop.pl", "tui.pl"],
          "hotels": [
            ["r.pl:tour-1", "Cesarskie Miasta", 0, 0, 4, 450, 120, "https://grafiki.r.pl/img/maroko.jpg", "", 1024],
            ["giata:1335", "Hilton Nubian", 1, 1, 5, 480, 410, "https://cdn-1.fly.pl/img/hilton.jpg", "egipt,marsa-alam/hilton-nubian", 4],
            ["giata:648529", "The District", 2, 2, 4, 440, 220, "https://cdn.dreamtours.pl/img/district.jpg", "", 8],
            ["fly.pl:crete-9", "Creta Blue", 3, 3, 5, 470, 300, "https://cdn-2.fly.pl/img/crete.jpg", "grecja,kreta/creta-blue", 0]
          ]
        }
        """.data(using: .utf8)!
    }

    func testGoldenWave1V2TermsAndBrowseWireParity() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())
        XCTAssertEqual(catalog.boards, ["AI", "HB", "BB", "FB", "RO", "UAI", "PROG"])

        let termsJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "ALL",
          "shardKey": "2027-07-d1",
          "baseDay": "2027-07-01",
          "count": 8,
          "h":   [0, 1, 2, 3, 0, 0, 0, 0],
          "or":  [0, 1, 0, 2, 0, 0, 0, 0],
          "src": [2, 0, 1, 0, 0, 0, 0, 0],
          "d":   [4, 7, 7, 9, -31, 451, 5, 5],
          "ni":  [7, 7, 7, 10, 7, 7, 0, 61],
          "b":   [6, 0, 2, 5, 0, 0, 0, 0],
          "op":  [0, 1, 2, 1, 0, 0, 0, 0],
          "z":   [2899, 2500, 1999, 3100, 1500, 1500, 1500, 1500],
          "r":   [0, 3300, 2400, 0, 0, 0, 0, 0],
          "u":   [
            "/maroko-objazd/cesarskie-miasta?unikalnyKluczOferty=TOKEN%3AHILTON_1335",
            "flyValidTokenABCDEF123456",
            "/wakacje/malta,st-julians,the-district/648529?departureAirports=WAW&dateF=2027-07-08&dateT=2027-07-15&duration=7&board=BB&TO=TOPT&offerId=m%3A991",
            "flyUltraTokenABCDEF123456",
            "flyLowDayTokenABCDEF12345",
            "flyHighDayTokenABCDEF1234",
            "flyZeroNightsTokenABCDEF1",
            "flyTooManyNightsTokenABCD"
          ],
          "fl":  [64, 1, 18, 0, 0, 0, 0, 0],
          "oc":  [1, 3, 2, 1, 1, 1, 1, 1],
          "sc":  [743, 895, 612, 0, 500, 500, 500, 500],
          "mp":  [0, 0, 2350, 0, 0, 0, 0, 0]
        }
        """.data(using: .utf8)!

        let termsShard = try JSONDecoder().decode(HolidayV2TermsShard.self, from: termsJSON)
        let decodedTerms = HolidayV2ShardDecoder.decode(termsShard: termsShard, catalog: catalog)

        XCTAssertEqual(decodedTerms.count, 4)

        let progFirstMinute = decodedTerms[0]
        XCTAssertEqual(progFirstMinute.boardGroup, .prog)
        XCTAssertTrue(HolidayBoardFilter.program.matches(progFirstMinute))
        XCTAssertTrue(progFirstMinute.signalFlags.contains(.firstMinute))
        XCTAssertTrue(progFirstMinute.tagFlags.contains(.firstMinute))
        XCTAssertTrue(HolidayFiltering.matchesTripType(progFirstMinute, type: .firstMinute))
        XCTAssertEqual(progFirstMinute.score, 74.3, accuracy: 0.001)
        XCTAssertNil(progFirstMinute.operatorCount)
        XCTAssertNil(progFirstMinute.maxOperatorPricePLN)
        XCTAssertEqual(
            progFirstMinute.offerURL.absoluteString,
            "https://r.pl/maroko-objazd/cesarskie-miasta?unikalnyKluczOferty=TOKEN%3AHILTON_1335"
        )

        let promoNoMp = decodedTerms[1]
        XCTAssertEqual(promoNoMp.operatorCount, 3)
        XCTAssertEqual(promoNoMp.referencePricePLN, 3300)
        XCTAssertEqual(promoNoMp.discountSource, "op")
        XCTAssertNil(promoNoMp.maxOperatorPricePLN)
        XCTAssertNil(promoNoMp.operatorSpreadSavingsPLN)
        XCTAssertEqual(promoNoMp.score, 89.5, accuracy: 0.001)

        let withExplicitMp = decodedTerms[2]
        XCTAssertEqual(withExplicitMp.operatorCount, 2)
        XCTAssertEqual(withExplicitMp.referencePricePLN, 2400)
        XCTAssertEqual(withExplicitMp.discountSource, "hist")
        XCTAssertEqual(withExplicitMp.maxOperatorPricePLN, 2350)
        XCTAssertEqual(withExplicitMp.operatorSpreadSavingsPLN, 351)
        XCTAssertEqual(withExplicitMp.score, 61.2, accuracy: 0.001)
        XCTAssertTrue(withExplicitMp.offerURL.absoluteString.contains("offerId=m%3A991"))

        let zeroScoreRow = decodedTerms[3]
        XCTAssertEqual(zeroScoreRow.score, 0.0, accuracy: 0.001)
        XCTAssertNil(zeroScoreRow.operatorCount)

        let browseJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "ALL",
          "baseDay": "2027-05-01",
          "count": 2,
          "h":   [2, 1],
          "or":  [0, 1],
          "src": [1, 0],
          "d":   [40, 20],
          "ni":  [3, 7],
          "b":   [2, 0],
          "op":  [1, 1],
          "z":   [1299, 2599],
          "r":   [0, 3200],
          "u":   [
            "/wakacje/malta,st-julians,the-district/648529?departureAirports=WAW&dateF=2027-06-10&dateT=2027-06-13&duration=3&board=BB&TO=TOPT&offerId=b-1",
            "hiltonBrowseToken12345678"
          ],
          "fl":  [0, 2],
          "oc":  [1, 2],
          "sc":  [725, 910],
          "mp":  [0, 2999],
          "tc":  [12, 1],
          "bm":  [5, 33],
          "fm":  [65, 2],
          "nm":  [3, 2],
          "lm":  [1, 0]
        }
        """.data(using: .utf8)!

        let browseShard = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: browseJSON)
        let decodedBrowse = HolidayV2ShardDecoder.decode(browseShard: browseShard, catalog: catalog)

        XCTAssertEqual(decodedBrowse.count, 2)
        let cheapestBrowse = decodedBrowse[0]
        XCTAssertEqual(cheapestBrowse.pricePerPerson, 1299)
        XCTAssertEqual(cheapestBrowse.boardGroup, .bb)
        XCTAssertEqual(cheapestBrowse.nights, 3)
        XCTAssertEqual(cheapestBrowse.score, 72.5, accuracy: 0.001)
        XCTAssertEqual(cheapestBrowse.browseCapabilities?.termCount, 12)
        XCTAssertTrue(HolidayBoardFilter.allInclusive.matches(cheapestBrowse))
        XCTAssertFalse(HolidayBoardFilter.program.matches(cheapestBrowse))
        XCTAssertTrue(HolidayNightsBucket.week.matches(cheapestBrowse))
        XCTAssertFalse(HolidayNightsBucket.longStay.matches(cheapestBrowse))
        XCTAssertTrue(HolidayFiltering.matchesTripType(cheapestBrowse, type: .firstMinute))
        XCTAssertTrue(HolidayFiltering.matchesTripType(cheapestBrowse, type: .deals))
        XCTAssertTrue(HolidayFiltering.matchesTripType(cheapestBrowse, type: .lastMinute))

        let browseGroup = HolidayHotelGroup.group([cheapestBrowse]).first!
        XCTAssertEqual(browseGroup.totalTermsCount, 12)
        XCTAssertTrue(browseGroup.needsLazyTermsFetch)
        let presentation = HolidayRowPresentation.make(
            for: browseGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: true,
            originCityByCode: ["WAW": "Warszawa"],
            region: .europePoland
        )
        XCTAssertEqual(presentation.overflowTermsCount, 11)
        XCTAssertEqual(presentation.moreTermsLabel, "+11 więcej")

        let singleTermGroup = HolidayHotelGroup.group([decodedBrowse[1]]).first!
        XCTAssertEqual(singleTermGroup.totalTermsCount, 1)
        XCTAssertFalse(singleTermGroup.needsLazyTermsFetch)
        let singlePresentation = HolidayRowPresentation.make(
            for: singleTermGroup,
            todayIso: "2027-05-01",
            referenceYear: 2027,
            showsOriginTag: false,
            originCityByCode: [:],
            region: .europePoland
        )
        XCTAssertEqual(singlePresentation.overflowTermsCount, 0)
        XCTAssertNil(singlePresentation.moreTermsLabel)
    }

    func testHolidayURLValidatorWave1WhitelistAndTwoPassTesterBlocking() {
        let allowed = [
            "https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=TOKEN_HILTON_1335",
            "https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=TOKEN%3A1335",
            "https://www.r.pl/egipt/hotel?unikalnyKluczOferty=A.B_C-1:2",
            "https://dreamtours.pl/wakacje/malta,st-julians/648529?departureAirports=WAW&dateF=2027-07-08&dateT=2027-07-15&duration=7&board=AI&TO=TOPT&offerId=m%3A991",
            "https://dreamtours.pl/wakacje/egipt/100?duration=60&TO=AB_12",
            "https://fly.pl/wycieczka/egipt,hurghada/my-tester/abcDEF1234567890/",
        ]
        for raw in allowed {
            XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(raw), "Expected allowed: \(raw)")
        }

        let blocked = [
            "https://fly.pl/wycieczka/%74ester/4/offer/abcDEF1234567890/",
            "https://fly.pl/wycieczka/%2574ester/4/offer/abcDEF1234567890/",
            "https://fly.pl/wycieczka%2ftester%2foffer/abcDEF1234567890/",
            "https://r.pl/%74ester/hilton?unikalnyKluczOferty=TOKEN_1",
            "https://r.pl/marsa-alam/hilton?toString=1",
            "https://r.pl/marsa-alam/hilton?unikalnyKluczOferty=A&unikalnyKluczOferty=B",
            "https://r.pl/marsa-alam/hilton?unikalnyKluczOferty=A%253AB",
            "https://r.pl/marsa-alam/hilton?unikalnyKluczOferty=A%ZZ",
            "https://r.pl/marsa-alam/hilton?unikalnyKluczOferty=A#frag",
            "https://r.pl/marsa-alam/hilton?",
            "https://dreamtours.pl/wakacje/malta/648529?toString=1",
            "https://dreamtours.pl/wakacje/malta/648529?duration=0",
            "https://dreamtours.pl/wakacje/malta/648529?duration=07",
            "https://dreamtours.pl/wakacje/malta/648529?duration=61",
            "https://dreamtours.pl/wakacje/malta/648529?departureAirports=waw",
            "https://dreamtours.pl/wakacje/malta/648529?offerId=m-1#top",
            "https://fly.pl/wycieczka/egipt/sunrise/abcDEF1234567890/?unikalnyKluczOferty=1",
            "https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-1.html?offerId=1",
            "https://urlop.pl/wakacje/egipt/hotel/ftr-1?board=AI",
            "https://www.tui.pl/wypoczynek/egipt/hotel/OfferCodeWS/ABC12345678901234?TO=TUI",
        ]
        for raw in blocked {
            XCTAssertNil(HolidayURLValidator.validatedOfferURL(raw), "Expected blocked: \(raw)")
        }

        XCTAssertNotNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 2,
                hotelSlug: "",
                token: "/marsa-alam/hilton?unikalnyKluczOferty=KEY%3A42"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 2,
                hotelSlug: "",
                token: "/%74ester/hilton?unikalnyKluczOferty=KEY%3A42"
            )
        )
        XCTAssertNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 2,
                hotelSlug: "",
                token: "/marsa-alam/hilton?toString=1"
            )
        )
    }

    func testAllowedWebDomainsHardBlocksFbsmasterAndTesterURLs() {
        XCTAssertTrue(AllowedWebDomains.isBlocked("fbsmaster.fly.pl"))
        XCTAssertTrue(AllowedWebDomains.isBlocked("SUB.FBSMASTER.FLY.PL"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("fbsmaster.fly.pl"))

        let blockedHostURL = URL(string: "https://fbsmaster.fly.pl/tester/4/offer/TOPT/2/0/abc")!
        let encodedTesterURL = URL(string: "https://fly.pl/%74ester/4/offer/TOPT/2/0/abc")!
        let normalOfferURL = URL(string: "https://fly.pl/wycieczka/egipt/sunrise/abc1234567890123/")!
        let mailtoURL = URL(string: "mailto:support@panperyskop.app")!

        XCTAssertTrue(AllowedWebDomains.isHardBlockedURL(blockedHostURL))
        XCTAssertTrue(AllowedWebDomains.isHardBlockedURL(encodedTesterURL))
        XCTAssertFalse(AllowedWebDomains.isHardBlockedURL(normalOfferURL))
        XCTAssertFalse(AllowedWebDomains.isHardBlockedURL(mailtoURL))

        XCTAssertFalse(ExternalSchemePolicy.canOpen(blockedHostURL, isUserLinkTap: false))
        XCTAssertFalse(ExternalSchemePolicy.canOpen(blockedHostURL, isUserLinkTap: true))
        XCTAssertFalse(ExternalSchemePolicy.canOpen(encodedTesterURL, isUserLinkTap: true))
        XCTAssertTrue(ExternalSchemePolicy.canOpen(normalOfferURL, isUserLinkTap: true))
        XCTAssertTrue(ExternalSchemePolicy.canOpen(mailtoURL, isUserLinkTap: true))
    }

    func testDiskCachePinsManifestAndActiveCatalogAndCompressesWithLZFSE() async throws {
        let baseDate = Date(timeIntervalSince1970: 1_809_129_600)
        let manifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "gen2",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.gen2.json",
            catalogEtag: "\"cat2\"",
            seoSummaryPath: "v2/seo/summary.gen2.json",
            totalOffers: 1000,
            totalHotels: 100,
            activeSources: ["fly.pl"],
            origins: []
        )

        let rawCatalog = Data(String(repeating: "{\"hotel\":\"Sunrise Resort\",\"country\":\"Egipt\"},", count: 80).utf8)
        let compressedCatalogSize = HolidayDiskCache.compressPayload(rawCatalog).count
        XCTAssertLessThan(compressedCatalogSize, rawCatalog.count)

        let cacheDir = tempDir.appendingPathComponent("pin-lzfse", isDirectory: true)
        let cache = HolidayDiskCache(
            directoryURL: cacheDir,
            maxBytes: compressedCatalogSize + 256,
            ttlSeconds: HolidayDiskCache.defaultTTLSeconds
        )

        await cache.saveV2Manifest(manifest, etag: "\"m2\"", now: baseDate)
        await cache.saveV2Payload(rawCatalog, key: "catalog_gen1", now: baseDate.addingTimeInterval(1))
        await cache.saveV2Payload(rawCatalog, key: "catalog_gen2", now: baseDate.addingTimeInterval(2))

        for index in 0..<4 {
            let uniqueShard = Data((String(repeating: "shard-\(index)-", count: 200) + UUID().uuidString).utf8)
            await cache.saveV2Payload(
                uniqueShard,
                key: "terms_ALL_2027-0\(index + 1)_gen2",
                now: baseDate.addingTimeInterval(Double(10 + index))
            )
        }

        let files = await cache.cachedFileNames()
        XCTAssertTrue(files.contains(HolidayDiskCache.v2ManifestFileName))
        XCTAssertTrue(files.contains("v2_catalog_gen2.json"))
        XCTAssertFalse(files.contains("v2_catalog_gen1.json"))

        let manifestOnDisk = try Data(contentsOf: cacheDir.appendingPathComponent(HolidayDiskCache.v2ManifestFileName))
        XCTAssertTrue(manifestOnDisk.starts(with: HolidayDiskCache.lzfseMagic))

        let reloadedManifest = await cache.loadV2Manifest(now: baseDate.addingTimeInterval(30))
        XCTAssertEqual(reloadedManifest?.manifest.gen, "gen2")
        let reloadedCatalog = await cache.loadV2Payload(key: "catalog_gen2", now: baseDate.addingTimeInterval(30))
        XCTAssertEqual(reloadedCatalog, rawCatalog)

        let legacyPayload = Data("{\"v\":2,\"legacy\":true}".utf8)
        let legacyURL = cacheDir.appendingPathComponent(HolidayDiskCache.v2PayloadFileName(for: "legacy_uncompressed"))
        try legacyPayload.write(to: legacyURL)
        let readLegacy = await cache.loadV2Payload(key: "legacy_uncompressed", now: baseDate.addingTimeInterval(30))
        XCTAssertEqual(readLegacy, legacyPayload)
    }

    func testHolidayStoreClearsExpiredMultiDayRangeOnEndDay() {
        let store = makeStore()
        let multiDay = HolidayDateWindow(fromIso: "2027-01-01", toIso: "2027-01-10")
        store.saveDateWindow(multiDay)

        XCTAssertEqual(
            store.loadDateWindow(todayIso: "2027-01-09"),
            HolidayDateWindow(fromIso: "2027-01-09", toIso: "2027-01-10")
        )
        XCTAssertNil(store.loadDateWindow(todayIso: "2027-01-10"))
        XCTAssertNil(store.loadDateWindow(todayIso: "2027-01-05"))

        let singleDay = HolidayDateWindow(fromIso: "2027-01-10", toIso: "2027-01-10")
        store.saveDateWindow(singleDay)
        XCTAssertEqual(store.loadDateWindow(todayIso: "2027-01-10"), singleDay)
        XCTAssertNil(store.loadDateWindow(todayIso: "2027-01-11"))
    }

    func testPL15AndLegacyPolandPresetUserDefaultsMigrateToAll() {
        let store = makeStore()
        let defaults = UserDefaults(suiteName: defaultsSuiteName)!

        defaults.set("PL15", forKey: HolidayStore.originPrefsKey)
        XCTAssertEqual(store.loadSavedOriginCodes(), [])
        XCTAssertEqual(defaults.string(forKey: HolidayStore.originPrefsKey), HolidayCatalog.allOriginCode)
        XCTAssertEqual(defaults.array(forKey: HolidayStore.originsPrefsKey) as? [String], [])

        defaults.set(["PL15"], forKey: HolidayStore.originsPrefsKey)
        defaults.set("PL15", forKey: HolidayStore.originPrefsKey)
        XCTAssertEqual(store.loadSavedOriginCodes(), [])
        XCTAssertEqual(defaults.string(forKey: HolidayStore.originPrefsKey), HolidayCatalog.allOriginCode)
        XCTAssertEqual(defaults.array(forKey: HolidayStore.originsPrefsKey) as? [String], [])

        let legacyPolandCodes = HolidayCatalog.defaultAirports
            .filter { $0.country == "PL" }
            .map(\.code)
            .sorted()
        XCTAssertEqual(legacyPolandCodes.count, 15)
        defaults.set(legacyPolandCodes, forKey: HolidayStore.originsPrefsKey)
        XCTAssertEqual(store.loadSavedOriginCodes(), [])
        XCTAssertEqual(defaults.array(forKey: HolidayStore.originsPrefsKey) as? [String], [])
        XCTAssertEqual(defaults.string(forKey: HolidayStore.originPrefsKey), HolidayCatalog.allOriginCode)

        defaults.set(["BER", "PRG"], forKey: HolidayStore.originsPrefsKey)
        XCTAssertEqual(store.loadSavedOriginCodes(), ["BER", "PRG"])

        store.saveOriginCode("PL15")
        XCTAssertEqual(store.loadSavedOriginCodes(), [])
        XCTAssertEqual(defaults.string(forKey: HolidayStore.originPrefsKey), HolidayCatalog.allOriginCode)

        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        vm.selectOrigin("PL15")
        XCTAssertEqual(vm.selectedOriginCodes, [])
        XCTAssertEqual(vm.effectiveV2OriginCodes, ["ALL"])
        XCTAssertEqual(vm.selectedOriginCityLabel, "Wszystkie")
    }

    func testLoadNextPageRacePreservesExpandedVisibleRowsAcrossDetachedPlan() async {
        let vm = makeViewModel(defaultCityId: "poznan")
        let offers: [HolidayOffer] = (0..<60).map { index in
            HolidayOffer(
                id: "race:\(index)",
                hotelName: "Hotel Race \(index)",
                country: "Egipt",
                region: "Hurghada",
                operatorName: "Itaka",
                stars: 5,
                originCode: "POZ",
                departureDate: "2027-06-05",
                nights: 7,
                boardGroup: .allInclusive,
                boardDescription: "All Inclusive",
                pricePerPerson: 2000 + index * 10,
                imageURL: URL(string: "https://cdn-1.fly.pl/img/hotel.jpg")!,
                offerURL: URL(string: "https://fly.pl/wycieczka/egipt,hurghada/hotel/token123456789012/")!,
                sourceHost: "fly.pl",
                score: 80.0
            )
        }
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        XCTAssertEqual(vm.feedPlan.materializedRowCount, 25)
        XCTAssertTrue(vm.loadMoreState.hasMore)

        vm.schedulePlanRebuild()
        vm.loadNextPage()

        await vm.waitForPlanForTesting()
        await vm.waitForLoadMoreForTesting()
        XCTAssertEqual(vm.loadMoreState.visibleRowCount, 50)
        XCTAssertFalse(vm.loadMoreState.isLoadingMore)
        XCTAssertTrue(vm.loadMoreState.hasMore)
        let offerEntries = vm.loadMoreState.entries.filter { entry in
            if case .offer = entry { return true }
            return false
        }
        XCTAssertEqual(offerEntries.count, 50)
    }

    func testLastMinuteRoutingLazyHotelTermsPartialFailureAndEmptyShelves() async {
        let catalogData = makeWave1CatalogData()
        let requestedPaths = ParityLockedList<String>()
        let shouldFailSecondTermShard = ParityLockedList<Bool>()
        shouldFailSecondTermShard.append(false)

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
                  "totalOffers": 5000, "totalHotels": 400, "activeSources": ["fly.pl", "dreamtours.pl"],
                  "origins": [
                    {"code":"ALL","city":"Wszystkie","name":"Wszystkie","country":"ALL","tier":0,"offerCount":5000,"hotelCount":400,"minPricePln":1200,"browsePath":"v2/browse/ALL.20270501.json","calendarPath":"v2/calendar/ALL.20270501.json","termShards":["2027-05-d1","2027-05-d2","2027-05-d3","2027-06-d1","2027-07-d1"]},
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":1000,"hotelCount":200,"minPricePln":1200,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-05","2027-06","2027-07"]}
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
                {"v":2,"gen":"20270501","origin":"POZ","updatedAt":1809129600000,"days":{"2027-05-29":{"count":5,"minPrice":1500,"minAiPrice":1500}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/POZ.20270501.json" || path == "/v2/browse/ALL.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","baseDay":"2027-05-01","count":3,
                  "h":[1,2,3],"src":[0,1,0],"d":[28,40,45],"ni":[7,7,7],"b":[0,2,0],"op":[1,2,1],
                  "z":[1899,1499,2299],"r":[0,0,0],
                  "u":["hiltonBrowseToken12345678","/wakacje/malta/648529?departureAirports=POZ&dateF=2027-06-10&dateT=2027-06-17&duration=7&board=BB&TO=TOPT&offerId=dt-1","creteBrowseToken123456789"],
                  "fl":[0,0,0],"oc":[1,1,1],"sc":[880,760,820],"tc":[5,1,1],"bm":[1,4,1],"fm":[0,0,0],"nm":[2,2,2],"lm":[1,0,0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/POZ/2027-05.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-05","baseDay":"2027-05-01","count":2,
                  "h":[1,1],"src":[0,0],"d":[27,28],"ni":[7,7],"b":[0,0],"op":[1,1],
                  "z":[1899,1999],"r":[0,0],
                  "u":["hiltonMay28Token123456789","hiltonMay29Token123456789"],
                  "fl":[0,0],"oc":[1,1],"sc":[880,860]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/POZ/2027-06.20270501.json" {
                if shouldFailSecondTermShard.values.last == true {
                    return (HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
                }
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-06","baseDay":"2027-06-01","count":1,
                  "h":[1],"src":[0],"d":[14],"ni":[7],"b":[0],"op":[1],
                  "z":[2199],"r":[0],"u":["hiltonJun15Token123456789"],"fl":[0],"oc":[1],"sc":[850]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/terms/POZ/2027-07.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-07","baseDay":"2027-07-01","count":0,
                  "h":[],"src":[],"d":[],"ni":[],"b":[],"op":[],"z":[],"r":[],"u":[],"fl":[],"oc":[],"sc":[]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let may1 = Date(timeIntervalSince1970: 1_809_129_600)
        let vm = makeViewModel(nowProvider: { may1 }, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.currentOriginOffers.count, 3)

        let hiltonGroup = vm.feedPlan.groupedHotels.first { $0.primaryOffer.hotelName == "Hilton Nubian" }!
        XCTAssertTrue(hiltonGroup.needsLazyTermsFetch)
        let lazyTerms = await vm.loadHotelTerms(for: hiltonGroup)
        XCTAssertEqual(lazyTerms.count, 3)

        var lastMinuteFilter = vm.filter
        lastMinuteFilter.tripTypes.insert(.lastMinute)
        vm.applyFilterSheet(lastMinuteFilter)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.filter.dateWindow)
        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/POZ/2027-05.20270501.json"))
        XCTAssertEqual(vm.feedPlan.filteredOffers.count, 2)
        XCTAssertTrue(vm.feedPlan.filteredOffers.contains { $0.departureDate == "2027-05-29" })

        lastMinuteFilter.tripTypes.remove(.lastMinute)
        vm.applyFilterSheet(lastMinuteFilter)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        let jul1 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-07-01")!
        let jul5 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-07-05")!
        vm.updateDateRange(DayRange(startOffset: jul1, endOffset: jul5))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.feedPlan.filteredOffers.isEmpty)
        XCTAssertFalse(vm.feedPlan.emptyFallbackShelves.isEmpty)

        shouldFailSecondTermShard.append(true)
        await vm.shardCacheForTesting.clearMemory()
        try? FileManager.default.removeItem(
            at: tempDir.appendingPathComponent("v2_terms_POZ_2027-06_20270501.json")
        )
        let may25 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-05-25")!
        let jun20 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-20")!
        vm.updateDateRange(DayRange(startOffset: may25, endOffset: jun20))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.loadedV2SelectionSignatureForTesting)
        XCTAssertEqual(vm.currentOriginOffers.count, 2)
    }

    func testV2ToV1FallbackClearsStaleV2ManifestAndChecksV1DiskCache() async {
        let store = makeStore()
        let v1Manifest = HolidayManifest(
            v: 1,
            enabled: true,
            disabledMessage: nil,
            updatedAt: 1_809_129_600_000,
            origins: [
                HolidayOriginMeta(
                    code: "POZ",
                    city: "Poznań",
                    name: "Poznań",
                    country: "PL",
                    tier: 1,
                    gen: "v1disk",
                    etag: "\"ev1\"",
                    offerCount: 1,
                    updatedAt: 1_809_129_600_000
                ),
            ]
        )
        let cachedOffer = HolidayOffer(
            id: "v1disk:1",
            hotelName: "Disk Cached V1 Hotel",
            country: "Egipt",
            region: "Hurghada",
            operatorName: "Itaka",
            stars: 5,
            originCode: "POZ",
            departureDate: "2027-06-10",
            nights: 7,
            boardGroup: .allInclusive,
            boardDescription: "All Inclusive",
            pricePerPerson: 2050,
            imageURL: URL(string: "https://i.wakacje.pl/no-index/hotel/a-570-428.jpg")!,
            offerURL: URL(string: "https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/disk-1.html")!,
            sourceHost: "wakacje.pl",
            score: 80.0
        )
        let now = Date(timeIntervalSince1970: 1_809_129_600)
        await store.saveManifest(v1Manifest, etag: "\"mv1\"", now: now)
        await store.saveSnapshot(
            HolidayOriginSnapshot(origin: "POZ", gen: "v1disk", updatedAt: 1_809_129_600_000, offers: [cachedOffer]),
            originCode: "POZ",
            etag: "\"ev1\"",
            now: now
        )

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
            if host == "cdn.test.local" {
                return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
            }
            if path == "/holidays/manifest" {
                return (HTTPURLResponse(url: request.url!, statusCode: 304, httpVersion: nil, headerFields: ["ETag": "\"mv1\""])!, Data())
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
        }

        let vm = makeViewModel(store: store, nowProvider: { now }, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertTrue(vm.isV2Active)

        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()

        XCTAssertFalse(vm.isV2Active)
        XCTAssertEqual(vm.manifest?.v, 1)
        XCTAssertEqual(vm.currentOriginOffers.map(\.id), ["v1disk:1"])
    }

    func testColumnarPreFilterRowCapExoticCountriesAndAsyncFilterCount() async throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())
        let termsJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "ALL", "shardKey": "2027-07-d1", "baseDay": "2027-07-01",
          "count": 4,
          "h": [1, 1, 2, 3],
          "or": [0, 1, 0, 2],
          "src": [0, 0, 1, 0],
          "d": [1, 2, 3, 4],
          "ni": [7, 14, 7, 7],
          "b": [0, 0, 2, 0],
          "op": [1, 1, 2, 1],
          "z": [2000, 2100, 1800, 2300],
          "r": [0, 0, 0, 0],
          "u": [
            "tokenOneABCDEF1234567890",
            "tokenTwoABCDEF1234567890",
            "/wakacje/malta/648529?departureAirports=WAW&dateF=2027-07-04&dateT=2027-07-11&duration=7&board=BB&TO=TOPT&offerId=o-1",
            "tokenFourABCDEF123456789"
          ],
          "fl": [0, 0, 0, 0],
          "oc": [1, 1, 1, 1],
          "sc": [800, 810, 750, 820]
        }
        """.data(using: .utf8)!
        let shard = try JSONDecoder().decode(HolidayV2TermsShard.self, from: termsJSON)

        let filter = HolidayV2DecodeFilter(
            dateWindow: HolidayDateWindow(fromIso: "2027-07-01", toIso: "2027-07-12"),
            matchReturnDate: true,
            allowedOrigins: ["WAW"],
            allowedHotelIndices: nil,
            maxRows: 1
        )
        let prefiltered = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog, filter: filter)
        XCTAssertEqual(prefiltered.count, 1)
        XCTAssertEqual(prefiltered[0].originCode, "WAW")
        XCTAssertEqual(prefiltered[0].departureDate, "2027-07-02")

        let syncedExotics = [
            "Bahrajn",
            "Brazylia",
            "Indie",
            "Karaiby",
            "Kolumbia",
            "Kostaryka",
            "Malezja",
            "Panama",
            "Polinezja Francuska",
            "Senegal",
            "ZEA",
            "Zielony Przylądek",
        ]
        for country in syncedExotics {
            XCTAssertTrue(HolidayCatalog.isExoticCountry(country), "Expected exotic: \(country)")
            XCTAssertTrue(HolidayCatalog.exoticCountries.contains(country), "Missing from set: \(country)")
        }

        let allDecoded = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog)
        var sheetFilter = HolidayFilterState()
        sheetFilter.boards = [.allInclusive]
        let asyncCount = await HolidayFilterSheet.countMatchingOffMainActor(
            offers: allDecoded,
            state: sheetFilter,
            todayIso: "2027-05-01"
        )
        XCTAssertEqual(asyncCount, 3)
    }

    func testGen1FloatAndIntegerUnitScaleBrowseDecodingVsGen2ScoreX10() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())

        let gen1BerBrowseJSON = """
        {
          "v": 2,
          "gen": "20261223T214616Z-bb96da18",
          "origin": "BER",
          "baseDay": "2026-12-23",
          "count": 3,
          "h": [1, 2, 3],
          "src": [0, 1, 0],
          "d": [10, 14, 21],
          "ni": [7, 7, 10],
          "b": [0, 2, 0],
          "op": [1, 2, 1],
          "z": [2500, 1899, 3100],
          "r": [0, 0, 0],
          "u": [
            "berGen1FloatToken12345678",
            "/wakacje/malta,st-julians,the-district/648529",
            "berGen1CreteToken12345678"
          ],
          "fl": [0, 0, 0],
          "oc": [1, 1, 1],
          "sc": [71.8, 75, 71.7],
          "tc": [4, 2, 3]
        }
        """.data(using: .utf8)!

        let gen1BerShard = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: gen1BerBrowseJSON)
        let gen1BerOffers = HolidayV2ShardDecoder.decode(browseShard: gen1BerShard, catalog: catalog)
        XCTAssertEqual(gen1BerOffers.count, 3)
        XCTAssertEqual(gen1BerOffers[0].score, 71.8, accuracy: 0.001)
        XCTAssertEqual(gen1BerOffers[1].score, 75.0, accuracy: 0.001)
        XCTAssertEqual(gen1BerOffers[2].score, 71.7, accuracy: 0.001)

        let gen1PrgIntBrowseJSON = """
        {
          "v": 2,
          "gen": "20261223T214616Z-bb96da18",
          "origin": "PRG",
          "baseDay": "2026-12-23",
          "count": 2,
          "h": [1, 3],
          "src": [0, 0],
          "d": [10, 15],
          "ni": [7, 7],
          "b": [0, 0],
          "op": [1, 1],
          "z": [2600, 2900],
          "r": [0, 0],
          "u": ["prgGen1IntToken1234567890", "prgGen1IntToken2234567890"],
          "fl": [0, 0],
          "oc": [1, 1],
          "sc": [75, 71],
          "tc": [2, 1]
        }
        """.data(using: .utf8)!

        let gen1PrgShard = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: gen1PrgIntBrowseJSON)
        let gen1PrgOffers = HolidayV2ShardDecoder.decode(browseShard: gen1PrgShard, catalog: catalog)
        XCTAssertEqual(gen1PrgOffers.count, 2)
        XCTAssertEqual(gen1PrgOffers[0].score, 75.0, accuracy: 0.001)
        XCTAssertEqual(gen1PrgOffers[1].score, 71.0, accuracy: 0.001)

        let gen2BrowseJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "BER",
          "baseDay": "2027-05-01",
          "count": 3,
          "h": [1, 2, 3],
          "src": [0, 1, 0],
          "d": [10, 14, 21],
          "ni": [7, 7, 10],
          "b": [0, 2, 0],
          "op": [1, 2, 1],
          "z": [2500, 1899, 3100],
          "r": [0, 0, 0],
          "u": [
            "berGen2Token123456789012",
            "/malta,st-julians,the-district,648529",
            "berGen2CreteToken12345678"
          ],
          "fl": [0, 0, 0],
          "oc": [1, 1, 1],
          "sc": [725, 910, 80],
          "bm": [1, 4, 1],
          "fm": [0, 0, 0],
          "nm": [2, 2, 4],
          "lm": [0, 0, 0],
          "tc": [4, 2, 3]
        }
        """.data(using: .utf8)!

        let gen2Shard = try JSONDecoder().decode(HolidayV2BrowseShard.self, from: gen2BrowseJSON)
        let gen2Offers = HolidayV2ShardDecoder.decode(browseShard: gen2Shard, catalog: catalog)
        XCTAssertEqual(gen2Offers.count, 3)
        XCTAssertEqual(gen2Offers[0].score, 72.5, accuracy: 0.001)
        XCTAssertEqual(gen2Offers[1].score, 91.0, accuracy: 0.001)
        XCTAssertEqual(gen2Offers[2].score, 8.0, accuracy: 0.001)
    }

    func testSingleOriginTermsOfferIDDisambiguationPreventsDuplicateIDs() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())
        let termsJSON = """
        {
          "v": 2,
          "gen": "20270501",
          "origin": "RZE",
          "shardKey": "2027-07",
          "baseDay": "2027-07-01",
          "count": 3,
          "h": [1, 1, 1],
          "src": [0, 0, 0],
          "d": [7, 7, 7],
          "ni": [7, 7, 7],
          "b": [0, 0, 0],
          "op": [1, 1, 1],
          "z": [2500, 2750, 2500],
          "r": [0, 0, 0],
          "u": [
            "roomStandardToken12345678",
            "roomSeaViewToken123456789",
            "roomAltFlightToken1234567"
          ],
          "fl": [0, 0, 0],
          "oc": [1, 1, 1],
          "sc": [850, 840, 830]
        }
        """.data(using: .utf8)!

        let shard = try JSONDecoder().decode(HolidayV2TermsShard.self, from: termsJSON)
        let firstDecode = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog)
        let secondDecode = HolidayV2ShardDecoder.decode(termsShard: shard, catalog: catalog)

        XCTAssertEqual(firstDecode.count, 3)
        XCTAssertEqual(Set(firstDecode.map(\.id)).count, 3)
        XCTAssertEqual(firstDecode.map(\.id), secondDecode.map(\.id))
        XCTAssertTrue(firstDecode[0].id.hasSuffix(":2500"))
        XCTAssertTrue(firstDecode[1].id.hasSuffix(":2750"))
        XCTAssertEqual(firstDecode[2].id, "\(firstDecode[0].id)#2")
    }

    func testDreamtoursLaunchURLMigrationMerlinXDeepLinksAndRainbowBase64() {
        let staleGiataOffer = HolidayOffer(
            id: "dt:giata:185342",
            hotelName: "Rixos Sharm El Sheikh",
            country: "Egipt",
            region: "Sharm El Sheikh",
            operatorName: "Join Up!",
            stars: 5,
            originCode: "RZE",
            departureDate: "2027-01-24",
            nights: 7,
            boardGroup: .allInclusive,
            boardDescription: "All Inclusive",
            pricePerPerson: 6073,
            imageURL: URL(string: "https://cdn.dreamtours.pl/img/rixos.jpg")!,
            offerURL: URL(string: "https://dreamtours.pl/wakacje/egipt,sharm-el-sheikh,sharm-el-sheikh,rixos-sharm-el-sheikh/185342")!,
            sourceHost: "dreamtours.pl",
            score: 82.0,
            catalogHotelId: "giata:185342"
        )
        let migratedGiata = HolidayURLValidator.launchURL(for: staleGiataOffer)
        XCTAssertEqual(
            migratedGiata.path,
            "/egipt,sharm-el-sheikh,sharm-el-sheikh,rixos-sharm-el-sheikh,185342"
        )
        let giataItems = queryDictionary(from: migratedGiata)
        XCTAssertEqual(giataItems["dateF"], "2027-01-24")
        XCTAssertEqual(giataItems["dateT"], "2027-01-31")
        XCTAssertEqual(giataItems["durF"], "7")
        XCTAssertEqual(giataItems["durT"], "7")
        XCTAssertEqual(giataItems["dep"], "RZE")
        XCTAssertEqual(giataItems["board"], "AI")
        XCTAssertEqual(giataItems["adl"], "2")
        XCTAssertEqual(giataItems["drawer"], "true")
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(migratedGiata.absoluteString))

        let staleMerlinXOffer = HolidayOffer(
            id: "dt:merlinx:33",
            hotelName: "Sunrise Holidays Resort",
            country: "Egipt",
            region: "Hurghada",
            operatorName: "Coral Travel",
            stars: 5,
            originCode: "WAW",
            departureDate: "2027-02-10",
            nights: 10,
            boardGroup: .hb,
            boardDescription: "Dwa posiłki",
            pricePerPerson: 3100,
            imageURL: URL(string: "https://cdn.dreamtours.pl/img/sunrise.jpg")!,
            offerURL: URL(string: "https://dreamtours.pl/wakacje/egipt,hurghada,sunrise-holidays-resort/33?departureAirports=WAW&duration=10&TO=TOPT&offerId=old-1")!,
            sourceHost: "dreamtours.pl",
            score: 79.0,
            catalogHotelId: "merlinx:33"
        )
        let migratedMerlinX = HolidayURLValidator.launchURL(for: staleMerlinXOffer, adults: 4)
        XCTAssertEqual(migratedMerlinX.path, "/egipt,hurghada,sunrise-holidays-resort,33-m")
        let merlinItems = queryDictionary(from: migratedMerlinX)
        XCTAssertEqual(merlinItems["dateF"], "2027-02-10")
        XCTAssertEqual(merlinItems["dateT"], "2027-02-20")
        XCTAssertEqual(merlinItems["durF"], "10")
        XCTAssertEqual(merlinItems["durT"], "10")
        XCTAssertEqual(merlinItems["dep"], "WAW")
        XCTAssertEqual(merlinItems["board"], "HB")
        XCTAssertEqual(merlinItems["adl"], "4")
        XCTAssertEqual(merlinItems["drawer"], "true")
        XCTAssertNil(merlinItems["departureAirports"])
        XCTAssertNil(merlinItems["offerId"])
        XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(migratedMerlinX.absoluteString))

        let aggregateOriginOffer = HolidayOffer(
            id: "dt:all:1342658",
            hotelName: "White Hills Resort",
            country: "Egipt",
            region: "Sharm El Sheikh",
            operatorName: "Join Up!",
            stars: 5,
            originCode: "ALL",
            departureDate: "2027-01-24",
            nights: 7,
            boardGroup: .prog,
            boardDescription: "Zgodnie z programem",
            pricePerPerson: 6045,
            imageURL: URL(string: "https://cdn.dreamtours.pl/img/white-hills.jpg")!,
            offerURL: URL(string: "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658")!,
            sourceHost: "dreamtours.pl",
            score: 81.0,
            catalogHotelId: "giata:1342658"
        )
        let clampedLow = HolidayURLValidator.launchURL(for: aggregateOriginOffer, adults: 0)
        let clampedHigh = HolidayURLValidator.launchURL(for: aggregateOriginOffer, adults: 9)
        XCTAssertEqual(clampedLow.path, "/egipt,sharm-el-sheikh,white-hills-resort,1342658")
        XCTAssertNil(queryDictionary(from: clampedLow)["dep"])
        XCTAssertEqual(queryDictionary(from: clampedLow)["board"], "PROG")
        XCTAssertEqual(queryDictionary(from: clampedLow)["adl"], "1")
        XCTAssertEqual(queryDictionary(from: clampedHigh)["adl"], "6")

        let allowedNewURLs = [
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?dateF=2027-01-24&dateT=2027-01-31&durF=7&durT=7&dep=RZE&board=AI&adl=2&drawer=true",
            "https://r.pl/marsa-alam-wczasy/hilton?unikalnyKluczOferty=ApEGAooxA7jOAwEBA%2B%2FZnwEBAgRsAREBAgEBAQEBAQABAgPO%2FREBAgP%2F%2FREBAgECAQc%3D",
        ]
        for raw in allowedNewURLs {
            XCTAssertNotNil(HolidayURLValidator.validatedOfferURL(raw), "Expected allowed: \(raw)")
        }

        let blockedNewURLs = [
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?adl=0",
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?adl=7",
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?drawer=yes",
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?durF=0",
            "https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658?dep=rze",
            "https://r.pl/marsa-alam-wczasy/hilton?unikalnyKluczOferty=ApEGAoox==",
            "https://r.pl/marsa-alam-wczasy/hilton?unikalnyKluczOferty=ApEGA%253D",
            "https://r.pl/marsa-alam-wczasy/hilton?unikalnyKluczOferty=\(String(repeating: "A", count: 201))",
        ]
        for raw in blockedNewURLs {
            XCTAssertNil(HolidayURLValidator.validatedOfferURL(raw), "Expected blocked: \(raw)")
        }

        XCTAssertNotNil(
            HolidayV2ShardDecoder.reconstructOfferURL(
                sourceIndex: 2,
                hotelSlug: "",
                token: "/marsa-alam-wczasy/hilton?unikalnyKluczOferty=ApEGA%2B%2FA%3D%3D"
            )
        )
    }

    func testBrowserFailureReasonMappingAndModelRetryState() {
        let notFound = BrowserFailureReason.fromHTTPStatus(404, host: "www.dreamtours.pl")
        XCTAssertEqual(notFound, .notFound(404))
        XCTAssertEqual(notFound.iconName, "doc.questionmark")
        XCTAssertEqual(notFound.title, "Oferta może być już nieaktualna")
        XCTAssertEqual(notFound.subtitle, "Strona organizatora nie została znaleziona (błąd 404).")
        XCTAssertTrue(notFound.showsSafariCTA)

        XCTAssertEqual(BrowserFailureReason.fromHTTPStatus(410), .notFound(410))

        let rateLimited = BrowserFailureReason.fromHTTPStatus(429)
        XCTAssertEqual(rateLimited, .rateLimitedOrBlocked(429))
        XCTAssertEqual(rateLimited.iconName, "exclamationmark.shield")
        XCTAssertEqual(rateLimited.title, "Strona chwilowo ograniczyła dostęp")
        XCTAssertTrue(rateLimited.showsSafariCTA)
        XCTAssertEqual(BrowserFailureReason.fromHTTPStatus(403), .rateLimitedOrBlocked(403))

        let serverError = BrowserFailureReason.fromHTTPStatus(503)
        XCTAssertEqual(serverError, .serverError(503))
        XCTAssertEqual(serverError.iconName, "exclamationmark.icloud")
        XCTAssertEqual(serverError.subtitle, "Błąd serwera (503). Spróbuj ponownie za chwilę.")
        XCTAssertTrue(serverError.showsSafariCTA)

        let genericHTTP = BrowserFailureReason.fromHTTPStatus(418, host: "www.dreamtours.pl")
        XCTAssertEqual(genericHTTP, .generic("dreamtours.pl"))
        XCTAssertEqual(genericHTTP.iconName, "exclamationmark.triangle")
        XCTAssertEqual(genericHTTP.subtitle, "dreamtours.pl")
        XCTAssertTrue(genericHTTP.showsSafariCTA)

        let offlineCodes = [
            NSURLErrorNotConnectedToInternet,
            NSURLErrorNetworkConnectionLost,
            NSURLErrorDataNotAllowed,
        ]
        for code in offlineCodes {
            let reason = BrowserFailureReason.fromError(NSError(domain: NSURLErrorDomain, code: code))
            XCTAssertEqual(reason, .offline)
            XCTAssertEqual(reason.iconName, "wifi.exclamationmark")
            XCTAssertFalse(reason.showsSafariCTA)
        }

        let timeout = BrowserFailureReason.fromError(NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut))
        XCTAssertEqual(timeout, .timeout)
        XCTAssertEqual(timeout.iconName, "clock.badge.exclamationmark")
        XCTAssertTrue(timeout.showsSafariCTA)

        let fallbackURL = URL(string: "https://dreamtours.pl/egipt,sharm-el-sheikh,rixos,185342")!
        let committedURL = URL(string: "https://fly.pl/wycieczka/egipt/sunrise/token1234567890/")!
        XCTAssertEqual(
            BrowserModel.retryTargetURL(current: committedURL, fallback: fallbackURL, hasCommittedPage: false),
            fallbackURL
        )
        XCTAssertEqual(
            BrowserModel.retryTargetURL(current: committedURL, fallback: fallbackURL, hasCommittedPage: true),
            committedURL
        )

        let model = BrowserModel()
        model.markFailed(reason: .notFound(404))
        XCTAssertEqual(model.failureReason, .notFound(404))
        XCTAssertTrue(model.hasFailed)
        XCTAssertFalse(model.isLoading)

        model.retry(fallback: fallbackURL)
        XCTAssertNil(model.failureReason)
        XCTAssertFalse(model.hasFailed)
        XCTAssertTrue(model.isLoading)
    }

    func testForceRefreshIgnoreLocalCacheSetsReloadCachePolicy() async throws {
        let recordedPolicies = ParityLockedList<UInt>()
        StubURLProtocol.handler = { request in
            recordedPolicies.append(request.cachePolicy.rawValue)
            let path = request.url?.path ?? ""
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "20270501",
                  "updatedAt": 1809129600000,
                  "catalogPath": "v2/hotels/catalog.20270501.json",
                  "catalogEtag": "\\"cat1\\"",
                  "seoSummaryPath": "v2/seo/summary.20270501.json",
                  "totalOffers": 10, "totalHotels": 2, "activeSources": ["fly.pl"],
                  "origins": []
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1809129600000,"origins":[]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let v2Client = makeHTTPClient(baseURL: "https://cdn.test.local")
        let v1Client = makeHTTPClient(baseURL: "https://api.test.local")

        _ = try await APIClient.fetchHolidaysV2Manifest(using: v2Client)
        _ = try await APIClient.fetchHolidaysV2Manifest(ignoreLocalCache: true, using: v2Client)
        _ = try await APIClient.fetchHolidaysManifest(using: v1Client)
        _ = try await APIClient.fetchHolidaysManifest(ignoreLocalCache: true, using: v1Client)

        XCTAssertEqual(
            recordedPolicies.values,
            [
                URLRequest.CachePolicy.useProtocolCachePolicy.rawValue,
                URLRequest.CachePolicy.reloadIgnoringLocalCacheData.rawValue,
                URLRequest.CachePolicy.useProtocolCachePolicy.rawValue,
                URLRequest.CachePolicy.reloadIgnoringLocalCacheData.rawValue,
            ]
        )
    }

    func testHolidayTravelersClampingFormattingAndFilterState() {
        let lowClamped = HolidayTravelers(adults: 0, children: -3)
        XCTAssertEqual(lowClamped, HolidayTravelers(adults: 1, children: 0))
        XCTAssertEqual(lowClamped.totalCount, 1)
        XCTAssertFalse(lowClamped.isDefault)

        let highClamped = HolidayTravelers(adults: 12, children: 9)
        XCTAssertEqual(highClamped, HolidayTravelers(adults: 6, children: 4))
        XCTAssertEqual(highClamped.totalCount, 10)

        var mutated = HolidayTravelers.default
        XCTAssertTrue(mutated.isDefault)
        XCTAssertEqual(mutated.totalCount, 2)
        mutated.adults = 0
        mutated.children = 8
        XCTAssertEqual(mutated.adults, 1)
        XCTAssertEqual(mutated.children, 4)

        XCTAssertEqual(HolidayFormatters.travelersPillTitle(for: .default), "Liczba osób")
        XCTAssertEqual(HolidayFormatters.travelersPillTitle(for: HolidayTravelers(adults: 1, children: 0)), "1 dorosły")
        XCTAssertEqual(HolidayFormatters.travelersPillTitle(for: HolidayTravelers(adults: 3, children: 0)), "3 dorosłych")
        XCTAssertEqual(HolidayFormatters.travelersPillTitle(for: HolidayTravelers(adults: 2, children: 1)), "2+1 os.")
        XCTAssertEqual(HolidayFormatters.travelersPillTitle(for: HolidayTravelers(adults: 1, children: 2)), "1+2 os.")

        let vm = makeViewModel(defaultCityId: "poznan")
        let initialPlanGen = vm.planGeneration
        XCTAssertEqual(vm.travelersPillTitle, "Liczba osób")
        XCTAssertFalse(vm.hasActiveTravelersFilter)
        XCTAssertFalse(vm.filter.hasActiveFilters)
        XCTAssertEqual(vm.filter.sheetFilterCount, 0)

        vm.updateTravelers(HolidayTravelers(adults: 2, children: 1))
        XCTAssertEqual(vm.planGeneration, initialPlanGen)
        XCTAssertEqual(vm.travelersPillTitle, "2+1 os.")
        XCTAssertTrue(vm.hasActiveTravelersFilter)
        XCTAssertTrue(vm.filter.hasActiveFilters)
        XCTAssertEqual(vm.filter.sheetFilterCount, 0)

        vm.clearAllFilters()
        XCTAssertEqual(vm.filter.travelers, .default)
        XCTAssertFalse(vm.hasActiveTravelersFilter)
        XCTAssertFalse(vm.filter.hasActiveFilters)
    }

    func testSearchHubLoadingStateAndCachedReopen() async {
        let vm = makeViewModel(defaultCityId: "poznan")
        XCTAssertTrue(vm.isInitialLoading)
        XCTAssertTrue(vm.isSearchHubLoading)

        let offers: [HolidayOffer] = (0..<12).map { index in
            HolidayOffer(
                id: "hub:\(index)",
                hotelName: "Resort Hub \(index)",
                country: index % 2 == 0 ? "Egipt" : "Grecja",
                region: "Hurghada",
                operatorName: "Itaka",
                stars: 5,
                originCode: "POZ",
                departureDate: "2027-06-05",
                nights: 7,
                boardGroup: .allInclusive,
                boardDescription: "All Inclusive",
                pricePerPerson: 2100 + index * 25,
                imageURL: URL(string: "https://cdn-1.fly.pl/img/hotel.jpg")!,
                offerURL: URL(string: "https://fly.pl/wycieczka/egipt,hurghada/hotel/token123456789012/")!,
                sourceHost: "fly.pl",
                score: 82.0
            )
        }
        vm.setLoadedOffersForTesting(offers, originCode: "POZ")
        XCTAssertFalse(vm.isSearchHubLoading)

        vm.openSearch()
        await vm.waitForSearchForTesting()
        XCTAssertFalse(vm.searchDiscoveryHub.isEmpty)
        XCTAssertFalse(vm.isBuildingSearchHub)
        XCTAssertFalse(vm.isSearchHubLoading)
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 12)

        vm.dismissSearch()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 12)
        XCTAssertFalse(vm.searchDiscoveryHub.isEmpty)

        vm.openSearch()
        XCTAssertFalse(vm.isBuildingSearchHub)
        await vm.waitForSearchForTesting()
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 12)

        vm.clearSearchIndexState()
        XCTAssertTrue(vm.searchDiscoveryHub.isEmpty)
        XCTAssertEqual(vm.preparedSearchDocumentCountForTesting, 0)
    }

    func testTransientV2ManifestFailureKeepsCachedV2AndV1RecoveryReloadsV2() async {
        let now = Date(timeIntervalSince1970: 1_809_129_600)
        let store = makeStore()
        let cachedManifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "gen1",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.gen1.json",
            catalogEtag: "\"cat1\"",
            seoSummaryPath: "v2/seo/summary.gen1.json",
            totalOffers: 500,
            totalHotels: 50,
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
                    browsePath: "v2/browse/POZ.gen1.json",
                    calendarPath: "v2/calendar/POZ.gen1.json",
                    termShards: ["2027-06"]
                ),
            ]
        )
        await store.diskCache.saveV2Manifest(cachedManifest, etag: "\"m1\"", now: now)

        let catalogData = makeWave1CatalogData()
        let mode = ParityLockedList<String>()
        mode.append("v2_503")
        let requestedHosts = ParityLockedList<String>()
        let manifestPolicies = ParityLockedList<UInt>()

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            requestedHosts.append("\(host)\(path)")
            let currentMode = mode.values.last ?? "v2_503"

            if host == "cdn.test.local" && path == "/manifest.json" {
                manifestPolicies.append(request.cachePolicy.rawValue)
                if currentMode == "v2_503" {
                    return (HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
                }
                if currentMode == "v2_404" {
                    return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
                }
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "gen2",
                  "updatedAt": 1809216000000,
                  "catalogPath": "v2/hotels/catalog.gen2.json",
                  "catalogEtag": "\\"cat2\\"",
                  "seoSummaryPath": "v2/seo/summary.gen2.json",
                  "totalOffers": 500, "totalHotels": 50, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.gen2.json","calendarPath":"v2/calendar/POZ.gen2.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/hotels/catalog.gen2.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if host == "cdn.test.local" && path == "/v2/calendar/POZ.gen2.json" {
                let body = """
                {"v":2,"gen":"gen2","origin":"POZ","updatedAt":1809216000000,"days":{"2027-06-10":{"count":10,"minPrice":1899,"minAiPrice":1899}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/browse/POZ.gen2.json" {
                let body = """
                {"v":2,"gen":"gen2","origin":"POZ","baseDay":"2027-05-01","count":1,
                  "h":[3],"src":[0],"d":[40],"ni":[7],"b":[0],"op":[1],
                  "z":[1899],"r":[0],"u":["freshGen2Token1234567890"],"fl":[0],"oc":[1],"sc":[890],"tc":[2],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "api.test.local" && path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"v1frozen","etag":"\\"ev1\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"POZ","gen":"v1frozen","updatedAt":1700000000000,"offers":[
              {"id":"v1:frozen","h":"Frozen Legacy Hotel","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2999,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/frozen-1.html","sh":"wakacje.pl","sc":70.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(store: store, nowProvider: { now }, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.v2Manifest?.gen, "gen1")
        XCTAssertEqual(manifestPolicies.values.first, URLRequest.CachePolicy.reloadIgnoringLocalCacheData.rawValue)
        XCTAssertFalse(requestedHosts.values.contains("api.test.local/holidays/manifest"))

        mode.append("v2_404")
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        XCTAssertFalse(vm.isV2Active)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.currentOriginOffers.map(\.id), ["v1:frozen"])

        mode.append("v2_200_gen2")
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.v2Manifest?.gen, "gen2")
        XCTAssertEqual(vm.currentOriginOffers.map(\.hotelName), ["Creta Blue"])
    }

    func testGenChangeCancelsInFlightOldGenFetchWhenOffersEmpty() async {
        let now = Date(timeIntervalSince1970: 1_809_129_600)
        let store = makeStore()
        let oldManifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "gen1",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.gen1.json",
            catalogEtag: "\"cat1\"",
            seoSummaryPath: "v2/seo/summary.gen1.json",
            totalOffers: 500,
            totalHotels: 50,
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
                    browsePath: "v2/browse/POZ.gen1.json",
                    calendarPath: "v2/calendar/POZ.gen1.json",
                    termShards: ["2027-06"]
                ),
            ]
        )
        await store.diskCache.saveV2Manifest(oldManifest, etag: "\"m1\"", now: now)
        let catalogData = makeWave1CatalogData()

        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            if path == "/manifest.json" {
                let body = """
                {
                  "v": 2, "enabled": true, "disabledMessage": null, "gen": "gen2",
                  "updatedAt": 1809216000000,
                  "catalogPath": "v2/hotels/catalog.gen2.json",
                  "catalogEtag": "\\"cat2\\"",
                  "seoSummaryPath": "v2/seo/summary.gen2.json",
                  "totalOffers": 500, "totalHotels": 50, "activeSources": ["fly.pl"],
                  "origins": [
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.gen2.json","calendarPath":"v2/calendar/POZ.gen2.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path.hasPrefix("/v2/hotels/catalog.") {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if path.hasPrefix("/v2/calendar/POZ.") {
                let gen = path.contains("gen2") ? "gen2" : "gen1"
                let body = """
                {"v":2,"gen":"\(gen)","origin":"POZ","updatedAt":1809216000000,"days":{"2027-06-10":{"count":10,"minPrice":1899,"minAiPrice":1899}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if path == "/v2/browse/POZ.gen1.json" {
                let body = """
                {"v":2,"gen":"gen1","origin":"POZ","baseDay":"2027-05-01","count":1,
                  "h":[1],"src":[0],"d":[40],"ni":[7],"b":[0],"op":[1],
                  "z":[2999],"r":[0],"u":["staleGen1Token1234567890"],"fl":[0],"oc":[1],"sc":[750],"tc":[1],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":2,"gen":"gen2","origin":"POZ","baseDay":"2027-05-01","count":1,
              "h":[3],"src":[0],"d":[40],"ni":[7],"b":[0],"op":[1],
              "z":[1899],"r":[0],"u":["freshGen2Token1234567890"],"fl":[0],"oc":[1],"sc":[890],"tc":[2],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(store: store, nowProvider: { now }, defaultCityId: "poznan")
        await vm.hydrateV2ManifestFromDiskIfNeeded()
        XCTAssertEqual(vm.v2Manifest?.gen, "gen1")

        let inFlightOldGen = Task { await vm.loadCurrentOriginIfNeeded() }
        await Task.yield()
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await inFlightOldGen.value
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertEqual(vm.v2Manifest?.gen, "gen2")
        XCTAssertEqual(vm.currentOriginOffers.map(\.hotelName), ["Creta Blue"])
    }

    func testBrowseFailureAfterTermsOnlyLoadKeepsV2AndSurfacesError() async {
        let store = makeStore()
        store.saveDateWindow(HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-14"))
        let catalogData = makeWave1CatalogData()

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
                    {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.20270501.json","calendarPath":"v2/calendar/POZ.20270501.json","termShards":["2027-06"]},
                    {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"offerCount":400,"hotelCount":40,"minPricePln":1400,"browsePath":"v2/browse/BER.20270501.json","calendarPath":"v2/calendar/BER.20270501.json","termShards":["2027-06"]}
                  ]
                }
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/hotels/catalog.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, catalogData)
            }
            if host == "cdn.test.local" && path.hasPrefix("/v2/calendar/") {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","updatedAt":1809129600000,"days":{"2027-06-05":{"count":10,"minPrice":1999,"minAiPrice":1999}}}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/terms/POZ/2027-06.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-06","baseDay":"2027-06-01","count":1,
                  "h":[1],"src":[0],"d":[4],"ni":[7],"b":[0],"op":[1],
                  "z":[1999],"r":[0],"u":["pozTermsToken12345678901"],"fl":[0],"oc":[1],"sc":[850]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            if host == "cdn.test.local" && path == "/v2/browse/BER.20270501.json" {
                return (HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
            }
            if host == "api.test.local" && path == "/holidays/manifest" {
                let body = """
                {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
                  {"code":"BER","city":"Berlin","name":"Berlin","country":"DE","tier":2,"gen":"v1ber","etag":"\\"eb\\"","offerCount":1,"updatedAt":1700000000000}
                ]}
                """.data(using: .utf8)!
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
            }
            let body = """
            {"v":1,"origin":"BER","gen":"v1ber","updatedAt":1700000000000,"offers":[
              {"id":"v1:ber","h":"Berlin Legacy Fallback","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"BER","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2099,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/ber-1.html","sh":"wakacje.pl","sc":76.0}
            ]}
            """.data(using: .utf8)!
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, body)
        }

        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)

        vm.updateDateRange(.defaultOpen)
        vm.selectOrigin("BER")
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(vm.isV2Active)
        XCTAssertNotNil(vm.errorMessage)
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
    }

    func testSameOriginClearDateRangeBrowseFailureKeepsV2AndSurfacesError() async {
        let store = makeStore()
        store.saveDateWindow(HolidayDateWindow(fromIso: "2027-06-01", toIso: "2027-06-14"))
        let catalogData = makeWave1CatalogData()

        StubURLProtocol.handler = { request in
            Self.sameOriginBrowseFallbackResponse(for: request, catalogData: catalogData)
        }

        let vm = makeViewModel(store: store, defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.selectedOriginCodes, ["POZ"])
        XCTAssertEqual(vm.currentOriginOffers.count, 1)

        vm.updateDateRange(.defaultOpen)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(vm.isV2Active)
        XCTAssertNotNil(vm.errorMessage)
        XCTAssertEqual(vm.selectedOriginCodes, ["POZ"])
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
    }

    func testSameOriginTargetSwitchTermsFailureClearsStaleBrowseOffersAndSurfacesError() async {
        let catalogData = makeWave1CatalogData()

        StubURLProtocol.handler = { request in
            Self.sameOriginTermsFailureResponse(for: request, catalogData: catalogData)
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
        XCTAssertNotNil(vm.calendarDayCounts)

        let jun1 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-01")!
        let jun14 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-14")!
        vm.updateDateRange(DayRange(startOffset: jun1, endOffset: jun14))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()

        XCTAssertTrue(vm.isV2Active)
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
        XCTAssertTrue(vm.feedPlan.filteredOffers.isEmpty)
        XCTAssertNotNil(vm.errorMessage)
        XCTAssertFalse(vm.shouldShowSkeleton)
        XCTAssertNotNil(vm.calendarDayCounts)

        vm.updateDateRange(.defaultOpen)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
    }

    func testConcurrentManifestRefreshCoalescesWaitersWithoutSpuriousLegacyV1Fallback() async {
        let catalogData = makeWave1CatalogData()
        let requestedURLs = ParityLockedList<String>()
        let manifestGate = ParityLockedGate()
        defer { manifestGate.release() }

        StubURLProtocol.handler = { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            requestedURLs.append("\(host)\(path)")
            if host == "cdn.test.local" && path == "/manifest.json" {
                manifestGate.enterAndWait(timeout: .now() + 5)
            }
            return Self.simplePozV2Response(for: request, gen: "20270501", catalogData: catalogData)
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        let caller1 = Task {
            await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan")
        }
        await waitUntilGateEntered(manifestGate)

        let caller2 = Task {
            await vm.refreshManifestIfNeeded(region: .europePoland)
            await vm.loadCurrentOriginIfNeeded()
        }
        try? await Task.sleep(nanoseconds: 30_000_000)

        let midFlight = requestedURLs.values
        XCTAssertEqual(midFlight.filter { $0 == "cdn.test.local/manifest.json" }.count, 1)
        XCTAssertFalse(midFlight.contains("api.test.local/holidays/manifest"))
        XCTAssertNil(vm.v2Manifest)

        manifestGate.release()
        await caller1.value
        await caller2.value
        await vm.waitForPlanForTesting()

        let allRequests = requestedURLs.values
        XCTAssertEqual(allRequests.filter { $0 == "cdn.test.local/manifest.json" }.count, 1)
        XCTAssertFalse(allRequests.contains("api.test.local/holidays/manifest"))
        XCTAssertTrue(vm.isV2Active)
        XCTAssertEqual(vm.v2Manifest?.gen, "20270501")
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
    }

    func testGenChangeRecoversFromErrorAndEmptyStates() async {
        let catalogData = makeWave1CatalogData()
        let activeGen = ParityLockedList<String>()
        activeGen.append("gen1")

        StubURLProtocol.handler = { request in
            let gen = activeGen.values.last ?? "gen1"
            return Self.genRecoveryResponse(for: request, activeGen: gen, catalogData: catalogData)
        }

        let vm = makeViewModel(defaultCityId: "poznan")
        await vm.refreshManifestIfNeeded(region: .europePoland, preferredCityId: "poznan", force: true)
        await vm.loadCurrentOriginIfNeeded()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.currentOriginOffers.count, 1)

        let jun1 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-01")!
        let jun14 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-06-14")!
        vm.updateDateRange(DayRange(startOffset: jun1, endOffset: jun14))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
        XCTAssertNotNil(vm.errorMessage)
        XCTAssertTrue(vm.hasCompletedInitialPlan)

        activeGen.append("gen2")
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.v2Manifest?.gen, "gen2")
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)

        let jul1 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-07-01")!
        let jul14 = HolidayFormatters.daysBetween(fromIso: vm.todayIso, toIso: "2027-07-14")!
        vm.updateDateRange(DayRange(startOffset: jul1, endOffset: jul14))
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertTrue(vm.currentOriginOffers.isEmpty)
        XCTAssertNil(vm.errorMessage)
        XCTAssertTrue(vm.hasCompletedInitialPlan)

        activeGen.append("gen3")
        await vm.refreshManifestIfNeeded(region: .europePoland, force: true)
        await vm.waitForOriginFetchForTesting()
        await vm.waitForPlanForTesting()
        XCTAssertEqual(vm.v2Manifest?.gen, "gen3")
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.currentOriginOffers.count, 1)
    }

    func testOneTimePolandPresetMigrationFlagPreservesExplicitSelectionAcrossRestarts() {
        let legacyPolandCodes = HolidayCatalog.defaultAirports
            .filter { $0.country == "PL" }
            .map(\.code)
            .sorted()
        let legacyPolandSet = Set(legacyPolandCodes)
        XCTAssertEqual(legacyPolandSet.count, 15)

        let store = makeStore()
        let defaults = UserDefaults(suiteName: defaultsSuiteName)!
        defaults.set(legacyPolandCodes, forKey: HolidayStore.originsPrefsKey)

        XCTAssertEqual(store.loadSavedOriginCodes(), [])
        XCTAssertTrue(defaults.bool(forKey: HolidayStore.pl15PresetMigratedPrefsKey))

        store.saveOriginCodes(legacyPolandSet)
        let restartedStore = makeStore()
        XCTAssertEqual(restartedStore.loadSavedOriginCodes(), legacyPolandSet)

        defaults.set("PL15", forKey: HolidayStore.originPrefsKey)
        defaults.removeObject(forKey: HolidayStore.originsPrefsKey)
        XCTAssertEqual(restartedStore.loadSavedOriginCodes(), [])

        defaults.set(["PL15"], forKey: HolidayStore.originsPrefsKey)
        XCTAssertEqual(restartedStore.loadSavedOriginCodes(), [])

        let freshSuiteName = "HolidaysV2ParityTests.Fresh.\(UUID().uuidString)"
        defer { UserDefaults(suiteName: freshSuiteName)?.removePersistentDomain(forName: freshSuiteName) }
        let freshStore = HolidayStore(directoryURL: tempDir, defaultsSuiteName: freshSuiteName)
        XCTAssertNil(freshStore.loadSavedOriginCodes())
        freshStore.saveOriginCodes(legacyPolandSet)

        let restartedFreshStore = HolidayStore(directoryURL: tempDir, defaultsSuiteName: freshSuiteName)
        XCTAssertEqual(restartedFreshStore.loadSavedOriginCodes(), legacyPolandSet)
    }

    func testPastDepartedOfferFilterAcrossFilteringPlannerHubAndFilterSheet() {
        let todayIso = "2027-05-10"
        let expiredDeal = makeParityOffer(
            id: "past:1",
            hotel: "Past Resort",
            country: "Egipt",
            departureDate: "2027-05-09",
            price: 1500,
            discountPercent: 25,
            referencePricePLN: 2000,
            discountSource: "hist"
        )
        let todayOffer = makeParityOffer(
            id: "today:1",
            hotel: "Today Resort",
            country: "Grecja",
            departureDate: "2027-05-10",
            price: 2100
        )
        let futureOffer = makeParityOffer(
            id: "future:1",
            hotel: "Future Resort",
            country: "Turcja",
            departureDate: "2027-06-05",
            price: 2500
        )
        let offers = [expiredDeal, todayOffer, futureOffer]

        let openFiltered = HolidayFiltering.filterAndSort(offers, state: HolidayFilterState(), todayIso: todayIso)
        XCTAssertEqual(openFiltered.map(\.id), ["today:1", "future:1"])

        var staleWindowFilter = HolidayFilterState()
        staleWindowFilter.dateWindow = HolidayDateWindow(fromIso: "2027-05-01", toIso: "2027-05-25")
        let windowFiltered = HolidayFiltering.filterAndSort(offers, state: staleWindowFilter, todayIso: todayIso)
        XCTAssertEqual(windowFiltered.map(\.id), ["today:1"])

        let plan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: offers,
            allCountryFallbackOffers: [expiredDeal, expiredDeal, expiredDeal],
            showsOriginTag: false,
            originCityLabel: "Poznań",
            filter: HolidayFilterState(),
            todayIso: todayIso
        )
        XCTAssertEqual(plan.filteredOffers.map(\.id), ["today:1", "future:1"])
        XCTAssertEqual(plan.dealsOfferCount, 0)
        XCTAssertEqual(Set(plan.countryFacets.map(\.country)), ["Grecja", "Turcja"])

        var unmatchedCountryFilter = HolidayFilterState()
        unmatchedCountryFilter.countries = ["Japonia"]
        let emptyPlan = HolidayDiscoveryPlanner.buildPlan(
            originOffers: [expiredDeal],
            allCountryFallbackOffers: [expiredDeal, expiredDeal, expiredDeal],
            showsOriginTag: false,
            originCityLabel: "Poznań",
            filter: unmatchedCountryFilter,
            todayIso: todayIso
        )
        XCTAssertTrue(emptyPlan.emptyFallbackShelves.isEmpty)

        let expiredOnlyHub = HolidayDiscoveryHubBuilder.build(
            offers: [expiredDeal],
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: todayIso
        )
        XCTAssertTrue(expiredOnlyHub.isEmpty)

        let scopedSheetOffers = HolidayFilterSheet.topBarScopedOffers(
            from: offers,
            filter: HolidayFilterState(),
            todayIso: todayIso
        )
        XCTAssertEqual(scopedSheetOffers.map(\.id), ["today:1", "future:1"])
    }

    func testTripTypeOrSemanticsAndFilterSheetBrowseFallbackFacets() async {
        let todayIso = "2027-05-01"
        let lastMinuteOnly = makeParityOffer(
            id: "lm:1",
            hotel: "Urgent Bay",
            country: "Egipt",
            departureDate: "2027-05-12",
            boardGroup: .allInclusive,
            price: 1900,
            tagFlags: [.lastMinute]
        )
        let firstMinuteOnly = makeParityOffer(
            id: "fm:1",
            hotel: "Summer Palace",
            country: "Grecja",
            departureDate: "2027-08-15",
            boardGroup: .hb,
            price: 2700,
            tagFlags: [.firstMinute]
        )
        let plainFuture = makeParityOffer(
            id: "plain:1",
            hotel: "Regular Inn",
            country: "Turcja",
            departureDate: "2027-07-10",
            boardGroup: .bb,
            price: 2300
        )

        var orTripFilter = HolidayFilterState()
        orTripFilter.tripTypes = [.lastMinute, .firstMinute]
        let matched = HolidayFiltering.filterAndSort(
            [lastMinuteOnly, firstMinuteOnly, plainFuture],
            state: orTripFilter,
            todayIso: todayIso
        )
        XCTAssertEqual(matched.map(\.id), ["lm:1", "fm:1"])

        var activeLastMinuteFilter = HolidayFilterState()
        activeLastMinuteFilter.tripTypes = [.lastMinute]
        let browseFallback = [lastMinuteOnly, firstMinuteOnly, plainFuture]

        let facets = HolidayFilterSheet.resolveAvailableFacets(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            filter: activeLastMinuteFilter,
            todayIso: todayIso
        )
        XCTAssertTrue(facets.tripTypes.contains(.lastMinute))
        XCTAssertTrue(facets.tripTypes.contains(.firstMinute))
        XCTAssertTrue(facets.boards.contains(.halfBoard))

        let lmDraftSource = HolidayFilterSheet.countSourceOffers(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            draft: activeLastMinuteFilter
        )
        XCTAssertEqual(lmDraftSource.map(\.id), ["lm:1"])

        var clearedDraft = HolidayFilterState()
        let clearedSource = HolidayFilterSheet.countSourceOffers(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            draft: clearedDraft
        )
        XCTAssertEqual(clearedSource.count, 3)

        clearedDraft.tripTypes = [.firstMinute]
        let fmDraftSource = HolidayFilterSheet.countSourceOffers(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            draft: clearedDraft
        )
        let fmCount = await HolidayFilterSheet.countMatchingOffMainActor(
            offers: fmDraftSource,
            state: clearedDraft,
            todayIso: todayIso
        )
        XCTAssertEqual(fmCount, 1)

        let combinedSource = HolidayFilterSheet.countSourceOffers(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            draft: orTripFilter
        )
        let combinedCount = await HolidayFilterSheet.countMatchingOffMainActor(
            offers: combinedSource,
            state: orTripFilter,
            todayIso: todayIso
        )
        XCTAssertEqual(combinedCount, 2)

        var datedFilter = HolidayFilterState()
        datedFilter.dateWindow = HolidayDateWindow(fromIso: "2027-05-05", toIso: "2027-05-25")
        let datedFacets = HolidayFilterSheet.resolveAvailableFacets(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            filter: datedFilter,
            todayIso: todayIso
        )
        XCTAssertFalse(datedFacets.tripTypes.contains(.firstMinute))
        let datedSource = HolidayFilterSheet.countSourceOffers(
            offers: [lastMinuteOnly],
            facetSourceOffers: browseFallback,
            draft: datedFilter
        )
        XCTAssertEqual(datedSource.map(\.id), ["lm:1"])
    }

    func testFuzzyMatcherLastMinuteFifteenToThirtyDayParityHubIsEmptyAndFacetSSOT() {
        let todayIso = "2027-05-01"
        let twentyDayOffer = makeParityOffer(
            id: "lm-20d",
            hotel: "Horizon Sands",
            country: "Egipt",
            stars: 4,
            departureDate: "2027-05-21",
            boardGroup: .bb,
            price: 2100
        )
        let thirtyOneDayOffer = makeParityOffer(
            id: "non-lm-31d",
            hotel: "Distant Palms",
            country: "Grecja",
            stars: 4,
            departureDate: "2027-06-01",
            boardGroup: .bb,
            price: 2200
        )
        let offers = [twentyDayOffer, thirtyOneDayOffer]

        let hub = HolidayDiscoveryHubBuilder.build(
            offers: offers,
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: todayIso
        )
        XCTAssertTrue(hub.quickPresets.contains { $0.id == "last_minute" })
        XCTAssertFalse(hub.isEmpty)

        let docs = HolidayFuzzyMatcher.prepareDocuments(from: offers, todayIso: todayIso)
        let lmMatches = HolidayFuzzyMatcher.search(query: "Last Minute", in: docs)
        XCTAssertEqual(lmMatches.map(\.offer.id), ["lm-20d"])

        let noPresetHub = HolidayDiscoveryHubBuilder.build(
            offers: [thirtyOneDayOffer],
            originLabel: "Poznań",
            showsOriginTag: false,
            todayIso: todayIso
        )
        XCTAssertTrue(noPresetHub.quickPresets.isEmpty)
        XCTAssertTrue(noPresetHub.isEmpty)

        let multiCountryOffers = [
            makeParityOffer(id: "c1", hotel: "H1", country: "Egipt", departureDate: "2027-06-10", price: 2000),
            makeParityOffer(id: "c2", hotel: "H2", country: "Egipt", departureDate: "2027-06-12", price: 1900),
            makeParityOffer(id: "c3", hotel: "H3", country: "Grecja", departureDate: "2027-06-14", price: 2300),
            makeParityOffer(id: "c4", hotel: "H4", country: "Turcja", departureDate: "2027-06-16", price: 2100),
        ]
        let allFacets = HolidayDiscoveryPlanner.buildCountryFacets(from: multiCountryOffers)
        let limitedFacets = HolidayDiscoveryPlanner.buildCountryFacets(from: multiCountryOffers, limit: 2)
        XCTAssertEqual(allFacets.count, 3)
        XCTAssertEqual(limitedFacets, Array(allFacets.prefix(2)))
        XCTAssertEqual(limitedFacets.map(\.country), ["Egipt", "Grecja"])
    }

    func testLoadHotelTermsForwardsMatchReturnDateForLastMinuteWindow() async throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())
        let manifest = HolidayV2Manifest(
            v: 2,
            enabled: true,
            disabledMessage: nil,
            gen: "20270501",
            updatedAt: 1_809_129_600_000,
            catalogPath: "v2/hotels/catalog.20270501.json",
            catalogEtag: "\"cat1\"",
            seoSummaryPath: "v2/seo/summary.20270501.json",
            totalOffers: 10,
            totalHotels: 4,
            activeSources: ["fly.pl"],
            origins: [
                HolidayV2OriginManifestEntry(
                    code: "POZ",
                    city: "Poznań",
                    name: "Poznań",
                    country: "PL",
                    tier: 1,
                    offerCount: 10,
                    hotelCount: 4,
                    minPricePln: 1800,
                    browsePath: "v2/browse/POZ.20270501.json",
                    calendarPath: "v2/calendar/POZ.20270501.json",
                    termShards: ["2027-05", "2027-06"]
                ),
            ]
        )

        let requestedPaths = ParityLockedList<String>()
        StubURLProtocol.handler = { request in
            let path = request.url?.path ?? ""
            requestedPaths.append(path)
            if path == "/v2/terms/POZ/2027-05.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-05","baseDay":"2027-05-01","count":2,
                  "h":[1,1],"src":[0,0],"d":[9,28],"ni":[7,7],"b":[0,0],"op":[1,1],
                  "z":[1899,1999],"r":[0,0],
                  "u":["hiltonMay10Token123456789","hiltonMay29Token123456789"],
                  "fl":[0,0],"oc":[1,1],"sc":[880,860]}
                """.data(using: .utf8)!
                return Self.stubResponse(for: request, statusCode: 200, body: body)
            }
            if path == "/v2/terms/POZ/2027-06.20270501.json" {
                let body = """
                {"v":2,"gen":"20270501","origin":"POZ","shardKey":"2027-06","baseDay":"2027-06-01","count":1,
                  "h":[1],"src":[0],"d":[0],"ni":[7],"b":[0],"op":[1],
                  "z":[2099],"r":[0],"u":["hiltonJun01Token123456789"],"fl":[0],"oc":[1],"sc":[840]}
                """.data(using: .utf8)!
                return Self.stubResponse(for: request, statusCode: 200, body: body)
            }
            return Self.stubResponse(for: request, statusCode: 404)
        }

        let seedOffer = makeParityOffer(
            id: "seed:hilton",
            hotel: "Hilton Nubian",
            country: "Egipt",
            region: "Marsa Alam",
            origin: "POZ",
            departureDate: "2027-05-10",
            price: 1899,
            catalogHotelId: "giata:1335"
        )
        let group = HolidayHotelGroup(id: seedOffer.id, primaryOffer: seedOffer, terms: [seedOffer])
        let window = HolidayDateWindow(fromIso: "2027-05-02", toIso: "2027-06-01")
        let client = makeHTTPClient(baseURL: "https://cdn.test.local")
        let cache = HolidayV2ShardCache(diskCache: makeStore().diskCache)
        let now = Date(timeIntervalSince1970: 1_809_129_600)

        let strictTerms = await HolidayV2Loader.loadHotelTerms(
            for: group,
            origins: ["POZ"],
            todayIso: "2027-05-02",
            dateWindow: window,
            matchReturnDate: true,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
        XCTAssertEqual(strictTerms.map(\.departureDate), ["2027-05-10"])
        XCTAssertFalse(requestedPaths.values.contains("/v2/terms/POZ/2027-06.20270501.json"))

        let departureOnlyTerms = await HolidayV2Loader.loadHotelTerms(
            for: group,
            origins: ["POZ"],
            todayIso: "2027-05-02",
            dateWindow: window,
            matchReturnDate: false,
            manifest: manifest,
            catalog: catalog,
            client: client,
            cache: cache,
            now: now
        )
        XCTAssertEqual(
            Set(departureOnlyTerms.map(\.departureDate)),
            ["2027-05-10", "2027-05-29", "2027-06-01"]
        )
        XCTAssertTrue(requestedPaths.values.contains("/v2/terms/POZ/2027-06.20270501.json"))
    }

    func testGen1IntegerTermsScoreScaleAndExactBrowseRepresentativeMatching() throws {
        let catalog = try JSONDecoder().decode(HolidayV2Catalog.self, from: makeWave1CatalogData())

        let gen1IntTermsJSON = """
        {
          "v": 2, "gen": "20261224", "origin": "PRG", "shardKey": "2027-06", "baseDay": "2027-06-01",
          "count": 2,
          "h": [1, 3], "src": [0, 0], "d": [5, 10], "ni": [7, 7], "b": [0, 0], "op": [1, 1],
          "z": [2500, 2900], "r": [0, 0],
          "u": ["prgTermsIntToken12345678", "prgTermsIntToken22345678"],
          "fl": [0, 0], "oc": [1, 1], "sc": [75, 71]
        }
        """.data(using: .utf8)!
        let gen1IntTerms = HolidayV2ShardDecoder.decode(
            termsShard: try JSONDecoder().decode(HolidayV2TermsShard.self, from: gen1IntTermsJSON),
            catalog: catalog
        )
        XCTAssertEqual(gen1IntTerms.count, 2)
        XCTAssertEqual(gen1IntTerms[0].score, 75.0, accuracy: 0.001)
        XCTAssertEqual(gen1IntTerms[1].score, 71.0, accuracy: 0.001)

        let gen2LowScoreWithMpJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "POZ", "shardKey": "2027-06", "baseDay": "2027-06-01",
          "count": 2,
          "h": [1, 3], "src": [0, 0], "d": [5, 10], "ni": [7, 7], "b": [0, 0], "op": [1, 1],
          "z": [2500, 2900], "r": [0, 0],
          "u": ["pozGen2LowToken123456789", "pozGen2LowToken223456789"],
          "fl": [0, 0], "oc": [2, 1], "sc": [80, 60], "mp": [2800, 0]
        }
        """.data(using: .utf8)!
        let gen2LowTerms = HolidayV2ShardDecoder.decode(
            termsShard: try JSONDecoder().decode(HolidayV2TermsShard.self, from: gen2LowScoreWithMpJSON),
            catalog: catalog
        )
        XCTAssertEqual(gen2LowTerms[0].score, 8.0, accuracy: 0.001)
        XCTAssertEqual(gen2LowTerms[1].score, 6.0, accuracy: 0.001)

        let gen2LowBrowseJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "POZ", "baseDay": "2027-05-01", "count": 1,
          "h": [1], "src": [0], "d": [10], "ni": [7], "b": [0], "op": [1],
          "z": [2500], "r": [0], "u": ["pozGen2LowBrowseTok123456"],
          "fl": [0], "oc": [1], "sc": [80], "tc": [1], "bm": [1], "fm": [0], "nm": [2], "lm": [0]
        }
        """.data(using: .utf8)!
        let gen2LowBrowse = HolidayV2ShardDecoder.decode(
            browseShard: try JSONDecoder().decode(HolidayV2BrowseShard.self, from: gen2LowBrowseJSON),
            catalog: catalog
        )
        XCTAssertEqual(gen2LowBrowse.count, 1)
        XCTAssertEqual(gen2LowBrowse[0].score, 8.0, accuracy: 0.001)

        let representativeBrowseJSON = """
        {
          "v": 2, "gen": "20270501", "origin": "POZ", "baseDay": "2027-05-01", "count": 3,
          "h":   [1, 1, 1],
          "src": [0, 0, 0],
          "d":   [20, 30, 45],
          "ni":  [3, 7, 14],
          "b":   [2, 0, 0],
          "op":  [1, 1, 1],
          "z":   [1200, 2400, 4200],
          "r":   [0, 2460, 5250],
          "u":   [
            "hiltonBbThreeNightsToken1",
            "hiltonAiSevenNightsToken2",
            "hiltonAiFourteenDropTok3"
          ],
          "fl":  [0, 1, 2],
          "oc":  [1, 1, 1],
          "sc":  [720, 810, 890],
          "tc":  [12, 12, 12],
          "bm":  [4, 1, 1],
          "fm":  [0, 1, 2],
          "nm":  [1, 2, 4],
          "lm":  [1, 0, 0]
        }
        """.data(using: .utf8)!
        let repOffers = HolidayV2ShardDecoder.decode(
            browseShard: try JSONDecoder().decode(HolidayV2BrowseShard.self, from: representativeBrowseJSON),
            catalog: catalog
        )
        XCTAssertEqual(repOffers.count, 3)

        var impossibleCombo = HolidayFilterState()
        impossibleCombo.boards = [.allInclusive]
        impossibleCombo.nightsBuckets = [.extended]
        impossibleCombo.maxPricePLN = 3000
        XCTAssertTrue(
            HolidayFiltering.filterAndSort(repOffers, state: impossibleCombo, todayIso: "2027-05-01").isEmpty
        )

        var matchingExtended = impossibleCombo
        matchingExtended.maxPricePLN = 5000
        let extendedMatches = HolidayFiltering.filterAndSort(
            repOffers,
            state: matchingExtended,
            todayIso: "2027-05-01"
        )
        XCTAssertEqual(extendedMatches.count, 1)
        XCTAssertEqual(extendedMatches[0].pricePerPerson, 4200)
        XCTAssertEqual(extendedMatches[0].nights, 14)
        XCTAssertTrue(extendedMatches[0].offerURL.absoluteString.contains("hiltonAiFourteenDropTok3"))

        var dealsFilter = HolidayFilterState()
        dealsFilter.tripTypes = [.deals]
        let dealMatches = HolidayFiltering.filterAndSort(repOffers, state: dealsFilter, todayIso: "2027-05-01")
        XCTAssertEqual(dealMatches.count, 1)
        XCTAssertEqual(dealMatches[0].pricePerPerson, 4200)
        XCTAssertEqual(dealMatches[0].discountPercent, 20)

        let aiPoz = makeParityOffer(
            id: "poz:ai",
            hotel: "Hilton Nubian",
            country: "Egipt",
            origin: "POZ",
            departureDate: "2027-07-01",
            boardGroup: .allInclusive,
            price: 2400
        )
        let uaiBer = makeParityOffer(
            id: "ber:uai",
            hotel: "Hilton Nubian",
            country: "Egipt",
            origin: "BER",
            departureDate: "2027-07-01",
            boardGroup: .allInclusive,
            price: 2700,
            tagFlags: [.ultraOr24hAllInclusive]
        )
        let deduped = HolidayFiltering.deduplicateMultiOriginOffers([aiPoz, uaiBer])
        XCTAssertEqual(Set(deduped.map(\.id)), ["poz:ai", "ber:uai"])
    }

    private func makeParityOffer(
        id: String,
        hotel: String,
        country: String,
        region: String = "Hurghada",
        stars: Int = 5,
        origin: String = "POZ",
        departureDate: String,
        nights: Int = 7,
        boardGroup: HolidayBoardGroup = .allInclusive,
        price: Int,
        tagFlags: HolidayOfferTag = [],
        discountPercent: Int? = nil,
        referencePricePLN: Int? = nil,
        discountSource: String? = nil,
        catalogHotelId: String? = nil
    ) -> HolidayOffer {
        HolidayOffer(
            id: id,
            hotelName: hotel,
            country: country,
            region: region,
            operatorName: "Itaka",
            stars: stars,
            originCode: origin,
            departureDate: departureDate,
            nights: nights,
            boardGroup: boardGroup,
            boardDescription: boardGroup.polishLabel,
            pricePerPerson: price,
            imageURL: URL(string: "https://cdn-1.fly.pl/img/hotel.jpg")!,
            offerURL: URL(string: "https://fly.pl/wycieczka/egipt,hurghada/hotel/token123456789012/")!,
            sourceHost: "fly.pl",
            score: 82.0,
            rating: 4.7,
            reviewsCount: 240,
            tagFlagsRaw: tagFlags.rawValue,
            discountPercent: discountPercent,
            referencePricePLN: referencePricePLN,
            discountSource: discountSource,
            catalogHotelId: catalogHotelId
        )
    }

    private func waitUntilGateEntered(_ gate: ParityLockedGate) async {
        var attempts = 0
        while !gate.isEntered && attempts < 200 {
            attempts += 1
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertTrue(gate.isEntered)
    }

    private nonisolated static func makePozV2ManifestData(gen: String) -> Data {
        """
        {
          "v": 2, "enabled": true, "disabledMessage": null, "gen": "\(gen)",
          "updatedAt": 1809129600000,
          "catalogPath": "v2/hotels/catalog.\(gen).json",
          "catalogEtag": "\\"cat-\(gen)\\"",
          "seoSummaryPath": "v2/seo/summary.\(gen).json",
          "totalOffers": 500, "totalHotels": 50, "activeSources": ["fly.pl"],
          "origins": [
            {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"offerCount":500,"hotelCount":50,"minPricePln":1500,"browsePath":"v2/browse/POZ.\(gen).json","calendarPath":"v2/calendar/POZ.\(gen).json","termShards":["2027-06","2027-07"]}
          ]
        }
        """.data(using: .utf8)!
    }

    private nonisolated static func makePozCalendarData(gen: String) -> Data {
        """
        {"v":2,"gen":"\(gen)","origin":"POZ","updatedAt":1809129600000,"days":{"2027-06-05":{"count":10,"minPrice":1999,"minAiPrice":1999}}}
        """.data(using: .utf8)!
    }

    private nonisolated static func makePozBrowseData(gen: String) -> Data {
        """
        {"v":2,"gen":"\(gen)","origin":"POZ","baseDay":"2027-05-01","count":1,
          "h":[3],"src":[0],"d":[40],"ni":[7],"b":[0],"op":[1],
          "z":[1899],"r":[0],"u":["pozBrowseToken1234567890"],"fl":[0],"oc":[1],"sc":[890],"tc":[2],"bm":[1],"fm":[0],"nm":[2],"lm":[0]}
        """.data(using: .utf8)!
    }

    private nonisolated static func makePozTermsData(gen: String, shardKey: String, baseDay: String, count: Int) -> Data {
        if count == 0 {
            return """
            {"v":2,"gen":"\(gen)","origin":"POZ","shardKey":"\(shardKey)","baseDay":"\(baseDay)","count":0,
              "h":[],"src":[],"d":[],"ni":[],"b":[],"op":[],"z":[],"r":[],"u":[],"fl":[],"oc":[],"sc":[]}
            """.data(using: .utf8)!
        }
        return """
        {"v":2,"gen":"\(gen)","origin":"POZ","shardKey":"\(shardKey)","baseDay":"\(baseDay)","count":1,
          "h":[1],"src":[0],"d":[4],"ni":[7],"b":[0],"op":[1],
          "z":[1999],"r":[0],"u":["pozTermsToken12345678901"],"fl":[0],"oc":[1],"sc":[850]}
        """.data(using: .utf8)!
    }

    private nonisolated static func stubResponse(
        for request: URLRequest,
        statusCode: Int,
        body: Data = Data()
    ) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: statusCode, httpVersion: nil, headerFields: nil)!, body)
    }

    private nonisolated static func simplePozV2Response(
        for request: URLRequest,
        gen: String,
        catalogData: Data
    ) -> (HTTPURLResponse, Data) {
        let host = request.url?.host ?? ""
        let path = request.url?.path ?? ""
        guard host == "cdn.test.local" else {
            return stubResponse(for: request, statusCode: 500)
        }
        switch path {
        case "/manifest.json":
            return stubResponse(for: request, statusCode: 200, body: makePozV2ManifestData(gen: gen))
        case "/v2/hotels/catalog.\(gen).json":
            return stubResponse(for: request, statusCode: 200, body: catalogData)
        case "/v2/calendar/POZ.\(gen).json":
            return stubResponse(for: request, statusCode: 200, body: makePozCalendarData(gen: gen))
        case "/v2/browse/POZ.\(gen).json":
            return stubResponse(for: request, statusCode: 200, body: makePozBrowseData(gen: gen))
        default:
            return stubResponse(for: request, statusCode: 404)
        }
    }

    private nonisolated static func sameOriginBrowseFallbackResponse(
        for request: URLRequest,
        catalogData: Data
    ) -> (HTTPURLResponse, Data) {
        let host = request.url?.host ?? ""
        let path = request.url?.path ?? ""
        if host == "cdn.test.local" && path == "/v2/browse/POZ.20270501.json" {
            return stubResponse(for: request, statusCode: 500)
        }
        if host == "cdn.test.local" && path == "/v2/terms/POZ/2027-06.20270501.json" {
            let body = makePozTermsData(gen: "20270501", shardKey: "2027-06", baseDay: "2027-06-01", count: 1)
            return stubResponse(for: request, statusCode: 200, body: body)
        }
        if host == "cdn.test.local" {
            return simplePozV2Response(for: request, gen: "20270501", catalogData: catalogData)
        }
        if path == "/holidays/manifest" {
            let body = """
            {"v":1,"enabled":true,"disabledMessage":null,"updatedAt":1700000000000,"origins":[
              {"code":"POZ","city":"Poznań","name":"Poznań","country":"PL","tier":1,"gen":"v1poz","etag":"\\"ep\\"","offerCount":1,"updatedAt":1700000000000}
            ]}
            """.data(using: .utf8)!
            return stubResponse(for: request, statusCode: 200, body: body)
        }
        let body = """
        {"v":1,"origin":"POZ","gen":"v1poz","updatedAt":1700000000000,"offers":[
          {"id":"v1:poz","h":"Poznan Legacy Fallback","c":"Egipt","r":"Hurghada","o":"Itaka","s":5,"or":"POZ","d":"2027-06-10","n":7,"b":"all_inclusive","bd":"All Inclusive","z":2099,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hurghada/poz-1.html","sh":"wakacje.pl","sc":76.0}
        ]}
        """.data(using: .utf8)!
        return stubResponse(for: request, statusCode: 200, body: body)
    }

    private nonisolated static func sameOriginTermsFailureResponse(
        for request: URLRequest,
        catalogData: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/v2/terms/POZ/2027-06.20270501.json" {
            return stubResponse(for: request, statusCode: 500)
        }
        return simplePozV2Response(for: request, gen: "20270501", catalogData: catalogData)
    }

    private nonisolated static func genRecoveryResponse(
        for request: URLRequest,
        activeGen: String,
        catalogData: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        switch path {
        case "/v2/terms/POZ/2027-06.gen1.json":
            return stubResponse(for: request, statusCode: 500)
        case "/v2/terms/POZ/2027-06.gen2.json":
            let body = makePozTermsData(gen: "gen2", shardKey: "2027-06", baseDay: "2027-06-01", count: 1)
            return stubResponse(for: request, statusCode: 200, body: body)
        case "/v2/terms/POZ/2027-07.gen2.json":
            let body = makePozTermsData(gen: "gen2", shardKey: "2027-07", baseDay: "2027-07-01", count: 0)
            return stubResponse(for: request, statusCode: 200, body: body)
        case "/v2/terms/POZ/2027-07.gen3.json":
            let body = makePozTermsData(gen: "gen3", shardKey: "2027-07", baseDay: "2027-07-01", count: 1)
            return stubResponse(for: request, statusCode: 200, body: body)
        default:
            return simplePozV2Response(for: request, gen: activeGen, catalogData: catalogData)
        }
    }

    private func queryDictionary(from url: URL) -> [String: String] {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(items.compactMap { item in
            guard let value = item.value else { return nil }
            return (item.name, value)
        }, uniquingKeysWith: { _, latest in latest })
    }
}
