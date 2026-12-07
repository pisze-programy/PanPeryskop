import SwiftUI
import UIKit
import Vision
import XCTest
@testable import PanPeryskop

@MainActor
final class EventsListTests: XCTestCase {
    private static let mapPrefsKeys = [
        "map.last_city_id",
        "map.selected_tags",
        "map.selected_day",
        "tags.cache",
        "events_list_local_range",
    ]
    private static let tripsPrefsKeys = [
        "trips.last_city_id",
        "trips.selected_tags",
        "trips.selected_day",
        "events_list_europa_range",
    ]

    override func tearDown() {
        VerifyURLProtocol.handler = nil
        URLProtocol.unregisterClass(VerifyURLProtocol.self)
        clearPrefs(["events_list_local_range", "events_list_europa_range"])
        super.tearDown()
    }

    func testDateHeaderDayZeroUsesDzisWithCompactDate() {
        let now = warsawDate(year: 2026, month: 6, day: 15, hour: 9)
        let sameEvening = warsawDate(year: 2026, month: 6, day: 15, hour: 23, minute: 30)
        XCTAssertEqual(EventsDateHeaderFormatter.title(for: sameEvening, now: now), "Dziś, 15.06")
        XCTAssertEqual(EventsDateHeaderFormatter.title(dayOffset: 0, now: now), "Dziś, 15.06")
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2026-06-15", now: now), "Dziś, 15.06")
        XCTAssertFalse(EventsDateHeaderFormatter.title(for: now, now: now).lowercased().contains("poniedziałek"))
        let decFirst = warsawDate(year: 2026, month: 12, day: 1, hour: 10)
        XCTAssertEqual(EventsDateHeaderFormatter.title(for: decFirst, now: decFirst), "Dziś, 1.12")
    }

    func testDateHeaderDayOneUsesJutroWithCompactDate() {
        let now = warsawDate(year: 2026, month: 6, day: 15, hour: 12)
        let tomorrow = warsawDate(year: 2026, month: 6, day: 16, hour: 18)
        XCTAssertEqual(EventsDateHeaderFormatter.title(for: tomorrow, now: now), "Jutro, 16.06")
        XCTAssertEqual(EventsDateHeaderFormatter.title(dayOffset: 1, now: now), "Jutro, 16.06")
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2026-06-16", now: now), "Jutro, 16.06")
        XCTAssertFalse(EventsDateHeaderFormatter.title(for: tomorrow, now: now).lowercased().contains("wtorek"))
        let decFirst = warsawDate(year: 2026, month: 12, day: 1, hour: 10)
        XCTAssertEqual(EventsDateHeaderFormatter.title(dayOffset: 1, now: decFirst), "Jutro, 2.12")
    }

    func testDateHeaderDayTwoPlusUsesCompactDateBeforeWeekdayAndNeverPojutrze() {
        let now = warsawDate(year: 2026, month: 6, day: 15, hour: 12)
        let dayTwoTitle = EventsDateHeaderFormatter.title(dayOffset: 2, now: now)
        let dayThreeTitle = EventsDateHeaderFormatter.title(isoDay: "2026-06-18", now: now)
        XCTAssertEqual(dayTwoTitle, "17.06, Środa")
        XCTAssertEqual(dayThreeTitle, "18.06, Czwartek")
        XCTAssertFalse(dayTwoTitle.lowercased().contains("pojutrze"))
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "bad-date", now: now), "bad-date")
    }

    func testDateHeaderStaysYearFreeAcrossYearBoundary() {
        let now = warsawDate(year: 2026, month: 11, day: 30, hour: 12)
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2026-12-15", now: now), "15.12, Wtorek")
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2027-01-15", now: now), "15.01, Piątek")
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2027-02-01", now: now), "1.02, Poniedziałek")
        XCTAssertEqual(EventsDateHeaderFormatter.title(isoDay: "2027-02-02", now: now), "2.02, Wtorek")
    }

    func testIsLocalListEventExcludesRestaurantsAndFood() throws {
        let eventPost = try makePost(id: "e1", category: "events", tags: ["muzyka"])
        let nilCategoryEvent = try makePost(id: "e2", category: nil, tags: nil)
        let restaurantPost = try makePost(id: "r1", category: "events", tags: ["restauracje"])
        let foodPost = try makePost(id: "f1", category: "food", tags: nil)
        XCTAssertTrue(eventPost.isLocalListEvent)
        XCTAssertTrue(nilCategoryEvent.isLocalListEvent)
        XCTAssertFalse(restaurantPost.isLocalListEvent)
        XCTAssertFalse(foodPost.isLocalListEvent)
    }

    func testEffectiveTagsParamFallsBackToVisibleTagsWhenOnlyRestaurantsSelected() {
        let visible = [
            TagPill(id: "muzyka", label: "Muzyka"),
            TagPill(id: "kino", label: "Kino"),
        ]
        XCTAssertNil(LocalEventsListViewModel.effectiveTagsParam(nil, visibleTags: visible))
        XCTAssertNil(LocalEventsListViewModel.effectiveTagsParam("", visibleTags: visible))
        XCTAssertEqual(LocalEventsListViewModel.effectiveTagsParam("restauracje", visibleTags: visible), "kino,muzyka")
        XCTAssertNil(LocalEventsListViewModel.effectiveTagsParam("restauracje", visibleTags: []))
        XCTAssertEqual(LocalEventsListViewModel.effectiveTagsParam("muzyka,restauracje", visibleTags: visible), "muzyka")
        XCTAssertEqual(LocalEventsListViewModel.effectiveTagsParam("sport,muzyka", visibleTags: visible), "sport,muzyka")
    }

    func testProviderSortRankOrdersTimedBeforeUnknownAndPrioritizesSources() throws {
        let earlyUnknownSource = try makePost(id: "p1", description: "Zebra: 18:00, Klub", source: nil)
        let lateLuma = try makePost(id: "p2", description: "Koncert: 21:00, Klub", source: "luma")
        let sameTimeGoing = try makePost(id: "p3", description: "Koncert: 19:00, Klub", source: "going")
        let sameTimeLuma = try makePost(id: "p4", description: "Koncert: 19:00, Klub", source: "luma")
        let sameTimeEventim = try makePost(id: "p5", description: "Koncert: 19:00, Klub", source: "eventim")
        let zeroZeroTime = try makePost(id: "p6", description: "Cały dzień: 00:00, Park", source: "luma")
        let missingTimeOther = try makePost(id: "p7", description: "Wystawa w parku", source: "going")
        let sorted = ProviderSortRank.sort([
            missingTimeOther,
            lateLuma,
            sameTimeEventim,
            zeroZeroTime,
            sameTimeGoing,
            earlyUnknownSource,
            sameTimeLuma,
        ])
        XCTAssertEqual(sorted.map(\.id), ["p1", "p4", "p3", "p5", "p2", "p6", "p7"])
    }

    func testProviderSortRankBreaksEqualTimeAndSourceByTitleThenId() throws {
        let beta = try makePost(id: "id-a", description: "Beta: 20:00, Klub", source: "going")
        let alphaTwo = try makePost(id: "id-2", description: "Alpha: 20:00, Klub", source: "going")
        let alphaOne = try makePost(id: "id-1", description: "Alpha: 20:00, Klub", source: "going")
        let showtimeOverride = try makePost(
            id: "id-early",
            description: "Gamma: 00:00, Kino",
            source: "helios",
            showtimes: ["00:00", "9:5"]
        )
        let sorted = ProviderSortRank.sort([beta, alphaTwo, alphaOne, showtimeOverride])
        XCTAssertEqual(sorted.map(\.id), ["id-early", "id-1", "id-2", "id-a"])
        XCTAssertEqual(ProviderSortRank.effectiveTime(for: showtimeOverride), "09:05")
        XCTAssertNil(ProviderSortRank.normalizedTime("00:00"))
        XCTAssertNil(ProviderSortRank.normalizedTime("25:99"))
    }

    func testProviderSortRankOrdersAllKnownRanks() {
        let ordered = [
            "luma", "going", "kupbilecik", "facebook", "meetup", "ebilet",
            "eventim", "maratonypolskie", "mtp", "residentadvisor", "ra",
            "ticketmaster", "helios", "multikino", "cinemacity", "other",
        ].map { ProviderSortRank.rank(for: $0) }
        XCTAssertLessThan(ordered[0], ordered[1])
        XCTAssertLessThan(ordered[1], ordered[2])
        XCTAssertLessThan(ordered[2], ordered[3])
        XCTAssertLessThan(ordered[3], ordered[4])
        XCTAssertLessThan(ordered[4], ordered[5])
        XCTAssertLessThan(ordered[5], ordered[6])
        XCTAssertLessThan(ordered[6], ordered[7])
        XCTAssertLessThan(ordered[7], ordered[8])
        XCTAssertLessThan(ordered[8], ordered[9])
        XCTAssertEqual(ordered[9], ordered[10])
        XCTAssertLessThan(ordered[10], ordered[11])
        XCTAssertLessThan(ordered[11], ordered[12])
        XCTAssertEqual(ordered[12], ordered[13])
        XCTAssertEqual(ordered[13], ordered[14])
        XCTAssertLessThan(ordered[14], ordered[15])
    }

    func testCityBreakCountrySectionsOrdersCountriesAndCitiesAlphabetically() {
        let cities = [
            makeCity(id: "valencia-es", namePl: "Walencja", countryCode: "ES"),
            makeCity(id: "barcelona-es", namePl: "Barcelona", countryCode: "ES"),
            makeCity(id: "alicante-es", namePl: "Alicante", countryCode: "ES"),
            makeCity(id: "paris-fr", namePl: "Paryż", countryCode: "FR"),
            makeCity(id: "rome-it", namePl: "Rzym", countryCode: "IT"),
            makeCity(id: "lisbon-pt", namePl: "Lizbona", countryCode: "PT"),
            makeCity(id: "london-gb", namePl: "Londyn", countryCode: "GB"),
        ]
        let sections = CityBreakCountrySection.sections(from: cities, language: "pl")
        XCTAssertEqual(sections.map(\.title), ["Francja", "Hiszpania", "Portugalia", "Wielka Brytania", "Włochy"])
        XCTAssertEqual(sections[1].cities.map(\.displayName), ["Alicante", "Barcelona", "Walencja"])
    }

    func testCityBreakRankedCitiesHandlesReachableNaNAndEmptyOriginsSafely() {
        let unreachableTop = makeCity(id: "u1", population: 9_000_000, reachable: false, costLocalUsd: 100, overall: 5.0)
        let nanCity = makeCity(id: "nan", namePl: "NanCity", population: 900_000, costLocalUsd: 1200, overall: .nan)
        let infCity = makeCity(id: "inf", namePl: "InfCity", population: 800_000, costLocalUsd: 1200, overall: .infinity)
        let validCity = makeCity(id: "ok", namePl: "OkCity", population: 400_000, costLocalUsd: 1200, overall: 4.2)
        let sorted = CityBreakCountrySection.rankedCities([unreachableTop, nanCity, infCity, validCity])
        XCTAssertEqual(sorted.map(\.id), ["ok", "nan", "inf", "u1"])
        let dest = Destination(iata: "FCO", name: "Fiumicino", city: "Rome", country: "Italy", lat: 41.8, lng: 12.2, providers: [.ryanair])
        let resolved = TripsViewModel.origin(for: dest, among: [], catalogue: CatalogueStore.shared.catalogue)
        XCTAssertFalse(resolved.iata.isEmpty)
    }

    func testPostEquatableReflectsStateMutations() throws {
        let base = try makePost(id: "p1", isSoldOut: false, showtimes: ["18:00"])
        let same = try makePost(id: "p1", isSoldOut: false, showtimes: ["18:00"])
        XCTAssertEqual(base, same)
        XCTAssertNotEqual(base, base.with(watched: true))
        XCTAssertNotEqual(base, base.with(liked: true))
        XCTAssertNotEqual(base, base.with(disliked: true))
        XCTAssertNotEqual(base, base.with(likesCount: 5))
        let soldOut = try makePost(id: "p1", isSoldOut: true, showtimes: ["18:00"])
        let moreShowtimes = try makePost(id: "p1", isSoldOut: false, showtimes: ["18:00", "20:00"])
        XCTAssertNotEqual(base, soldOut)
        XCTAssertNotEqual(base, moreShowtimes)
    }

    func testAllowedWebDomainsIncludesProviderHostsAndRejectsOthers() {
        XCTAssertTrue(AllowedWebDomains.isAllowed("eventim.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("WWW.EVENTIM.PL"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("awin1.com"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("www.awin1.com"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("mtp.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("facebook.com"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("m.facebook.com"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("fb.me"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("kupbilecik.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("goingapp.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("ebilet.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("ticketmaster.pl"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("ra.co"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("luma.com"))
        XCTAssertTrue(AllowedWebDomains.isAllowed("lu.ma"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("fakeeventim.pl"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("example.com"))
        XCTAssertFalse(AllowedWebDomains.isAllowed("google.com"))
    }

    func testExternalLinkTargetRoutesByDomainRoleAndShowtimeBooking() throws {
        let allowedEvent = try makePost(id: "e1", linkUrl: "https://www.eventim.pl/tickets")
        let externalEvent = try makePost(id: "e2", linkUrl: "https://example.org/tickets")
        let googleRun = try makePost(id: "r1", source: "maratonypolskie", linkUrl: "https://www.google.com/search?q=bieg")
        let directRun = try makePost(id: "r2", source: "maratonypolskie", linkUrl: "https://bieg.example.org/info")
        let restaurant = try makePost(id: "f1", tags: ["restauracje"], linkUrl: "https://bistro.example.org")
        let javascriptPost = try makePost(id: "bad1", linkUrl: "javascript:alert(1)")
        let cinemaPost = try makePost(
            id: "c1",
            source: "cinemacity",
            linkUrl: "https://www.cinema-city.pl/fallback",
            showtimes: ["18:00", "20:15"],
            showtimeBooking: [
                ["time": "20:15", "kind": "cinemacity", "params": ["order": "999", "cinema": "1074"]]
            ]
        )
        XCTAssertEqual(allowedEvent.externalLinkTarget(), .inApp(url: URL(string: "https://www.eventim.pl/tickets")!, allowAnyHost: false))
        XCTAssertEqual(externalEvent.externalLinkTarget(), .systemSafari(url: URL(string: "https://example.org/tickets")!))
        XCTAssertEqual(googleRun.externalLinkTarget(), .systemSafari(url: URL(string: "https://www.google.com/search?q=bieg")!))
        XCTAssertEqual(directRun.externalLinkTarget(), .inApp(url: URL(string: "https://bieg.example.org/info")!, allowAnyHost: true))
        XCTAssertEqual(restaurant.externalLinkTarget(), .inApp(url: URL(string: "https://bistro.example.org")!, allowAnyHost: true))
        XCTAssertNil(javascriptPost.externalLinkTarget())
        XCTAssertEqual(
            cinemaPost.externalLinkTarget(selectedShowtime: "20:15"),
            .inApp(url: URL(string: "https://tickets.cinema-city.pl/order/999?lang=pl&x-cinema=1074")!, allowAnyHost: false)
        )
        XCTAssertEqual(
            cinemaPost.externalLinkTarget(selectedShowtime: "18:00"),
            .inApp(url: URL(string: "https://www.cinema-city.pl/fallback")!, allowAnyHost: false)
        )
        let protocolRelative = try makePost(id: "bad-rel", linkUrl: "//evil.com/path")
        let tripleSlash = try makePost(id: "bad-slash", linkUrl: "https:////evil.com/path")
        XCTAssertNil(protocolRelative.externalLinkTarget())
        XCTAssertNil(tripleSlash.externalLinkTarget())
        XCTAssertNil(Post.normalizedWebURL("//evil.com/path"))
    }

    func testAffiliateRedirectUnwrapsParenthesizedDoubleEncodedAndAwinLinks() throws {
        let ebiletTD = try XCTUnwrap(URL(string: "https://pdt.tradedoubler.com/click?a(123)p(456)product(789)ttid(3)url(https%3A%2F%2Fwww.ebilet.pl%2Fmuzyka%2Frock%2Fshow)"))
        let goingDoubleTD = try XCTUnwrap(URL(string: "https://pdt.tradedoubler.com/click?a(123)p(456)URL(https%253A%252F%252Fwww.goingapp.pl%252Fwydarzenie%252Fkoncert)"))
        let nestedParenTD = try XCTUnwrap(URL(string: "https://pdt.tradedoubler.com/click?a(1)url(https://www.ebilet.pl/show(2026)/tickets)"))
        let queryTD = try XCTUnwrap(URL(string: "https://pdt.tradedoubler.com/click?a=1&url=https%3A%2F%2Fgoingapp.pl%2Ftest"))
        let awinEventim = try XCTUnwrap(URL(string: "https://www.awin1.com/cread.php?awinmid=11417&awinaffid=99&ued=https%3A%2F%2Fwww.eventim.pl%2Fevent%2F123"))
        let awinDouble = try XCTUnwrap(URL(string: "https://www.awin1.com/cread.php?ued=https%253A%252F%252Fwww.eventim.pl%252Fevent%252F456"))
        let awinOpaque = try XCTUnwrap(URL(string: "https://www.awin1.com/pclick.php?p=1&a=2&m=3"))
        let invalidTD = try XCTUnwrap(URL(string: "https://pdt.tradedoubler.com/click?a(1)myurl(https://evil.com)url(//evil.com/path)"))

        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: ebiletTD), "ebilet.pl")
        XCTAssertEqual(AffiliateRedirect.displayLabel(current: nil, fallback: ebiletTD), "ebilet.pl")
        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: goingDoubleTD), "goingapp.pl")
        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: nestedParenTD), "ebilet.pl")
        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: queryTD), "goingapp.pl")
        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: awinEventim), "eventim.pl")
        XCTAssertEqual(AffiliateRedirect.unwrappedHost(from: awinDouble), "eventim.pl")
        XCTAssertNil(AffiliateRedirect.unwrappedHost(from: awinOpaque))
        XCTAssertEqual(AffiliateRedirect.displayLabel(current: nil, fallback: awinOpaque), "Przekierowanie…")
        XCTAssertNil(AffiliateRedirect.unwrappedHost(from: invalidTD))
        XCTAssertTrue(AffiliateRedirect.isRedirectHost(ebiletTD))
        XCTAssertTrue(AffiliateRedirect.isRedirectHost(awinEventim))
        XCTAssertFalse(AffiliateRedirect.isDestination(URL(string: "about:blank")))
        XCTAssertFalse(AffiliateRedirect.isDestination(ebiletTD))
    }

    func testBrowserNavigationResponseAllowsCloudflareChallengeAndPostPaintErrors() throws {
        let targetURL = try XCTUnwrap(URL(string: "https://www.ebilet.pl/muzyka"))
        let cfChallenge = try XCTUnwrap(HTTPURLResponse(
            url: targetURL,
            statusCode: 403,
            httpVersion: nil,
            headerFields: ["cf-mitigated": "challenge"]
        ))
        let plain404 = try XCTUnwrap(HTTPURLResponse(
            url: targetURL,
            statusCode: 404,
            httpVersion: nil,
            headerFields: nil
        ))
        XCTAssertFalse(BrowserModel.shouldCancelNavigationResponse(isForMainFrame: true, response: cfChallenge, hasPaintedDestination: false))
        XCTAssertTrue(BrowserModel.shouldCancelNavigationResponse(isForMainFrame: true, response: plain404, hasPaintedDestination: false))
        XCTAssertFalse(BrowserModel.shouldCancelNavigationResponse(isForMainFrame: true, response: plain404, hasPaintedDestination: true))
        XCTAssertFalse(BrowserModel.shouldCancelNavigationResponse(isForMainFrame: false, response: plain404, hasPaintedDestination: false))
    }

    func testExternalSchemePolicyRestrictsSchemesByUserTap() throws {
        let webLinks = [
            "https://example.com",
            "HTTPS://EXAMPLE.COM/tickets",
            "http://example.com/info",
        ]
        for raw in webLinks {
            let url = try XCTUnwrap(URL(string: raw))
            XCTAssertTrue(ExternalSchemePolicy.canOpen(url, isUserLinkTap: true), raw)
            XCTAssertTrue(ExternalSchemePolicy.canOpen(url, isUserLinkTap: false), raw)
        }

        let userTapOnly = [
            "mailto:kontakt@example.com",
            "MAILTO:kontakt@example.com",
            "tel:+48123456789",
            "TEL:123456789",
        ]
        for raw in userTapOnly {
            let url = try XCTUnwrap(URL(string: raw))
            XCTAssertTrue(ExternalSchemePolicy.canOpen(url, isUserLinkTap: true), raw)
            XCTAssertFalse(ExternalSchemePolicy.canOpen(url, isUserLinkTap: false), raw)
        }

        let rejected = [
            "about:blank",
            "javascript:alert(1)",
            "data:text/html,hi",
            "file:///etc/passwd",
            "sms:+48123456789",
            "itms-services://?action=download-manifest&url=https://example.com/app.plist",
            "facetime:user@example.com",
            "myapp://steal",
            "https:///no-host",
            "https:////evil.com/path",
        ]
        for raw in rejected {
            let url = try XCTUnwrap(URL(string: raw))
            XCTAssertFalse(ExternalSchemePolicy.canOpen(url, isUserLinkTap: true), raw)
            XCTAssertFalse(ExternalSchemePolicy.canOpen(url, isUserLinkTap: false), raw)
        }
    }

    func testTravelCatalogueDecodesWithAndWithoutGeneratedAt() throws {
        let withTimestamp = try JSONDecoder().decode(
            TravelCatalogue.self,
            from: makeCatalogueJSON(generatedAt: "2026-12-07T09:20:33.100Z")
        )
        XCTAssertEqual(withTimestamp.generatedAt, "2026-12-07T09:20:33.100Z")
        XCTAssertEqual(withTimestamp.city(id: "kolobrzeg")?.airports, ["SZZ", "GDN"])

        let withoutTimestamp = try JSONDecoder().decode(
            TravelCatalogue.self,
            from: makeCatalogueJSON(generatedAt: nil)
        )
        XCTAssertNil(withoutTimestamp.generatedAt)
        XCTAssertEqual(withoutTimestamp.city(id: "kolobrzeg")?.airports, ["SZZ", "GDN"])
    }

    private func makeCatalogueJSON(generatedAt: String?) -> Data {
        let timestampField = generatedAt.map { "\"generatedAt\": \"\($0)\"," } ?? ""
        let raw = """
        {
          "version": "abc123",
          \(timestampField)
          "schemaVersion": 1,
          "minAppBuild": 36,
          "cities": [
            { "id": "kolobrzeg", "name": "Kołobrzeg", "lat": 54.1759, "lng": 15.5833, "airports": ["SZZ", "GDN"] }
          ],
          "airports": [
            { "iata": "SZZ", "name": "Szczecin", "city": "Szczecin", "country": "PL", "lat": 53.5847, "lng": 14.9022 }
          ],
          "destinations": {
            "SZZ": [
              { "iata": "STN", "name": "Stansted", "city": "London", "country": "GB", "lat": 51.885, "lng": 0.235, "providers": ["ryanair"] }
            ]
          }
        }
        """
        return Data(raw.utf8)
    }

    func testCityThumbStoreConcurrentLoadAndCancel() async {
        let urls = Bundle.main.urls(forResourcesWithExtension: "webp", subdirectory: "CityThumbs") ?? []
        XCTAssertGreaterThanOrEqual(urls.count, 40)
        let ids = Array(urls.prefix(48)).map { $0.deletingPathExtension().lastPathComponent }
        let tasks = ids.map { id in
            Task { await CityThumbStore.load(id) }
        }
        cancelOddTasks(tasks)
        let loaded = await collectOptionalImages(tasks)
        XCTAssertEqual(loaded.count, ids.count)
    }

    func testRemoteImageStoreConcurrentLoadAndCancel() async {
        let pngData = makeTinyPNGData()
        registerVerifyStub { request in
            (Self.okResponse(for: request), pngData)
        }
        let urls = (0..<40).compactMap { index in
            URL(string: "https://api.panperyskop.app/verify-img/\(index).png")
        }
        let tasks = urls.map { url in
            Task { await RemoteImageStore.shared.load(url) }
        }
        cancelOddTasks(tasks)
        let loaded = await collectOptionalImages(tasks)
        XCTAssertEqual(loaded.count, urls.count)
    }

    func testLocalEventsListViewModelClampsStartDayOffsetAndLazyPaginates() async throws {
        let recorder = RequestRecorder()
        let dayTwoIso = dayIsoString(offset: 2)
        let dayTenIso = dayIsoString(offset: 10)
        let dayTwoMs = dayRangeStartMs(offset: 2) + 36_000_000
        let dayTenMs = dayRangeStartMs(offset: 10) + 36_000_000
        let pageOnePayload = try encodeFeedPageJSON(
            [makePostDict(id: "d2-1", description: "Koncert Jazzowy: 19:30, Stodoła", createdAtMs: dayTwoMs, tags: ["muzyka"])],
            nextCursor: "cursor-page-2",
            hasMore: true
        )
        let pageTwoPayload = try encodeFeedPageJSON(
            [makePostDict(id: "d10-1", description: "Festiwal Kina: 20:00, Kinoteka", createdAtMs: dayTenMs, tags: ["kino"])],
            nextCursor: nil,
            hasMore: false
        )
        let kinoOnlyPayload = try encodeFeedPageJSON(
            [makePostDict(id: "d10-1", description: "Festiwal Kina: 20:00, Kinoteka", createdAtMs: dayTenMs, tags: ["kino"])],
            nextCursor: nil,
            hasMore: false
        )
        let emptyPagePayload = try encodeFeedPageJSON([], nextCursor: nil, hasMore: false)
        let tagCountsPayload = Data(#"{"total":2,"counts":[{"tag":"muzyka","count":1},{"tag":"kino","count":1}]}"#.utf8)
        let calendarPayload = Data(#"{"days":[{"day":"\#(dayTwoIso)","count":1},{"day":"\#(dayTenIso)","count":1}]}"#.utf8)
        registerVerifyStub { request in
            Self.routeLocalLazyStub(
                request: request,
                recorder: recorder,
                dayTwoIso: dayTwoIso,
                pageOnePayload: pageOnePayload,
                pageTwoPayload: pageTwoPayload,
                kinoOnlyPayload: kinoOnlyPayload,
                emptyPagePayload: emptyPagePayload,
                tagCountsPayload: tagCountsPayload,
                calendarPayload: calendarPayload
            )
        }
        let vm = LocalEventsListViewModel()
        let city = CatalogueStore.shared.defaultCity
        vm.loadIfNeeded(city: city, tags: nil, dayRange: DayRange(startOffset: -5, endOffset: nil))
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore && !vm.sections.isEmpty }
        XCTAssertEqual(recorder.count(for: "/stories"), 1)
        XCTAssertEqual(recorder.fromDays(for: "/stories").first, dayIsoString(offset: 0))
        XCTAssertEqual(recorder.toDays(for: "/stories").first, dayIsoString(offset: LocalEventsListViewModel.maxDayOffset))
        XCTAssertTrue(vm.hasMore)
        XCTAssertEqual(vm.sections.map(\.isoDay), [dayTwoIso])
        await waitUntil { vm.availableDayCounts[dayTenIso] == 1 && vm.tagCounts["muzyka"] == 1 }
        XCTAssertEqual(vm.availableDayCounts[dayTwoIso], 1)
        vm.loadIfNeeded(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertEqual(recorder.count(for: "/stories"), 1)
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        await waitUntil { !vm.isLoadingMore && !vm.hasMore }
        XCTAssertEqual(recorder.count(for: "/stories"), 2)
        XCTAssertEqual(recorder.cursors(for: "/stories"), ["cursor-page-2"])
        XCTAssertEqual(vm.sections.map(\.isoDay), [dayTwoIso, dayTenIso])
        vm.syncTags(["kino"])
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore && vm.sections.map(\.isoDay) == [dayTenIso] }
        XCTAssertEqual(recorder.tags(for: "/stories").last, "kino")
        XCTAssertEqual(vm.tagCounts["muzyka"], 1)
        vm.loadIfNeeded(city: city, tags: "kino", dayRange: DayRange(startOffset: 2, endOffset: 10))
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore }
        XCTAssertEqual(recorder.fromDays(for: "/stories").last, dayTwoIso)
        XCTAssertEqual(recorder.toDays(for: "/stories").last, dayTenIso)
        XCTAssertEqual(recorder.fromDays(for: "/stories/tag-counts").last, dayTwoIso)
        XCTAssertEqual(recorder.toDays(for: "/stories/tag-counts").last, dayTenIso)
        vm.loadIfNeeded(city: city, tags: "kino", dayRange: DayRange(startOffset: 999, endOffset: nil))
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore }
        XCTAssertEqual(recorder.fromDays(for: "/stories").last, dayIsoString(offset: LocalEventsListViewModel.maxDayOffset))
        XCTAssertEqual(recorder.toDays(for: "/stories").last, dayIsoString(offset: LocalEventsListViewModel.maxDayOffset))
    }

    func testEuropaEventsListLazyCursorHandlesSparseEmptyPagesAndLoadsMore() async throws {
        clearPrefs(Self.tripsPrefsKeys)
        let recorder = RequestRecorder()
        let page1Events = makeSyntheticTravelEvents(prefix: "p1", count: 12, startDayOffset: 3)
        let page2Events = makeSyntheticTravelEvents(prefix: "p2", count: 10, startDayOffset: 20)
        let page3Events = makeSyntheticTravelEvents(prefix: "p3", count: 8, startDayOffset: 180)
        let emptyIntermediate = try encodeEventsPageJSON([], nextCursor: "cur-1", hasMore: true)
        let batch1PartA = try encodeEventsPageJSON(page1Events, nextCursor: "cur-2", hasMore: true)
        let batch1PartB = try encodeEventsPageJSON(page2Events, nextCursor: "cur-3", hasMore: true)
        let batch2Tail = try encodeEventsPageJSON(page3Events, nextCursor: nil, hasMore: false)
        registerVerifyStub { request in
            Self.routeSparseEuropaStub(
                request: request,
                recorder: recorder,
                emptyIntermediate: emptyIntermediate,
                batch1PartA: batch1PartA,
                batch1PartB: batch1PartB,
                batch2Tail: batch2Tail
            )
        }
        let tripsVM = TripsViewModel()
        let listVM = EuropaEventsListViewModel()
        await listVM.loadIfNeeded(using: tripsVM, language: "pl")
        XCTAssertEqual(recorder.count(for: "/travel/events"), 3)
        XCTAssertTrue(listVM.hasMore)
        XCTAssertTrue(listVM.hasLoadedCalendarCounts)
        XCTAssertEqual(listVM.maxCountedIsoDay, dayIsoString(offset: 20))
        XCTAssertEqual(listVM.sections.flatMap(\.events).count, 22)
        listVM.loadMoreIfNeeded(using: tripsVM, language: "pl")
        await waitUntil { !listVM.isLoadingMore && !listVM.hasMore }
        XCTAssertEqual(recorder.count(for: "/travel/events"), 4)
        XCTAssertEqual(recorder.cursors(for: "/travel/events").last, "cur-3")
        XCTAssertEqual(listVM.sections.flatMap(\.events).count, 30)
        XCTAssertFalse(listVM.hasMore)
        XCTAssertTrue(listVM.hasLoadedCalendarCounts)
        XCTAssertNil(listVM.maxCountedIsoDay)
    }

    func testLocalLoadMoreDeduplicatesSynchronousBurst() async throws {
        let recorder = RequestRecorder()
        let dayZeroMs = dayRangeStartMs(offset: 0) + 36_000_000
        let dayFiveMs = dayRangeStartMs(offset: 5) + 36_000_000
        let pageOne = try encodeFeedPageJSON(
            [makePostDict(id: "b1", description: "Koncert 1: 19:00, Klub", createdAtMs: dayZeroMs, tags: ["muzyka"])],
            nextCursor: "cur-burst-2",
            hasMore: true
        )
        let pageTwo = try encodeFeedPageJSON(
            [makePostDict(id: "b2", description: "Koncert 2: 20:00, Klub", createdAtMs: dayFiveMs, tags: ["muzyka"])],
            nextCursor: nil,
            hasMore: false
        )
        let emptyMeta = Data(#"{"days":[],"total":0,"counts":[]}"#.utf8)
        registerVerifyStub { request in
            Self.routeBurstStub(
                request: request,
                recorder: recorder,
                pageOne: pageOne,
                pageTwo: pageTwo,
                emptyMeta: emptyMeta
            )
        }
        let vm = LocalEventsListViewModel()
        let city = CatalogueStore.shared.defaultCity
        vm.loadIfNeeded(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertTrue(vm.isInitialLoading)
        vm.loadIfNeeded(city: city, tags: nil, dayRange: .defaultOpen)
        await waitUntil { !vm.isInitialLoading && vm.hasMore }
        XCTAssertEqual(recorder.count(for: "/stories"), 1)
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertTrue(vm.isLoadingMore)
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        await waitUntil { !vm.isLoadingMore && !vm.hasMore }
        XCTAssertEqual(recorder.count(for: "/stories"), 2)
        XCTAssertEqual(recorder.cursors(for: "/stories"), ["cur-burst-2"])
        XCTAssertEqual(vm.sections.count, 2)
    }

    func testLocalLoadMoreFailureLatchesUntilRetryLoadMore() async throws {
        let recorder = RequestRecorder()
        let failureSwitch = FailureSwitch(shouldFail: true)
        let dayZeroMs = dayRangeStartMs(offset: 0) + 36_000_000
        let dayEightMs = dayRangeStartMs(offset: 8) + 36_000_000
        let pageOne = try encodeFeedPageJSON(
            [makePostDict(id: "f1", description: "Start: 18:00, Klub", createdAtMs: dayZeroMs, tags: ["muzyka"])],
            nextCursor: "cur-retry-2",
            hasMore: true
        )
        let pageTwo = try encodeFeedPageJSON(
            [makePostDict(id: "f2", description: "Recovered: 20:00, Klub", createdAtMs: dayEightMs, tags: ["muzyka"])],
            nextCursor: nil,
            hasMore: false
        )
        let emptyMeta = Data(#"{"days":[],"total":0,"counts":[]}"#.utf8)
        registerVerifyStub { request in
            Self.routeRetryLoadMoreStub(
                request: request,
                recorder: recorder,
                failureSwitch: failureSwitch,
                pageOne: pageOne,
                pageTwo: pageTwo,
                emptyMeta: emptyMeta
            )
        }
        let vm = LocalEventsListViewModel()
        let city = CatalogueStore.shared.defaultCity
        vm.loadIfNeeded(city: city, tags: nil, dayRange: .defaultOpen)
        await waitUntil { !vm.isInitialLoading && vm.hasMore }
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertTrue(vm.isLoadingMore)
        await waitUntil(attempts: 120) { !vm.isLoadingMore }
        XCTAssertTrue(vm.hasLoadMoreFailed)
        XCTAssertTrue(vm.hasMore)
        let cursorAttemptsBeforeBlocked = recorder.cursors(for: "/stories").count
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        vm.loadMore(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertFalse(vm.isLoadingMore)
        try? await Task.sleep(for: .milliseconds(80))
        XCTAssertEqual(recorder.cursors(for: "/stories").count, cursorAttemptsBeforeBlocked)
        failureSwitch.setShouldFail(false)
        vm.retryLoadMore(city: city, tags: nil, dayRange: .defaultOpen)
        XCTAssertFalse(vm.hasLoadMoreFailed)
        XCTAssertTrue(vm.isLoadingMore)
        await waitUntil { !vm.isLoadingMore && !vm.hasMore }
        XCTAssertFalse(vm.hasLoadMoreFailed)
        XCTAssertEqual(vm.sections.count, 2)
    }

    func testEuropaLoadMoreSetsLoadingSynchronouslyAndDeduplicatesBurst() async throws {
        clearPrefs(Self.tripsPrefsKeys)
        let recorder = RequestRecorder()
        let page1Events = makeSyntheticTravelEvents(prefix: "eb1", count: 12, startDayOffset: 3)
        let page2Events = makeSyntheticTravelEvents(prefix: "eb2", count: 10, startDayOffset: 20)
        let page3Events = makeSyntheticTravelEvents(prefix: "eb3", count: 8, startDayOffset: 180)
        let emptyIntermediate = try encodeEventsPageJSON([], nextCursor: "cur-1", hasMore: true)
        let batch1PartA = try encodeEventsPageJSON(page1Events, nextCursor: "cur-2", hasMore: true)
        let batch1PartB = try encodeEventsPageJSON(page2Events, nextCursor: "cur-3", hasMore: true)
        let batch2Tail = try encodeEventsPageJSON(page3Events, nextCursor: nil, hasMore: false)
        registerVerifyStub { request in
            Self.routeSparseEuropaStub(
                request: request,
                recorder: recorder,
                emptyIntermediate: emptyIntermediate,
                batch1PartA: batch1PartA,
                batch1PartB: batch1PartB,
                batch2Tail: batch2Tail
            )
        }
        let tripsVM = TripsViewModel()
        let listVM = EuropaEventsListViewModel()
        await listVM.loadIfNeeded(using: tripsVM, language: "pl")
        XCTAssertEqual(recorder.count(for: "/travel/events"), 3)
        XCTAssertTrue(listVM.hasMore)
        listVM.loadMoreIfNeeded(using: tripsVM, language: "pl")
        XCTAssertTrue(listVM.isLoadingMore)
        listVM.loadMoreIfNeeded(using: tripsVM, language: "pl")
        listVM.loadMoreIfNeeded(using: tripsVM, language: "pl")
        await waitUntil { !listVM.isLoadingMore && !listVM.hasMore }
        XCTAssertEqual(recorder.count(for: "/travel/events"), 4)
        XCTAssertEqual(recorder.cursors(for: "/travel/events").last, "cur-3")
    }

    func testLocalNarrowedDayRangePreservesFull365DayCalendarCounts() async throws {
        let recorder = RequestRecorder()
        let todayIso = dayIsoString(offset: 0)
        let tomorrowIso = dayIsoString(offset: 1)
        let day30Iso = dayIsoString(offset: 30)
        let futureIso = dayIsoString(offset: 200)
        let offset197Iso = dayIsoString(offset: 197)
        let horizonEndIso = dayIsoString(offset: LocalEventsListViewModel.maxDayOffset)
        let futureMs = dayRangeStartMs(offset: 200) + 36_000_000
        let feedPayload = try encodeFeedPageJSON(
            [makePostDict(id: "fut-1", description: "Festiwal 2027: 19:00, Park", createdAtMs: futureMs, tags: ["muzyka"])],
            nextCursor: nil,
            hasMore: false
        )
        let allCalendarDays: [(String, Int)] = [
            (todayIso, 5),
            (tomorrowIso, 3),
            (futureIso, 2),
        ]
        registerVerifyStub { request in
            Self.routeCalendarRangeStub(
                request: request,
                recorder: recorder,
                feedPayload: feedPayload,
                allCalendarDays: allCalendarDays
            )
        }
        let city = CatalogueStore.shared.defaultCity
        let vm = LocalEventsListViewModel()
        vm.loadIfNeeded(city: city, tags: nil, dayRange: .defaultOpen)
        await waitUntil { !vm.isInitialLoading && vm.availableDayCounts[todayIso] == 5 }
        XCTAssertEqual(vm.availableDayCounts.count, 3)
        XCTAssertEqual(recorder.count(for: "/stories/calendar"), 1)
        vm.loadIfNeeded(city: city, tags: nil, dayRange: DayRange(startOffset: 0, endOffset: 30))
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore }
        XCTAssertEqual(recorder.fromDays(for: "/stories").last, todayIso)
        XCTAssertEqual(recorder.toDays(for: "/stories").last, day30Iso)
        XCTAssertEqual(recorder.toDays(for: "/stories/tag-counts").last, day30Iso)
        XCTAssertEqual(vm.availableDayCounts[todayIso], 5)
        XCTAssertEqual(vm.availableDayCounts[tomorrowIso], 3)
        XCTAssertEqual(vm.availableDayCounts[futureIso], 2)
        XCTAssertEqual(recorder.count(for: "/stories/calendar"), 1)
        vm.loadIfNeeded(city: city, tags: nil, dayRange: DayRange(startOffset: 197, endOffset: nil))
        await waitUntil { !vm.isInitialLoading && !vm.isLoadingMore }
        XCTAssertEqual(recorder.fromDays(for: "/stories").last, offset197Iso)
        XCTAssertEqual(recorder.toDays(for: "/stories").last, horizonEndIso)
        XCTAssertEqual(vm.availableDayCounts[todayIso], 5)
        XCTAssertEqual(vm.availableDayCounts[tomorrowIso], 3)
        XCTAssertEqual(vm.availableDayCounts[futureIso], 2)
        XCTAssertEqual(recorder.count(for: "/stories/calendar"), 1)
        let freshVM = LocalEventsListViewModel()
        freshVM.loadIfNeeded(city: city, tags: nil, dayRange: DayRange(startOffset: 0, endOffset: 30))
        await waitUntil { !freshVM.isInitialLoading && freshVM.availableDayCounts[todayIso] == 5 }
        XCTAssertEqual(recorder.fromDays(for: "/stories/calendar").last, todayIso)
        XCTAssertEqual(recorder.toDays(for: "/stories/calendar").last, horizonEndIso)
        XCTAssertEqual(recorder.fromDays(for: "/stories").last, todayIso)
        XCTAssertEqual(recorder.toDays(for: "/stories").last, day30Iso)
        XCTAssertEqual(freshVM.availableDayCounts[todayIso], 5)
        XCTAssertEqual(freshVM.availableDayCounts[tomorrowIso], 3)
        XCTAssertEqual(freshVM.availableDayCounts[futureIso], 2)
    }

    func testLocalEventsListViewStickyFilterAndFullWidthMultiShowtimeCards() async throws {
        clearPrefs(Self.mapPrefsKeys)
        let day0 = dayIsoString(offset: 0)
        let day1 = dayIsoString(offset: 1)
        let day0Ms = dayRangeStartMs(offset: 0) + 43_200_000
        let day1Ms = dayRangeStartMs(offset: 1) + 43_200_000
        let feedPayload = try encodeFeedPageJSON([
            makePostDict(
                id: "multi-1",
                description: "Festiwal Kina: 18:30, Kinoteka",
                createdAtMs: day0Ms,
                tags: ["kino"],
                source: "cinemacity",
                showtimes: ["18:30", "21:00"]
            ),
            makePostDict(
                id: "single-1",
                description: "Dawid Podsiadło na żywo: 20:00, PGE Narodowy",
                createdAtMs: day0Ms,
                tags: ["muzyka"],
                isSponsored: true,
                source: "ebilet"
            ),
            makePostDict(
                id: "sold-1",
                description: "Gala Stand-up: 21:30, Teatr Palladium",
                createdAtMs: day0Ms,
                tags: ["imprezy"],
                isSoldOut: true,
                source: "going"
            ),
            makePostDict(
                id: "day1-1",
                description: "Noc Muzeów w Warszawie: 00:00, Centrum",
                createdAtMs: day1Ms,
                tags: ["kultura"],
                source: "facebook"
            ),
        ], nextCursor: nil, hasMore: false)
        let emptyPayload = Data("{\"stories\":[],\"next_cursor\":null,\"has_more\":false}".utf8)
        let tagsPayload = Data("""
        {"tags":[
          {"id":"muzyka","label":"Koncerty"},
          {"id":"kino","label":"Kino"},
          {"id":"imprezy","label":"Imprezy"},
          {"id":"kultura","label":"Kultura"},
          {"id":"sport","label":"Sport"},
          {"id":"restauracje","label":"Restauracje"}
        ]}
        """.utf8)
        registerVerifyStub { request in
            Self.routeLocalStub(
                request: request,
                tagsPayload: tagsPayload,
                day0: day0,
                day1: day1,
                feedPayload: feedPayload,
                emptyPayload: emptyPayload
            )
        }
        let mapVM = MapViewModel()
        let listVM = LocalEventsListViewModel()
        await waitUntil { !mapVM.tags.isEmpty }
        let view = LocalEventsListView(
            mapViewModel: mapVM,
            listViewModel: listVM,
            dayRange: .defaultOpen,
            onCityTap: {},
            onDayTap: {},
            onSelectPost: { _, _ in }
        )
        let result = await renderAndSnapshot(view) {
            !listVM.sections.isEmpty && !listVM.isInitialLoading && !listVM.isLoadingMore
        }
        let scrollViews = result.views.compactMap { $0 as? UIScrollView }
        let horizontalFilterBars = scrollViews.filter { $0.frame.height > 25 && $0.frame.height < 120 && $0.frame.width > 300 }
        XCTAssertFalse(horizontalFilterBars.isEmpty)
        XCTAssertEqual(listVM.tagCounts["muzyka"], 1)
        XCTAssertEqual(listVM.tagCounts["kino"], 1)
        XCTAssertEqual(listVM.tagCounts["imprezy"], 1)
        XCTAssertEqual(listVM.tagCounts["kultura"], 1)
        XCTAssertTrue(result.labels.contains { $0.contains("Warszawa") })
        XCTAssertTrue(result.labels.contains { $0.contains("Od dziś") })
        XCTAssertTrue(result.labels.contains { $0.contains("Dziś") })
        XCTAssertTrue(result.labels.contains { $0.contains("Imprezy") })
        XCTAssertTrue(result.labels.contains { $0.uppercased().contains("KONCERTY") })
        XCTAssertTrue(result.labels.contains { $0.contains("18:30") })
        XCTAssertTrue(result.labels.contains { $0.contains("WYPRZEDANE") })
        XCTAssertFalse(result.labels.contains { $0.uppercased().contains("SPONSOROWANE") })
        XCTAssertFalse(result.labels.contains { $0.lowercased().contains("termin") })
        XCTAssertFalse(result.labels.contains { $0.contains("21:00") })
        try assertCompactClockThumbnailAndNoCardScroll()
        result.window.isHidden = true
    }

    func testEuropaEventCountryGroupOrdersCountriesAlphabeticallyInPolish() {
        let baseMs = Int64(Date().timeIntervalSince1970 * 1000)
        let ukEvent = TravelEvent(
            provider: "espn",
            external_id: "uk-1",
            title: "Arsenal vs Chelsea",
            lat: 51.5,
            lng: -0.1,
            city: "Londyn",
            country: "United Kingdom",
            start_ms: baseMs,
            tag: TripsViewModel.TravelTag.football.rawValue,
            link: nil,
            meta: #"{"countryCode":"GB","time":"20:00"}"#,
            reachableAirports: ["STN"],
            reachableCarriers: nil
        )
        let italyLate = TravelEvent(
            provider: "espn",
            external_id: "it-2",
            title: "Milan vs Inter",
            lat: 45.4,
            lng: 9.1,
            city: "Mediolan",
            country: "Italy",
            start_ms: baseMs + 3_600_000,
            tag: TripsViewModel.TravelTag.football.rawValue,
            link: nil,
            meta: #"{"countryCode":"IT","time":"20:45"}"#,
            reachableAirports: ["BGY"],
            reachableCarriers: nil
        )
        let spainEvent = TravelEvent(
            provider: "maratonypolskie",
            external_id: "es-1",
            title: "Bieg Madryt",
            lat: 40.4,
            lng: -3.7,
            city: "Madryt",
            country: "Spain",
            start_ms: baseMs,
            tag: TripsViewModel.TravelTag.runs.rawValue,
            link: nil,
            meta: #"{"countryCode":"ES","time":"09:00"}"#,
            reachableAirports: ["MAD"],
            reachableCarriers: nil
        )
        let italyEarly = TravelEvent(
            provider: "espn",
            external_id: "it-1",
            title: "Roma vs Lazio",
            lat: 41.9,
            lng: 12.4,
            city: "Rzym",
            country: "Italy",
            start_ms: baseMs,
            tag: TripsViewModel.TravelTag.football.rawValue,
            link: nil,
            meta: #"{"countryCode":"IT","time":"18:00"}"#,
            reachableAirports: ["CIA"],
            reachableCarriers: nil
        )
        let groups = EuropaEventCountryGroup.groups(
            from: [ukEvent, italyEarly, spainEvent, italyLate],
            language: "pl"
        )
        XCTAssertEqual(groups.map(\.title), ["Hiszpania", "Wielka Brytania", "Włochy"])
        XCTAssertEqual(groups[2].events.map(\.external_id), ["it-1", "it-2"])
        let flatItems = EuropaEventCountryGroup.sectionItems(
            from: [ukEvent, italyEarly, spainEvent, italyLate],
            sectionId: "2026-11-26",
            language: "pl",
            isLastSection: false
        )
        XCTAssertEqual(flatItems.count, 7)
    }

    func testEuropaViewsSortSheetAndVisualScreenshots() async throws {
        clearPrefs(Self.tripsPrefsKeys)
        let sampleCities = makeShowcaseCities()
        await prewarmCityThumbs(sampleCities)
        let cityIds = sampleCities.map(\.id)
        let matchTimeMs = Int64(Date().timeIntervalSince1970 * 1000)
        let day0Iso = dayIsoString(offset: 0)
        let day1Iso = dayIsoString(offset: 1)
        let matchMeta = #"{"time":"20:45","date":"\#(day0Iso)","league":"UEFA Champions League","homeCode":"ARS","awayCode":"RMA","homeColor":"EF0107","awayColor":"FEBE10","countryCode":"GB"}"#
        let runMeta = #"{"time":"09:00","date":"\#(day1Iso)","distances":["5 km","10 km","Półmaraton"],"countryCode":"ES"}"#
        let matchEvent = TravelEvent(
            provider: "espn",
            external_id: "m1",
            title: "Arsenal vs Real Madrid",
            lat: 51.5549,
            lng: -0.1084,
            city: "Londyn",
            country: "United Kingdom",
            start_ms: matchTimeMs,
            tag: TripsViewModel.TravelTag.football.rawValue,
            link: "https://example.com/match",
            meta: matchMeta,
            reachableAirports: ["LHR"],
            reachableCarriers: ["LHR": ["ryanair", "wizzair"]],
            venueIsAirport: false
        )
        let runEvent = TravelEvent(
            provider: "maratonypolskie",
            external_id: "r1",
            title: "Maraton Walencja",
            lat: 39.4699,
            lng: -0.3763,
            city: "Walencja",
            country: "Spain",
            start_ms: matchTimeMs + 86_400_000,
            tag: TripsViewModel.TravelTag.runs.rawValue,
            link: "https://example.com/run",
            meta: runMeta,
            reachableAirports: ["VLC"],
            reachableCarriers: ["VLC": ["ryanair"]],
            venueIsAirport: false
        )
        let citiesPayload = try JSONEncoder().encode(TravelCitiesResponse(cities: sampleCities))
        let day0From = dayRangeStartMs(offset: 0)
        let day0To = dayRangeEndMs(offset: 0)
        let day1From = dayRangeStartMs(offset: 1)
        let day1To = dayRangeEndMs(offset: 1)
        let day0EventsPayload = try encodeEventsJSON([matchEvent])
        let day1EventsPayload = try encodeEventsJSON([runEvent])
        let bothEventsPayload = try encodeEventsJSON([matchEvent, runEvent])
        let emptyEventsPayload = Data(#"{"events":[],"enriched":true}"#.utf8)
        registerVerifyStub { request in
            Self.routeEuropaStub(
                request: request,
                citiesPayload: citiesPayload,
                day0From: day0From,
                day0To: day0To,
                day1From: day1From,
                day1To: day1To,
                day0EventsPayload: day0EventsPayload,
                day1EventsPayload: day1EventsPayload,
                bothEventsPayload: bothEventsPayload,
                emptyEventsPayload: emptyEventsPayload
            )
        }
        let mapVM = MapViewModel()
        let tripsVM = TripsViewModel()
        await waitUntil { tripsVM.cities.count == cityIds.count }
        let mixedScreen = EventsListScreen(
            mapViewModel: mapVM,
            tripsViewModel: tripsVM,
            category: .trips,
            onSelectCity: { _ in },
            isShowingSublist: .constant(false),
            popToRootToken: 0
        )
        let mixedResult = await renderAndSnapshot(
            mixedScreen,
            settleSeconds: 0.65
        )
        XCTAssertTrue(mixedResult.labels.contains { $0.contains("City Break") })
        XCTAssertTrue(mixedResult.labels.contains { $0.contains("Zobacz więcej (5)") })
        XCTAssertTrue(mixedResult.labels.contains { $0.contains("Wielka Brytania") })
        XCTAssertFalse(mixedResult.labels.contains { $0 == TripsViewModel.TravelTag.citybreak.label })
        XCTAssertFalse(mixedResult.labels.contains { $0.contains("Polecane kierunki") })
        XCTAssertFalse(mixedResult.labels.contains { $0.contains("Koszta życia") })
        XCTAssertFalse(mixedResult.labels.contains { $0.lowercased().contains("ryanair") })
        assertZeroBannedLabels(in: mixedResult.labels)
        mixedResult.window.isHidden = true

        tripsVM.toggleTag("biegi")
        tripsVM.toggleTag("pilka-nozna")
        let fallbackEventsResult = await renderAndSnapshot(
            mixedScreen,
            settleSeconds: 0.35
        )
        XCTAssertFalse(fallbackEventsResult.views.isEmpty)
        XCTAssertTrue(fallbackEventsResult.labels.contains { $0.contains("City Break") })
        XCTAssertTrue(fallbackEventsResult.labels.contains { $0.contains("Barcelona") })
        assertZeroBannedLabels(in: fallbackEventsResult.labels)
        fallbackEventsResult.window.isHidden = true
        tripsVM.toggleTag("biegi")
        tripsVM.toggleTag("pilka-nozna")

        let cityBreakView = CityBreakListView(
            tripsViewModel: tripsVM,
            onCityTap: {},
            onDayTap: {},
            onBack: {}
        )
        let cityBreakResult = await renderAndSnapshot(
            cityBreakView,
            settleSeconds: 0.4
        )
        XCTAssertTrue(cityBreakResult.labels.contains { $0.contains("City Break") })
        XCTAssertTrue(cityBreakResult.labels.contains { $0.contains("Kraje") })
        XCTAssertTrue(cityBreakResult.labels.contains { $0.contains("Francja") })
        XCTAssertTrue(cityBreakResult.labels.contains { $0.contains("Hiszpania") })
        XCTAssertTrue(cityBreakResult.labels.contains { $0.contains("Barcelona") })
        XCTAssertFalse(cityBreakResult.labels.contains { $0.contains("Polecane kierunki") })
        XCTAssertFalse(cityBreakResult.labels.contains { $0.lowercased().contains("ryanair") })
        assertZeroBannedLabels(in: cityBreakResult.labels)
        cityBreakResult.window.isHidden = true

        let sections = CityBreakCountrySection.sections(from: sampleCities, language: "pl")
        let filterSheet = CityBreakCountryFilterSheet(
            sections: sections,
            initialSelectedIds: Set(sections.map(\.id))
        ) { _ in }
        let sheetResult = await renderAndSnapshot(
            filterSheet,
            size: CGSize(width: 393, height: 600),
            settleSeconds: 0.25
        )
        XCTAssertTrue(sheetResult.labels.contains { $0.contains("Anuluj") })
        XCTAssertTrue(sheetResult.labels.contains { $0.contains("Zatwierdź") })
        XCTAssertTrue(sheetResult.labels.contains { $0.contains("Hiszpania") })
        sheetResult.window.isHidden = true

        let standaloneCards = VStack(spacing: Theme.Spacing.m) {
            EuropaCityRowCard(
                city: sampleCities[0],
                originIatas: ["WAW", "WMI"]
            ) {}
            EuropaEventRowCard(event: matchEvent) {}
            EuropaEventRowCard(event: runEvent) {}
        }
        .padding(Theme.Spacing.l)
        .background(Color(.systemGroupedBackground))
        let cardsWindow = await renderAndSnapshot(
            standaloneCards,
            size: CGSize(width: 393, height: 420),
            settleSeconds: 0.25
        )
        XCTAssertTrue(cardsWindow.labels.contains { $0.contains("Barcelona") })
        XCTAssertTrue(cardsWindow.labels.contains { $0.contains("Arsenal") })
        XCTAssertTrue(cardsWindow.labels.contains { $0.contains("Maraton") })
        XCTAssertFalse(cardsWindow.labels.contains { $0.lowercased().contains("ryanair") })
        assertZeroBannedLabels(in: cardsWindow.labels)
        cardsWindow.window.isHidden = true

        tripsVM.selectGroup(posts: [], cities: [sampleCities[0]])
        let clusterResult = await renderAndSnapshot(
            ClusterSheet(viewModel: tripsVM),
            size: CGSize(width: 393, height: 700),
            settleSeconds: 0.45
        )
        XCTAssertFalse(clusterResult.views.isEmpty)
        clusterResult.window.isHidden = true
    }

    private func assertCompactClockThumbnailAndNoCardScroll() throws {
        let post = try makePost(
            id: "width-check",
            description: "Koncert Wieczorny: 18:30, Arena",
            tags: ["muzyka"],
            source: "going",
            showtimes: ["18:30", "18:30", "00:00", "21:00", "22:30"]
        )
        XCTAssertEqual(ProviderSortRank.validShowtimes(for: post), ["18:30", "21:00", "22:30"])
        XCTAssertEqual(EventRowThumbnail.posterWidth, 108)
        XCTAssertEqual(EventRowThumbnail.posterHeight, 144)
        let tags = [TagPill(id: "muzyka", label: "Koncerty")]
        let card = EventRowCard(post: post, tags: tags) { _, _ in }
            .padding(.horizontal, Theme.Spacing.l)
        let host = UIHostingController(rootView: card.frame(width: 393, height: 220))
        host.overrideUserInterfaceStyle = .light
        let window = makeWindow()
        window.overrideUserInterfaceStyle = .light
        let container = UIViewController()
        container.overrideUserInterfaceStyle = .light
        container.addChild(host)
        container.view.addSubview(host.view)
        host.view.frame = CGRect(x: 0, y: 0, width: 393, height: 220)
        host.didMove(toParent: container)
        window.rootViewController = container
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        let scrollViews = allSubviews(of: host.view).compactMap { $0 as? UIScrollView }
        XCTAssertTrue(scrollViews.filter { $0.frame.width > 200 }.isEmpty)
        let clockPagerScroll = scrollViews.first { $0.contentSize.width > $0.frame.width }
        XCTAssertNotNil(clockPagerScroll)
        XCTAssertLessThanOrEqual(clockPagerScroll?.frame.width ?? 999, EventRowThumbnail.posterWidth + 2)
        XCTAssertEqual(clockPagerScroll?.frame.height ?? 0, EventRowThumbnail.posterHeight, accuracy: 2)
        let labels = accessibilityStrings(in: host.view)
        XCTAssertTrue(labels.contains { $0.contains("18:30") })
        XCTAssertFalse(labels.contains { $0.contains("21:00") })
        XCTAssertFalse(labels.contains { $0.contains("22:30") })
        XCTAssertFalse(labels.contains { $0.lowercased().contains("termin") })
        window.isHidden = true
    }

    private func assertZeroBannedLabels(in labels: [String]) {
        XCTAssertFalse(labels.contains { $0.contains("Świetnie") })
        XCTAssertFalse(labels.contains { $0.contains("Bardzo dobrze") })
        XCTAssertFalse(labels.contains { $0.contains("°C") })
        XCTAssertFalse(labels.contains { $0.contains("zł / dzień") })
        XCTAssertFalse(labels.contains { $0.contains("Budżet") })
    }

    private func renderAndSnapshot<V: View>(
        _ view: V,
        size: CGSize = CGSize(width: 393, height: 852),
        settleSeconds: TimeInterval = 0.35,
        ready: (() -> Bool)? = nil
    ) async -> (window: UIWindow, views: [UIView], labels: [String]) {
        let controller = UIHostingController(rootView: view.frame(width: size.width, height: size.height))
        controller.overrideUserInterfaceStyle = .light
        let container = UIViewController()
        container.overrideUserInterfaceStyle = .light
        container.view.backgroundColor = .systemGroupedBackground
        container.addChild(controller)
        container.view.addSubview(controller.view)
        controller.view.frame = CGRect(origin: .zero, size: size)
        controller.didMove(toParent: container)
        let window = makeWindow()
        window.overrideUserInterfaceStyle = .light
        window.rootViewController = container
        window.makeKeyAndVisible()
        controller.view.frame = CGRect(origin: .zero, size: size)
        controller.view.layoutIfNeeded()
        await waitUntilReady(ready, fallbackSeconds: settleSeconds)
        controller.view.frame = CGRect(origin: .zero, size: size)
        controller.view.layoutIfNeeded()
        try? await Task.sleep(for: .milliseconds(250))
        let image = renderImage(from: controller.view, bounds: CGRect(origin: .zero, size: size))
        let labels = accessibilityStrings(in: controller.view) + recognizeText(in: image)
        return (window, allSubviews(of: controller.view), labels)
    }

    private func waitUntilReady(_ ready: (() -> Bool)?, fallbackSeconds: TimeInterval) async {
        if let ready {
            await waitUntil(condition: ready)
            return
        }
        try? await Task.sleep(for: .seconds(fallbackSeconds))
    }



    private func renderImage(from view: UIView, bounds: CGRect) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2.0
        let renderer = UIGraphicsImageRenderer(bounds: bounds, format: format)
        return renderer.image { _ in
            view.drawHierarchy(in: bounds, afterScreenUpdates: true)
        }
    }

    private func recognizeText(in image: UIImage) -> [String] {
        guard let cgImage = image.cgImage else { return [] }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["pl-PL", "en-US"]
        request.usesLanguageCorrection = false
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        let observations = request.results ?? []
        return observations.compactMap { $0.topCandidates(1).first?.string }
    }

    private func makeWindow() -> UIWindow {
        if let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first {
            return UIWindow(windowScene: scene)
        }
        return UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    }

    private func allSubviews(of root: UIView) -> [UIView] {
        [root] + root.subviews.flatMap(allSubviews)
    }

    private func allAccessibilityNodes(in root: UIView) -> [NSObject] {
        allSubviews(of: root).flatMap(directAccessibilityNodes)
    }

    private func directAccessibilityNodes(of view: UIView) -> [NSObject] {
        if let list = view.accessibilityElements as? [NSObject] {
            return [view] + list
        }
        let count = view.accessibilityElementCount()
        guard count > 0, count != NSNotFound else { return [view] }
        let items = (0..<count).compactMap { view.accessibilityElement(at: $0) as? NSObject }
        return [view] + items
    }

    private func accessibilityStrings(in root: UIView) -> [String] {
        allAccessibilityNodes(in: root).compactMap { node in
            node.accessibilityLabel ?? (node as? UILabel)?.text
        }
    }

    private func waitUntil(attempts: Int = 80, condition: () -> Bool) async {
        guard !condition(), attempts > 0 else { return }
        try? await Task.sleep(for: .milliseconds(25))
        await waitUntil(attempts: attempts - 1, condition: condition)
    }

    private func prewarmCityThumbs(_ cities: [TravelCity]) async {
        for city in cities {
            _ = await CityThumbStore.load(city.id)
        }
    }

    private func cancelOddTasks<T>(_ tasks: [Task<T, Never>]) {
        for (index, task) in tasks.enumerated() {
            cancelIfOdd(index: index, task: task)
        }
    }

    private func cancelIfOdd<T>(index: Int, task: Task<T, Never>) {
        guard index % 2 == 1 else { return }
        task.cancel()
    }

    private func collectOptionalImages(_ tasks: [Task<UIImage?, Never>]) async -> [UIImage?] {
        var result: [UIImage?] = []
        for task in tasks {
            result.append(await task.value)
        }
        return result
    }

    private func registerVerifyStub(_ handler: @escaping @Sendable (URLRequest) -> (HTTPURLResponse, Data)) {
        VerifyURLProtocol.handler = handler
        URLProtocol.registerClass(VerifyURLProtocol.self)
    }

    private nonisolated func clearPrefs(_ keys: [String]) {
        for key in keys {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }

    private nonisolated static func okResponse(for request: URLRequest) -> HTTPURLResponse {
        HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
    }

    private nonisolated static func errorResponse(for request: URLRequest) -> HTTPURLResponse {
        HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
    }

    private nonisolated static func routeMapNightStub(
        request: URLRequest,
        storiesPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/stories/tags" { return (okResponse(for: request), Data(#"{"tags":[]}"#.utf8)) }
        if path == "/stories/tag-counts" { return (okResponse(for: request), Data(#"{"total":0,"counts":[]}"#.utf8)) }
        if path == "/stories/calendar" { return (okResponse(for: request), Data(#"{"days":[]}"#.utf8)) }
        if path == "/stories" { return (okResponse(for: request), storiesPayload) }
        return (okResponse(for: request), Data("{}".utf8))
    }

    private nonisolated static func routeDeepLinkStub(
        request: URLRequest,
        recorder: RequestRecorder,
        cat2027Payload: Data,
        livePayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        recorder.record(path: path, fromDay: nil, toDay: nil, cursor: nil, tags: nil)
        if path == "/posts/cat-2027-06-15-waw" { return (okResponse(for: request), cat2027Payload) }
        if path == "/posts/live-story-1" { return (okResponse(for: request), livePayload) }
        if path.hasSuffix("/like") { return (okResponse(for: request), Data(#"{"liked":true}"#.utf8)) }
        if path.hasSuffix("/dislike") { return (okResponse(for: request), Data(#"{"disliked":true}"#.utf8)) }
        if path.hasSuffix("/watched") { return (okResponse(for: request), Data(#"{"ok":true}"#.utf8)) }
        if path == "/stories/tags" { return (okResponse(for: request), Data(#"{"tags":[]}"#.utf8)) }
        if path == "/stories/tag-counts" { return (okResponse(for: request), Data(#"{"total":0,"counts":[]}"#.utf8)) }
        if path == "/stories/calendar" { return (okResponse(for: request), Data(#"{"days":[]}"#.utf8)) }
        return (okResponse(for: request), Data(#"{"stories":[]}"#.utf8))
    }

    private nonisolated static func routeCalendarSwitchStub(
        request: URLRequest,
        wawCalendarPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/stories/calendar" && queryParam("city", in: request) == "warszawa" {
            return (okResponse(for: request), wawCalendarPayload)
        }
        if path == "/stories/calendar" {
            return (errorResponse(for: request), Data(#"{"error":"failed"}"#.utf8))
        }
        if path == "/stories/tags" { return (okResponse(for: request), Data(#"{"tags":[]}"#.utf8)) }
        if path == "/stories/tag-counts" { return (okResponse(for: request), Data(#"{"total":0,"counts":[]}"#.utf8)) }
        return (okResponse(for: request), Data(#"{"stories":[]}"#.utf8))
    }

    private nonisolated static func routeEuropaRangeStub(
        request: URLRequest,
        recorder: RequestRecorder,
        boundedCutoffMs: Int64,
        allPayload: Data,
        boundedPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        let fromParam = queryParam("from", in: request)
        let toParam = queryParam("to", in: request)
        recorder.record(
            path: path,
            fromDay: fromParam,
            toDay: toParam,
            cursor: queryParam("cursor", in: request),
            tags: queryParam("tags", in: request)
        )
        if path == "/travel/cities" { return (okResponse(for: request), Data(#"{"cities":[]}"#.utf8)) }
        guard path == "/travel/events" else { return (okResponse(for: request), Data("{}".utf8)) }
        let toMs = Int64(toParam ?? "") ?? Int64.max
        return (okResponse(for: request), toMs <= boundedCutoffMs ? boundedPayload : allPayload)
    }

    private nonisolated static func routeEuropaDayJumpStub(
        request: URLRequest,
        day364FromMs: Int64,
        day0BothPayload: Data,
        day0RunsPayload: Data,
        day364EmptyPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/travel/cities" { return (okResponse(for: request), Data(#"{"cities":[]}"#.utf8)) }
        guard path == "/travel/events" else { return (okResponse(for: request), Data("{}".utf8)) }
        let fromMs = Int64(queryParam("from", in: request) ?? "") ?? 0
        if fromMs >= day364FromMs { return (okResponse(for: request), day364EmptyPayload) }
        if queryParam("tags", in: request) == TripsViewModel.TravelTag.runs.rawValue {
            return (okResponse(for: request), day0RunsPayload)
        }
        return (okResponse(for: request), day0BothPayload)
    }

    private nonisolated static func routeBurstStub(
        request: URLRequest,
        recorder: RequestRecorder,
        pageOne: Data,
        pageTwo: Data,
        emptyMeta: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        recorder.record(
            path: path,
            fromDay: queryParam("from", in: request),
            toDay: queryParam("to", in: request),
            cursor: queryParam("cursor", in: request),
            tags: queryParam("tags", in: request)
        )
        guard path == "/stories" else { return (okResponse(for: request), emptyMeta) }
        if queryParam("cursor", in: request) == "cur-burst-2" {
            return (okResponse(for: request), pageTwo)
        }
        return (okResponse(for: request), pageOne)
    }

    private nonisolated static func routeRetryLoadMoreStub(
        request: URLRequest,
        recorder: RequestRecorder,
        failureSwitch: FailureSwitch,
        pageOne: Data,
        pageTwo: Data,
        emptyMeta: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        let cursor = queryParam("cursor", in: request)
        recorder.record(
            path: path,
            fromDay: queryParam("from", in: request),
            toDay: queryParam("to", in: request),
            cursor: cursor,
            tags: queryParam("tags", in: request)
        )
        guard path == "/stories" else { return (okResponse(for: request), emptyMeta) }
        guard cursor == "cur-retry-2" else { return (okResponse(for: request), pageOne) }
        if failureSwitch.shouldFail {
            return (errorResponse(for: request), Data(#"{"error":"failed"}"#.utf8))
        }
        return (okResponse(for: request), pageTwo)
    }

    private nonisolated static func routeCalendarRangeStub(
        request: URLRequest,
        recorder: RequestRecorder,
        feedPayload: Data,
        allCalendarDays: [(String, Int)]
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        let fromDay = queryParam("from", in: request)
        let toDay = queryParam("to", in: request)
        recorder.record(
            path: path,
            fromDay: fromDay,
            toDay: toDay,
            cursor: queryParam("cursor", in: request),
            tags: queryParam("tags", in: request)
        )
        if path == "/stories/calendar" {
            return (okResponse(for: request), filteredCalendarJSON(allCalendarDays, fromDay: fromDay, toDay: toDay))
        }
        if path == "/stories/tag-counts" {
            return (okResponse(for: request), Data(#"{"total":1,"counts":[{"tag":"muzyka","count":1}]}"#.utf8))
        }
        return (okResponse(for: request), feedPayload)
    }

    private nonisolated static func filteredCalendarJSON(
        _ days: [(String, Int)],
        fromDay: String?,
        toDay: String?
    ) -> Data {
        let matching = days.filter { day, _ in
            let afterFrom = fromDay.map { day >= $0 } ?? true
            let beforeTo = toDay.map { day <= $0 } ?? true
            return afterFrom && beforeTo
        }
        let items = matching.map { #"{"day":"\#($0.0)","count":\#($0.1)}"# }.joined(separator: ",")
        return Data(#"{"days":[\#(items)]}"#.utf8)
    }

    private nonisolated static func routeLocalStub(
        request: URLRequest,
        tagsPayload: Data,
        day0: String,
        day1: String,
        feedPayload: Data,
        emptyPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/stories/tags" || path == "/tags" { return (okResponse(for: request), tagsPayload) }
        if path == "/stories/tag-counts" { return (okResponse(for: request), Data("{\"total\":4,\"counts\":[]}".utf8)) }
        if path == "/stories/calendar" {
            return (okResponse(for: request), Data("{\"days\":[{\"day\":\"\(day0)\",\"count\":3},{\"day\":\"\(day1)\",\"count\":1}]}".utf8))
        }
        if queryParam("from", in: request) != nil {
            return (okResponse(for: request), feedPayload)
        }
        return (okResponse(for: request), emptyPayload)
    }

    private nonisolated static func routeLocalLazyStub(
        request: URLRequest,
        recorder: RequestRecorder,
        dayTwoIso: String,
        pageOnePayload: Data,
        pageTwoPayload: Data,
        kinoOnlyPayload: Data,
        emptyPagePayload: Data,
        tagCountsPayload: Data,
        calendarPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        recorder.record(
            path: path,
            fromDay: queryParam("from", in: request),
            toDay: queryParam("to", in: request),
            cursor: queryParam("cursor", in: request),
            tags: queryParam("tags", in: request)
        )
        if path == "/stories/tag-counts" { return (okResponse(for: request), tagCountsPayload) }
        if path == "/stories/calendar" { return (okResponse(for: request), calendarPayload) }
        guard path == "/stories" else { return (okResponse(for: request), Data("{}".utf8)) }
        if queryParam("tags", in: request) == "kino" {
            let fromDay = queryParam("from", in: request) ?? ""
            return (okResponse(for: request), fromDay > dayTwoIso ? emptyPagePayload : kinoOnlyPayload)
        }
        if queryParam("cursor", in: request) == "cursor-page-2" {
            return (okResponse(for: request), pageTwoPayload)
        }
        return (okResponse(for: request), pageOnePayload)
    }

    private nonisolated static func routeSparseEuropaStub(
        request: URLRequest,
        recorder: RequestRecorder,
        emptyIntermediate: Data,
        batch1PartA: Data,
        batch1PartB: Data,
        batch2Tail: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        recorder.record(
            path: path,
            fromDay: queryParam("from", in: request),
            toDay: queryParam("to", in: request),
            cursor: queryParam("cursor", in: request),
            tags: queryParam("tags", in: request)
        )
        if path == "/travel/cities" { return (okResponse(for: request), Data(#"{"cities":[]}"#.utf8)) }
        guard path == "/travel/events" else { return (okResponse(for: request), Data("{}".utf8)) }
        switch queryParam("cursor", in: request) {
        case nil: return (okResponse(for: request), emptyIntermediate)
        case "cur-1": return (okResponse(for: request), batch1PartA)
        case "cur-2": return (okResponse(for: request), batch1PartB)
        case "cur-3": return (okResponse(for: request), batch2Tail)
        default: return (okResponse(for: request), Data(#"{"events":[],"enriched":true,"next_cursor":null,"has_more":false}"#.utf8))
        }
    }

    private nonisolated static func routeEuropaStub(
        request: URLRequest,
        citiesPayload: Data,
        day0From: Int64,
        day0To: Int64,
        day1From: Int64,
        day1To: Int64,
        day0EventsPayload: Data,
        day1EventsPayload: Data,
        bothEventsPayload: Data,
        emptyEventsPayload: Data
    ) -> (HTTPURLResponse, Data) {
        let path = request.url?.path ?? ""
        if path == "/stories/tags" { return (okResponse(for: request), Data(#"{"tags":[]}"#.utf8)) }
        if path == "/stories/tag-counts" { return (okResponse(for: request), Data(#"{"total":0,"counts":[]}"#.utf8)) }
        if path == "/travel/cities" { return (okResponse(for: request), citiesPayload) }
        if path == "/travel/events" {
            return (
                okResponse(for: request),
                stubEventsPayload(
                    request: request,
                    day0From: day0From,
                    day0To: day0To,
                    day1From: day1From,
                    day1To: day1To,
                    day0EventsPayload: day0EventsPayload,
                    day1EventsPayload: day1EventsPayload,
                    bothEventsPayload: bothEventsPayload,
                    emptyEventsPayload: emptyEventsPayload
                )
            )
        }
        if path.hasPrefix("/travel/flights/") { return (okResponse(for: request), Data(#"{"outbound":[],"returning":[]}"#.utf8)) }
        return (okResponse(for: request), Data("{}".utf8))
    }

    private nonisolated static func stubEventsPayload(
        request: URLRequest,
        day0From: Int64,
        day0To: Int64,
        day1From: Int64,
        day1To: Int64,
        day0EventsPayload: Data,
        day1EventsPayload: Data,
        bothEventsPayload: Data,
        emptyEventsPayload: Data
    ) -> Data {
        let fromMs = Int64(queryParam("from", in: request) ?? "") ?? 0
        let toMs = Int64(queryParam("to", in: request) ?? "") ?? fromMs
        let hasDay0 = fromMs <= day0To && toMs >= day0From
        let hasDay1 = fromMs <= day1To && toMs >= day1From
        if hasDay0 && hasDay1 { return bothEventsPayload }
        if hasDay0 { return day0EventsPayload }
        if hasDay1 { return day1EventsPayload }
        return emptyEventsPayload
    }

    private nonisolated static func queryParam(_ name: String, in request: URLRequest) -> String? {
        guard let url = request.url,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        return components.queryItems?.first { $0.name == name }?.value
    }

    private func makeTinyPNGData() -> Data {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4))
        let image = renderer.image { context in
            UIColor.systemBlue.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }
        return image.pngData() ?? Data()
    }

    private func dayIsoString(offset: Int) -> String {
        let calendar = AppConstants.warsawCalendar
        let target = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: Date())) ?? Date()
        return AppConstants.isoDayFormatter.string(from: target)
    }

    private func dayRangeStartMs(offset: Int) -> Int64 {
        let calendar = AppConstants.warsawCalendar
        let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: Date()))!
        return Int64(day.timeIntervalSince1970 * 1000)
    }

    private func dayRangeEndMs(offset: Int) -> Int64 {
        let calendar = AppConstants.warsawCalendar
        let day = calendar.date(byAdding: .day, value: offset + 1, to: calendar.startOfDay(for: Date()))!
        return Int64(day.timeIntervalSince1970 * 1000) - 1
    }

    private func makeShowcaseCities() -> [TravelCity] {
        [
            makeCity(id: "barcelona-spain", namePl: "Barcelona", countryCode: "ES", population: 1_620_000, costLocalUsd: 2100, overall: 4.8, connections: [CityConnection(iata: "BCN", carriers: ["ryanair", "wizzair"])]),
            makeCity(id: "rome-italy", namePl: "Rzym", countryCode: "IT", population: 2_873_000, costLocalUsd: 1950, overall: 4.7, connections: [CityConnection(iata: "FCO", carriers: ["ryanair", "wizzair"])]),
            makeCity(id: "lisbon-portugal", namePl: "Lizbona", countryCode: "PT", population: 545_000, costLocalUsd: 1700, overall: 4.6, connections: [CityConnection(iata: "LIS", carriers: ["ryanair"])]),
            makeCity(id: "paris-france", namePl: "Paryż", countryCode: "FR", population: 2_161_000, costLocalUsd: 2600, overall: 4.5, connections: [CityConnection(iata: "BVA", carriers: ["ryanair"])]),
            makeCity(id: "london-united-kingdom", namePl: "Londyn", countryCode: "GB", population: 8_982_000, costLocalUsd: 2800, overall: 4.4, connections: [CityConnection(iata: "STN", carriers: ["ryanair", "wizzair"])]),
        ]
    }

    private func warsawDate(year: Int, month: Int, day: Int, hour: Int, minute: Int = 0) -> Date {
        var components = DateComponents()
        components.calendar = AppConstants.warsawCalendar
        components.timeZone = AppConstants.warsawTimeZone
        components.year = year
        components.month = month
        components.day = day
        components.hour = hour
        components.minute = minute
        return AppConstants.warsawCalendar.date(from: components)!
    }

    private func makePostDict(
        id: String,
        description: String,
        createdAtMs: Int64? = nil,
        category: String = "events",
        tags: [String]? = nil,
        isSponsored: Bool? = nil,
        isSoldOut: Bool? = nil,
        source: String? = nil,
        showtimes: [String]? = nil
    ) -> [String: Any] {
        let raw: [String: Any?] = [
            "id": id,
            "user_id": "seed",
            "type": "photo",
            "lat": 52.2297,
            "lng": 21.0122,
            "description": description,
            "created_at": createdAtMs ?? Int64(Date().timeIntervalSince1970 * 1000),
            "likes_count": 0,
            "views_count": 0,
            "shares_count": 0,
            "dislikes_count": 0,
            "liked": false,
            "disliked": false,
            "watched": false,
            "author_name": "seed",
            "category": category,
            "tags": tags,
            "is_sponsored": isSponsored,
            "is_sold_out": isSoldOut,
            "source": source,
            "showtimes": showtimes,
        ]
        return raw.compactMapValues { $0 }
    }

    private func encodeFeedPageJSON(
        _ items: [[String: Any]],
        nextCursor: String?,
        hasMore: Bool
    ) throws -> Data {
        var payload: [String: Any] = [
            "stories": items,
            "has_more": hasMore,
        ]
        if let nextCursor { payload["next_cursor"] = nextCursor }
        return try JSONSerialization.data(withJSONObject: payload)
    }

    private func encodeEventsJSON(_ events: [TravelEvent]) throws -> Data {
        try encodeEventsPageJSON(events, nextCursor: nil, hasMore: false)
    }

    private func encodeEventsPageJSON(
        _ events: [TravelEvent],
        nextCursor: String?,
        hasMore: Bool
    ) throws -> Data {
        let encoded = try JSONEncoder().encode(events)
        let raw = try JSONSerialization.jsonObject(with: encoded)
        var payload: [String: Any] = [
            "events": raw,
            "enriched": true,
            "has_more": hasMore,
        ]
        if let nextCursor { payload["next_cursor"] = nextCursor }
        return try JSONSerialization.data(withJSONObject: payload)
    }

    private func makeSyntheticTravelEvents(
        prefix: String,
        count: Int,
        startDayOffset: Int,
        tag: String = TripsViewModel.TravelTag.runs.rawValue
    ) -> [TravelEvent] {
        (0..<count).map { idx in
            let offset = startDayOffset + idx
            let iso = dayIsoString(offset: offset)
            return TravelEvent(
                provider: "worldsmarathons",
                external_id: "\(prefix)-\(idx)",
                title: "Race \(prefix) \(idx)",
                lat: 41.3874,
                lng: 2.1686,
                city: "Barcelona",
                country: "Spain",
                start_ms: dayRangeStartMs(offset: offset) + 32_400_000,
                tag: tag,
                link: "https://example.com/\(prefix)-\(idx)",
                meta: #"{"time":"09:00","date":"\#(iso)","countryCode":"ES"}"#,
                reachableAirports: ["BCN"],
                reachableCarriers: ["BCN": ["ryanair"]],
                venueIsAirport: false,
                scheduleConfirmed: offset < 150
            )
        }
    }

    func testSinglePostPinFallbackIconsCoverRunClubRestaurantTravelAndDefault() throws {
        let runPost = try makePost(id: "run-1", source: "maratonypolskie")
        let clubPost = try makePost(
            id: "club-1",
            source: "residentadvisor",
            meta: #"{"venue":"Smolna","lineup":["DJ A"]}"#
        )
        let restaurantPost = try makePost(id: "food-1", tags: ["restauracje"])
        var travelPost = try makePost(id: "travel-1", source: "espn")
        travelPost.travelPin = TravelPinStyle(icon: "sportscourt.fill", startHex: 0x0d48bd, endHex: 0xc6007e)
        let plainPost = try makePost(id: "plain-1", source: "going")
        XCTAssertEqual(SinglePostPin.fallbackIconName(for: runPost), "figure.run")
        XCTAssertEqual(SinglePostPin.fallbackIconName(for: clubPost), "music.note")
        XCTAssertEqual(SinglePostPin.fallbackIconName(for: restaurantPost), "fork.knife")
        XCTAssertEqual(SinglePostPin.fallbackIconName(for: travelPost), "sportscourt.fill")
        XCTAssertEqual(SinglePostPin.fallbackIconName(for: plainPost), "photo.badge.exclamationmark")
        XCTAssertNil(SinglePostPin.fallbackStyle(for: plainPost))
    }

    func testTripsViewModelDayMatchGuardPreventsGhostPinForFutureListEvent() {
        clearPrefs(Self.tripsPrefsKeys)
        registerVerifyStub { request in
            (Self.okResponse(for: request), Data(#"{"cities":[]}"#.utf8))
        }
        let tripsVM = TripsViewModel()
        let todayEvent = makeSyntheticTravelEvents(prefix: "today", count: 1, startDayOffset: 0)[0]
        let futureEvent = makeSyntheticTravelEvents(prefix: "future", count: 1, startDayOffset: 200)[0]
        XCTAssertTrue(TripsViewModel.matchesSelectedDay(todayEvent, selectedDayIso: tripsVM.dayIso(offset: 0)))
        XCTAssertFalse(TripsViewModel.matchesSelectedDay(futureEvent, selectedDayIso: tripsVM.dayIso(offset: 0)))
        tripsVM.openEventFromList(futureEvent)
        XCTAssertEqual(tripsVM.selectedTravelEvent, futureEvent)
        XCTAssertEqual(tripsVM.selectedEventGroup, EventGroup(events: [futureEvent]))
        XCTAssertTrue(tripsVM.showFlightLayer)
        XCTAssertFalse(tripsVM.cachedPosts.contains(where: { $0.id == futureEvent.id }))
        XCTAssertFalse(tripsVM.events.contains(where: { $0.id == futureEvent.id }))
        tripsVM.clearSelectionPublic()
        XCTAssertNil(tripsVM.selectedTravelEvent)
        XCTAssertFalse(tripsVM.cachedPosts.contains(where: { $0.id == futureEvent.id }))
        tripsVM.selectNearbyEvent(futureEvent)
        XCTAssertEqual(tripsVM.selectedTravelEvent, futureEvent)
        XCTAssertEqual(tripsVM.selectedEventGroup, EventGroup(events: [futureEvent]))
        XCTAssertFalse(tripsVM.cachedPosts.contains(where: { $0.id == futureEvent.id }))
        tripsVM.openEventFromList(todayEvent)
        XCTAssertEqual(tripsVM.selectedTravelEvent, todayEvent)
        XCTAssertEqual(tripsVM.cachedPosts.map(\.id), [todayEvent.id])
        XCTAssertEqual(tripsVM.events.map(\.id), [todayEvent.id])
        tripsVM.selectNearbyEvent(todayEvent)
        XCTAssertEqual(tripsVM.cachedPosts.map(\.id), [todayEvent.id])
    }

    func testPartnerLogoAndProfileAndEuropaEmptyBadgeHelpers() {
        XCTAssertFalse(PartnerLogo.needsRemoteFetch(for: "revolut", hasBundledAsset: { $0 == "revolut" }))
        XCTAssertTrue(PartnerLogo.needsRemoteFetch(for: "futurepartner", hasBundledAsset: { $0 == "revolut" }))
        XCTAssertEqual(
            ProfileView.avatarUploadErrorMessage(for: APIError.server(statusCode: 503, message: nil)),
            "Zmiana zdjęcia profilowego jest chwilowo niedostępna."
        )
        XCTAssertEqual(
            ProfileView.avatarUploadErrorMessage(for: APIError.server(statusCode: 500, message: "boom")),
            "Nie udało się zapisać zdjęcia profilowego. Spróbuj ponownie."
        )
        XCTAssertTrue(EuropaEventsListView.showsEmptyBadge(for: "biegi", selectedTagIds: ["biegi"]))
        XCTAssertFalse(EuropaEventsListView.showsEmptyBadge(for: "pilka-nozna", selectedTagIds: ["biegi"]))
        XCTAssertTrue(EuropaEventsListView.showsEmptyBadge(for: "pilka-nozna", selectedTagIds: ["biegi", "pilka-nozna"]))
    }

    func testMapViewModelKeepsTodayEventsAt0430Warsaw() async throws {
        clearPrefs(Self.mapPrefsKeys)
        let nowAt0430 = warsawDate(year: 2026, month: 12, day: 1, hour: 4, minute: 30)
        let todaySixAMMs = Int64(warsawDate(year: 2026, month: 12, day: 1, hour: 6, minute: 0).timeIntervalSince1970 * 1000)
        let tomorrowSixAMMs = Int64(warsawDate(year: 2026, month: 12, day: 2, hour: 6, minute: 0).timeIntervalSince1970 * 1000)
        let expiredMs = Int64(warsawDate(year: 2026, month: 11, day: 29, hour: 6, minute: 0).timeIntervalSince1970 * 1000)
        let todayEvents = (0..<16).map { index in
            makePostDict(id: "today-\(index)", description: "Koncert \(index): 19:00, Klub", createdAtMs: todaySixAMMs, tags: ["muzyka"])
        }
        let extra = [
            makePostDict(id: "tomorrow-1", description: "Jutro: 19:00, Klub", createdAtMs: tomorrowSixAMMs, tags: ["muzyka"]),
            makePostDict(id: "expired-1", description: "Wygasłe: 19:00, Klub", createdAtMs: expiredMs, tags: ["muzyka"]),
        ]
        let storiesPayload = try JSONSerialization.data(withJSONObject: ["stories": todayEvents + extra])
        registerVerifyStub { request in
            Self.routeMapNightStub(request: request, storiesPayload: storiesPayload)
        }
        let mapVM = MapViewModel(nowProvider: { nowAt0430 })
        mapVM.fetchStories(swLat: 52.1, swLng: 20.9, neLat: 52.3, neLng: 21.1)
        await waitUntil { mapVM.posts.count == 16 }
        XCTAssertEqual(mapVM.posts.count, 16)
        XCTAssertTrue(mapVM.posts.allSatisfy { $0.id.hasPrefix("today-") })
        XCTAssertEqual(mapVM.allPosts(at: nowAt0430).count, 16)
    }

    func testMapViewModelDeepLinksKeep2027AndLivePostsWithEngagementState() async throws {
        clearPrefs(Self.mapPrefsKeys)
        let recorder = RequestRecorder()
        let now = warsawDate(year: 2026, month: 12, day: 1, hour: 12, minute: 0)
        let future2027Ms = Int64(warsawDate(year: 2027, month: 6, day: 15, hour: 6, minute: 0).timeIntervalSince1970 * 1000)
        let liveRecentMs = Int64(warsawDate(year: 2026, month: 12, day: 1, hour: 10, minute: 0).timeIntervalSince1970 * 1000)
        let cat2027Payload = try JSONSerialization.data(
            withJSONObject: makePostDict(id: "cat-2027-06-15-waw", description: "Koncert 2027: 20:00, Stadion", createdAtMs: future2027Ms, tags: ["muzyka"])
        )
        let livePayload = try JSONSerialization.data(
            withJSONObject: makePostDict(id: "live-story-1", description: "Relacja na żywo", createdAtMs: liveRecentMs, category: "live")
        )
        registerVerifyStub { request in
            Self.routeDeepLinkStub(
                request: request,
                recorder: recorder,
                cat2027Payload: cat2027Payload,
                livePayload: livePayload
            )
        }
        let mapVM = MapViewModel(nowProvider: { now })
        let fetched2027 = await mapVM.ensurePost(id: "cat-2027-06-15-waw")
        XCTAssertNotNil(fetched2027)
        XCTAssertTrue(mapVM.posts.contains(where: { $0.id == "cat-2027-06-15-waw" }))
        let liked2027 = await mapVM.toggleLike("cat-2027-06-15-waw")
        XCTAssertTrue(liked2027)
        await mapVM.markWatched("cat-2027-06-15-waw")
        let saved2027 = mapVM.posts.first(where: { $0.id == "cat-2027-06-15-waw" })
        XCTAssertEqual(saved2027?.liked, true)
        XCTAssertEqual(saved2027?.likes_count, 1)
        XCTAssertEqual(saved2027?.watched, true)
        let cached2027 = await mapVM.ensurePost(id: "cat-2027-06-15-waw")
        XCTAssertEqual(cached2027?.liked, true)
        XCTAssertEqual(recorder.count(for: "/posts/cat-2027-06-15-waw"), 1)
        let fetchedLive = await mapVM.ensurePost(id: "live-story-1")
        XCTAssertNotNil(fetchedLive)
        XCTAssertTrue(mapVM.posts.contains(where: { $0.id == "live-story-1" }))
        let likedLive = await mapVM.toggleLike("live-story-1")
        let dislikedLive = await mapVM.toggleDislike("live-story-1")
        await mapVM.markWatched("live-story-1")
        XCTAssertTrue(likedLive)
        XCTAssertTrue(dislikedLive)
        let savedLive = mapVM.posts.first(where: { $0.id == "live-story-1" })
        XCTAssertEqual(savedLive?.liked, true)
        XCTAssertEqual(savedLive?.disliked, true)
        XCTAssertEqual(savedLive?.watched, true)
    }

    func testCalendarScopeGuardPreventsCrossCityAndFailedLoadLeaks() async throws {
        clearPrefs(Self.mapPrefsKeys)
        let todayIso = dayIsoString(offset: 0)
        let wawCounts = [todayIso: 16]
        let krkCounts = [todayIso: 9]
        XCTAssertNil(
            EventsListScreen.resolvedLocalAvailableDayCounts(
                currentScope: "krakow|",
                localCounts: [:],
                localHasLoadedScope: false,
                localLoadedScope: nil,
                mapCounts: wawCounts,
                mapLoadedScope: "warszawa|"
            )
        )
        XCTAssertEqual(
            EventsListScreen.resolvedLocalAvailableDayCounts(
                currentScope: "warszawa|teatr",
                localCounts: [:],
                localHasLoadedScope: true,
                localLoadedScope: "warszawa|teatr",
                mapCounts: wawCounts,
                mapLoadedScope: "warszawa|teatr"
            ),
            [:]
        )
        XCTAssertEqual(
            EventsListScreen.resolvedLocalAvailableDayCounts(
                currentScope: "krakow|",
                localCounts: [:],
                localHasLoadedScope: false,
                localLoadedScope: nil,
                mapCounts: krkCounts,
                mapLoadedScope: "krakow|"
            ),
            krkCounts
        )
        XCTAssertEqual(
            EventsListScreen.resolvedLocalAvailableDayCounts(
                currentScope: "krakow|",
                localCounts: [:],
                localHasLoadedScope: false,
                localLoadedScope: nil,
                mapCounts: [:],
                mapLoadedScope: "krakow|"
            ),
            [:]
        )
        let calendarPayload = Data(#"{"days":[{"day":"\#(todayIso)","count":16}]}"#.utf8)
        registerVerifyStub { request in
            Self.routeCalendarSwitchStub(request: request, wawCalendarPayload: calendarPayload)
        }
        let mapVM = MapViewModel()
        await waitUntil { mapVM.loadedCalendarScope == "warszawa|" && mapVM.availableDayCounts[todayIso] == 16 }
        XCTAssertEqual(mapVM.currentAvailableDayCounts?[todayIso], 16)
        let krakow = CatalogueStore.shared.city(id: "krakow") ?? City(id: "krakow", name: "Kraków", lat: 50.0647, lng: 19.9450)
        mapVM.selectCity(krakow)
        XCTAssertTrue(mapVM.availableDayCounts.isEmpty)
        XCTAssertNil(mapVM.loadedCalendarScope)
        XCTAssertNil(mapVM.currentAvailableDayCounts)
        try? await Task.sleep(for: .milliseconds(150))
        XCTAssertTrue(mapVM.availableDayCounts.isEmpty)
        XCTAssertNil(mapVM.loadedCalendarScope)
    }

    func testEuropaEventsListBoundedAndOpenRangeAndAvailableDayCounts() async throws {
        clearPrefs(Self.tripsPrefsKeys)
        let recorder = RequestRecorder()
        let day3Iso = dayIsoString(offset: 3)
        let day10Iso = dayIsoString(offset: 10)
        let day200Iso = dayIsoString(offset: 200)
        let day300Iso = dayIsoString(offset: 300)
        let earlyEvent = makeSyntheticTravelEvents(prefix: "early", count: 1, startDayOffset: 3)[0]
        let futureEvent = makeSyntheticTravelEvents(prefix: "future", count: 1, startDayOffset: 200)[0]
        let tripsOnlyEvent = makeSyntheticTravelEvents(prefix: "trips", count: 1, startDayOffset: 300)[0]
        let allPayload = try encodeEventsPageJSON([earlyEvent, futureEvent], nextCursor: nil, hasMore: false)
        let boundedPayload = try encodeEventsPageJSON([earlyEvent], nextCursor: nil, hasMore: false)
        let day10ToMs = dayRangeEndMs(offset: 10)
        let day20ToMs = dayRangeEndMs(offset: 20)
        let horizonEndMs = dayRangeEndMs(offset: TripsViewModel.maxDayOffset)
        registerVerifyStub { request in
            Self.routeEuropaRangeStub(
                request: request,
                recorder: recorder,
                boundedCutoffMs: day20ToMs,
                allPayload: allPayload,
                boundedPayload: boundedPayload
            )
        }
        let tripsVM = TripsViewModel()
        tripsVM.events = [earlyEvent, tripsOnlyEvent]
        let listVM = EuropaEventsListViewModel()
        XCTAssertFalse(listVM.hasLoadedCalendarCounts)
        XCTAssertNil(listVM.maxCountedIsoDay)
        await listVM.loadIfNeeded(using: tripsVM, dayRange: .defaultOpen, language: "pl")
        XCTAssertEqual(recorder.count(for: "/travel/events"), 1)
        XCTAssertEqual(recorder.fromDays(for: "/travel/events").last, String(dayRangeStartMs(offset: 0)))
        XCTAssertEqual(recorder.toDays(for: "/travel/events").last, String(horizonEndMs))
        XCTAssertTrue(listVM.hasLoadedCalendarCounts)
        XCTAssertNil(listVM.maxCountedIsoDay)
        XCTAssertEqual(listVM.availableDayCounts[day3Iso], 1)
        XCTAssertEqual(listVM.availableDayCounts[day200Iso], 1)
        XCTAssertNil(listVM.availableDayCounts[day300Iso])
        await listVM.loadIfNeeded(using: tripsVM, dayRange: DayRange(startOffset: 0, endOffset: 10), language: "pl")
        XCTAssertEqual(recorder.count(for: "/travel/events"), 2)
        XCTAssertEqual(recorder.toDays(for: "/travel/events").last, String(day10ToMs))
        XCTAssertEqual(listVM.sections.map(\.isoDay), [day3Iso])
        XCTAssertTrue(listVM.hasLoadedCalendarCounts)
        XCTAssertNil(listVM.maxCountedIsoDay)
        XCTAssertEqual(listVM.availableDayCounts[day3Iso], 1)
        XCTAssertEqual(listVM.availableDayCounts[day200Iso], 1)
        await listVM.loadIfNeeded(using: tripsVM, dayRange: DayRange(startOffset: 0, endOffset: 20), language: "pl")
        XCTAssertEqual(recorder.count(for: "/travel/events"), 3)
        XCTAssertEqual(recorder.toDays(for: "/travel/events").last, String(day20ToMs))
        let boundedOnlyVM = EuropaEventsListViewModel()
        await boundedOnlyVM.loadIfNeeded(using: tripsVM, dayRange: DayRange(startOffset: 0, endOffset: 10), language: "pl")
        XCTAssertTrue(boundedOnlyVM.hasLoadedCalendarCounts)
        XCTAssertEqual(boundedOnlyVM.maxCountedIsoDay, day10Iso)
        XCTAssertEqual(
            EventsListScreen.resolvedEuropaAvailableDayCounts(listCounts: [day3Iso: 2], hasLoadedCounts: true),
            [day3Iso: 2]
        )
        XCTAssertEqual(
            EventsListScreen.resolvedEuropaAvailableDayCounts(listCounts: [:], hasLoadedCounts: true),
            [:]
        )
        XCTAssertNil(EventsListScreen.resolvedEuropaAvailableDayCounts(listCounts: [day3Iso: 2], hasLoadedCounts: false))
    }

    func testEuropaEventsListResetsUnselectedTagCountWhenDayRangeChanges() async throws {
        clearPrefs(Self.tripsPrefsKeys)
        let matchEvent = makeSyntheticTravelEvents(prefix: "match", count: 1, startDayOffset: 1, tag: TripsViewModel.TravelTag.football.rawValue)[0]
        let runEvent = makeSyntheticTravelEvents(prefix: "run", count: 1, startDayOffset: 1, tag: TripsViewModel.TravelTag.runs.rawValue)[0]
        let day0BothPayload = try encodeEventsPageJSON([matchEvent, runEvent], nextCursor: nil, hasMore: false)
        let day0RunsPayload = try encodeEventsPageJSON([runEvent], nextCursor: nil, hasMore: false)
        let day364EmptyPayload = try encodeEventsPageJSON([], nextCursor: nil, hasMore: false)
        let day364FromMs = dayRangeStartMs(offset: 364)
        registerVerifyStub { request in
            Self.routeEuropaDayJumpStub(
                request: request,
                day364FromMs: day364FromMs,
                day0BothPayload: day0BothPayload,
                day0RunsPayload: day0RunsPayload,
                day364EmptyPayload: day364EmptyPayload
            )
        }
        let tripsVM = TripsViewModel()
        let listVM = EuropaEventsListViewModel()
        await listVM.loadIfNeeded(using: tripsVM, dayRange: .defaultOpen, language: "pl")
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.football.rawValue], 1)
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.runs.rawValue], 1)
        tripsVM.toggleTag(TripsViewModel.TravelTag.football.rawValue)
        listVM.syncTags(using: tripsVM, dayRange: .defaultOpen, language: "pl")
        tripsVM.commitDay(364)
        await listVM.loadIfNeeded(using: tripsVM, dayRange: .defaultOpen, language: "pl")
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.football.rawValue], 1)
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.runs.rawValue], 1)
        await listVM.loadIfNeeded(using: tripsVM, dayRange: DayRange(startOffset: 364, endOffset: nil), language: "pl")
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.football.rawValue], 0)
        XCTAssertEqual(listVM.tagCounts[TripsViewModel.TravelTag.runs.rawValue], 0)
    }

    func testShouldLogLoadErrorIgnoresCancellationAndURLErrorCancelled() {
        XCTAssertFalse(TripsViewModel.shouldLogLoadError(CancellationError()))
        XCTAssertFalse(TripsViewModel.shouldLogLoadError(URLError(.cancelled)))
        XCTAssertFalse(TripsViewModel.shouldLogLoadError(NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)))
        XCTAssertTrue(TripsViewModel.shouldLogLoadError(URLError(.timedOut)))
        XCTAssertTrue(TripsViewModel.shouldLogLoadError(APIError.server(statusCode: 500, message: "boom")))
    }

    private func makePost(
        id: String,
        description: String = "Koncert: 18:00, Klub",
        category: String? = "events",
        tags: [String]? = nil,
        source: String? = nil,
        linkUrl: String? = nil,
        isSoldOut: Bool? = nil,
        showtimes: [String]? = nil,
        showtimeBooking: [[String: Any]]? = nil,
        meta: String? = nil
    ) throws -> Post {
        let raw: [String: Any?] = [
            "id": id,
            "user_id": "seed",
            "type": "photo",
            "lat": 52.2297,
            "lng": 21.0122,
            "description": description,
            "created_at": 0,
            "likes_count": 0,
            "views_count": 0,
            "shares_count": 0,
            "dislikes_count": 0,
            "liked": false,
            "disliked": false,
            "watched": false,
            "author_name": "seed",
            "category": category,
            "tags": tags,
            "source": source,
            "link_url": linkUrl,
            "is_sold_out": isSoldOut,
            "showtimes": showtimes,
            "showtime_booking": showtimeBooking,
            "meta": meta,
        ]
        let payload = raw.compactMapValues { $0 }
        let data = try JSONSerialization.data(withJSONObject: payload)
        return try JSONDecoder().decode(Post.self, from: data)
    }

    private func makeCity(
        id: String,
        namePl: String? = nil,
        countryCode: String = "XX",
        population: Int = 500_000,
        reachable: Bool = true,
        costLocalUsd: Int = 1200,
        overall: Double? = 4.0,
        connections: [CityConnection] = []
    ) -> TravelCity {
        TravelCity(
            id: id,
            name: id,
            namePl: namePl ?? id.capitalized,
            country: "Country",
            countryCode: countryCode,
            lat: 50.0,
            lng: 10.0,
            bandRank: 1,
            costUsd: costLocalUsd,
            population: population,
            imageUrl: "https://example.com/\(id).jpg",
            imageLargeUrl: "https://example.com/\(id)-large.jpg",
            imageCredit: nil,
            videoUrl: nil,
            nearby: [],
            next: [],
            similar: [],
            facts: makeFacts(costLocalUsd: costLocalUsd, overall: overall),
            airports: connections.map(\.iata),
            reachable: reachable,
            connections: connections,
            season: nil
        )
    }

    private func makeFacts(costLocalUsd: Int, overall: Double?) -> CityFacts {
        CityFacts(
            costLocalUsd: costLocalUsd,
            internetMbps: 100,
            tempNowC: 20,
            humidityNow: 50,
            airQualityNow: 20,
            airQualityYear: 25,
            safety: nil,
            cleanliness: nil,
            fun: nil,
            nightlife: nil,
            walkability: nil,
            healthcare: nil,
            english: nil,
            lgbtFriendly: nil,
            femaleFriendly: nil,
            overall: overall
        )
    }
}

private final class FailureSwitch: @unchecked Sendable {
    private let lock = NSLock()
    private var flag: Bool

    init(shouldFail: Bool) {
        self.flag = shouldFail
    }

    var shouldFail: Bool {
        lock.lock()
        defer { lock.unlock() }
        return flag
    }

    func setShouldFail(_ next: Bool) {
        lock.lock()
        defer { lock.unlock() }
        flag = next
    }
}

private final class RequestRecorder: @unchecked Sendable {
    private struct Entry {
        let path: String
        let fromDay: String?
        let toDay: String?
        let cursor: String?
        let tags: String?
    }

    private let lock = NSLock()
    private var entries: [Entry] = []

    func record(path: String, fromDay: String?, toDay: String?, cursor: String?, tags: String?) {
        lock.lock()
        defer { lock.unlock() }
        entries.append(Entry(path: path, fromDay: fromDay, toDay: toDay, cursor: cursor, tags: tags))
    }

    func count(for path: String) -> Int {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { $0.path == path }.count
    }

    func fromDays(for path: String) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { $0.path == path }.compactMap(\.fromDay)
    }

    func toDays(for path: String) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { $0.path == path }.compactMap(\.toDay)
    }

    func cursors(for path: String) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { $0.path == path }.compactMap(\.cursor)
    }

    func tags(for path: String) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { $0.path == path }.compactMap(\.tags)
    }
}

private final class VerifyURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool {
        handler != nil && request.url?.host == "api.panperyskop.app"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        deliver(handler(request))
    }

    override func stopLoading() {}

    private func deliver(_ result: (HTTPURLResponse, Data)) {
        client?.urlProtocol(self, didReceive: result.0, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: result.1)
        client?.urlProtocolDidFinishLoading(self)
    }
}
