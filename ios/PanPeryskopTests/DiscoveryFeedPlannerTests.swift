import XCTest
@testable import PanPeryskop

final class DiscoveryFeedPlannerTests: XCTestCase {
    private let referenceNow = Date(timeIntervalSince1970: 1_796_558_400)
    private let todayIso = "2026-12-06"

    func testEveryShelfSortsChosenItemsChronologicallyAscending() {
        let items = [
            makeItem(id: "mar", title: "Son Lux - Tour", day: "2027-03-17", times: ["20:00"], tags: ["muzyka"], venue: "Tama", rank: 95),
            makeItem(id: "feb", title: "YONAKA - Live", day: "2027-02-25", times: ["19:30"], tags: ["muzyka"], venue: "Blue Note", rank: 80),
            makeItem(id: "dec", title: "Tarja Turunen - Show", day: "2026-12-12", times: ["21:00"], tags: ["muzyka"], venue: "MTP", rank: 70),
            makeItem(id: "same-late", title: "Alpha Band - Late", day: "2026-12-20", times: ["00:00"], tags: ["muzyka"], venue: "Pod Minoga", rank: 65),
            makeItem(id: "same-early", title: "Beta Band - Early", day: "2026-12-20", times: ["18:00"], tags: ["muzyka"], venue: "Scena", rank: 60),
            makeItem(id: "same-mid", title: "Gamma Band - Mid", day: "2026-12-20", times: ["20:30"], tags: ["muzyka"], venue: "CK Zamek", rank: 55),
        ]

        let modules = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: .defaultOpen,
            filterTagIds: ["muzyka"],
            now: referenceNow
        )

        guard case .shelf(_, let title, let picked)? = modules.first else {
            return XCTFail("Expected Polecane shelf")
        }
        XCTAssertEqual(title, "Polecane")
        XCTAssertEqual(picked.map(\.id), ["dec", "same-early", "same-mid", "same-late", "feb", "mar"])
    }

    func testGlobalZeroDuplicateInvariantAcrossShelvesAndBanners() {
        let nowSec = referenceNow.timeIntervalSince1970
        var items: [LocalSearchItem] = []
        let tags = ["muzyka", "komedia", "teatr", "inne", "meetup"]
        for index in 0..<120 {
            let tag = tags[index % tags.count]
            let day = isoDay(offset: 1 + (index % 90))
            let freshSeen = index % 5 == 0 ? nowSec - 3_600 * Double(index % 48 + 1) : nowSec - 86_400 * 30
            items.append(makeItem(
                id: "ev-\(index)",
                title: "Event \(index) \(tag) - Live",
                day: day,
                times: ["19:00"],
                tags: [tag],
                venue: "Venue \(index % 35)",
                source: index % 2 == 0 ? "ebilet" : "going",
                rank: Double(100 - (index % 70)),
                sourcesCount: index % 6 == 0 ? 2 : 1,
                firstSeenSec: freshSeen
            ))
        }
        items.append(makeItem(
            id: "dup-stem",
            title: "Event 0 muzyka - Live (extra date)",
            day: isoDay(offset: 15),
            tags: ["muzyka"],
            venue: "Other Venue",
            source: "ebilet",
            rank: 99
        ))

        let modules = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: .defaultOpen,
            filterTagIds: nil,
            now: referenceNow
        )

        XCTAssertGreaterThanOrEqual(modules.count, 5)
        var seenIDs: Set<String> = []
        var seenStems: Set<String> = []
        for module in modules {
            assertUniqueModule(module, seenIDs: &seenIDs, seenStems: &seenStems)
            assertChronologicalIfShelf(module)
        }
    }

    func testRoundRobinMixPreventsSingleCategoryStarvation() {
        var items: [LocalSearchItem] = []
        for index in 0..<10 {
            items.append(makeItem(id: "m-\(index)", title: "Music Act \(index) - Show", day: isoDay(offset: index + 1), tags: ["muzyka"], venue: "MClub \(index)", rank: 95 - Double(index)))
        }
        for index in 0..<5 {
            items.append(makeItem(id: "k-\(index)", title: "Comic \(index) - Standup", day: isoDay(offset: index + 2), tags: ["komedia"], venue: "KClub \(index)", rank: 40 - Double(index)))
            items.append(makeItem(id: "t-\(index)", title: "Theatre \(index) - Play", day: isoDay(offset: index + 3), tags: ["teatr"], venue: "TClub \(index)", rank: 35 - Double(index)))
        }

        let modules = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: .defaultOpen,
            filterTagIds: nil,
            now: referenceNow
        )

        guard case .shelf(_, _, let mixItems)? = modules.first else {
            return XCTFail("Expected Mix shelf")
        }
        XCTAssertEqual(mixItems.count, 12)
        let musicCount = mixItems.filter { $0.tg.contains("muzyka") }.count
        let comedyCount = mixItems.filter { $0.tg.contains("komedia") }.count
        let theatreCount = mixItems.filter { $0.tg.contains("teatr") }.count
        XCTAssertEqual(musicCount, 4)
        XCTAssertEqual(comedyCount, 4)
        XCTAssertEqual(theatreCount, 4)
    }

    func testBannersExcludeEventimDefaultsAndGenericPrefixes() {
        var items: [LocalSearchItem] = []
        for index in 0..<26 {
            items.append(makeItem(
                id: "filler-\(index)",
                title: "Regular Event \(index) - Night",
                day: isoDay(offset: index + 2),
                tags: ["muzyka"],
                venue: "Club \(index)",
                source: "going",
                rank: 10
            ))
        }
        items.append(makeItem(id: "eventim-hi", title: "Big Star - Arena", day: isoDay(offset: 5), tags: ["muzyka"], venue: "Arena", source: "eventim", thumb: "https://images2.productserve.com/?w=200&h=200", rank: 99))
        items.append(makeItem(id: "default-hi", title: "Default Photo - Show", day: isoDay(offset: 6), tags: ["muzyka"], venue: "Hall A", source: "going", thumb: "/media/posts/defaults/music.jpg", rank: 98))
        items.append(makeItem(id: "generic-1", title: "nowy program: \"Kiedy Gosiak?\"", day: isoDay(offset: 7), tags: ["komedia"], venue: "Hall B", source: "kupbilecik", rank: 97))
        items.append(makeItem(id: "generic-2", title: "\"Quoted Title\" Live", day: isoDay(offset: 8), tags: ["komedia"], venue: "Hall C", source: "kupbilecik", rank: 96))
        items.append(makeItem(id: "generic-3", title: "w programie \"Slady\"", day: isoDay(offset: 9), tags: ["komedia"], venue: "Hall D", source: "kupbilecik", rank: 95))
        items.append(makeItem(id: "generic-4", title: "support: Special Guest", day: isoDay(offset: 10), tags: ["muzyka"], venue: "Hall E", source: "kupbilecik", rank: 94))
        items.append(makeItem(id: "valid-banner", title: "Dawid Podsiadlo - Stadion", day: isoDay(offset: 11), tags: ["muzyka"], venue: "Stadion", source: "ebilet", rank: 35, sourcesCount: 2))

        let modules = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: .defaultOpen,
            filterTagIds: ["muzyka", "komedia"],
            now: referenceNow
        )

        let bannerIDs = modules.compactMap(\.bannerItemID)
        XCTAssertFalse(bannerIDs.contains("eventim-hi"))
        XCTAssertFalse(bannerIDs.contains("default-hi"))
        XCTAssertFalse(bannerIDs.contains("generic-1"))
        XCTAssertFalse(bannerIDs.contains("generic-2"))
        XCTAssertFalse(bannerIDs.contains("generic-3"))
        XCTAssertFalse(bannerIDs.contains("generic-4"))
        for module in modules {
            assertNoDefaultImage(module)
        }
    }

    func testBannerBadgesAreHonestAndNeverUseFakeUrgencyOrPromo() {
        let forbidden: Set<String> = ["Promocja", "Ostatnie miejsca"]
        let cases: [(LocalSearchItem, String, String, EventSignalBadge)] = [
            (makeItem(id: "1", title: "A", day: todayIso, sourcesCount: 2), "Popularne", "flame.fill", .popular),
            (makeItem(id: "2", title: "B", day: todayIso, flags: EventSignalBadge.popularFlag), "Popularne", "flame.fill", .popular),
            (makeItem(id: "3", title: "C", day: todayIso, flags: EventSignalBadge.festivalFlag), "Festiwal", "sparkles", .featured),
            (makeItem(id: "4", title: "D", day: todayIso, flags: EventSignalBadge.promotedFlag), "Polecane", "sparkles", .featured),
            (makeItem(id: "5", title: "E", day: todayIso, rank: 30), "Polecane", "sparkles", .featured),
            (makeItem(id: "6", title: "F", day: todayIso, flags: EventSignalBadge.tourFlag), "W trasie", "ticket.fill", .featured),
            (makeItem(id: "7", title: "G", day: todayIso, rank: 0), "Nowe", "sparkle", .new),
        ]

        for (item, expectedLabel, expectedSymbol, expectedKind) in cases {
            let badge = DiscoveryFeedPlanner.resolveBannerBadge(for: item)
            XCTAssertFalse(forbidden.contains(badge.label))
            XCTAssertEqual(badge.label, expectedLabel)
            XCTAssertEqual(badge.symbol, expectedSymbol)
            XCTAssertEqual(badge.kind, expectedKind)
        }
    }

    func testNewestShelfUsesHonestThresholdForTitle() {
        let nowSec = referenceNow.timeIntervalSince1970
        let mostlyRecent = [
            makeItem(id: "f1", title: "Fresh One - Live", day: isoDay(offset: 10), venue: "V1", firstSeenSec: nowSec - 3_600),
            makeItem(id: "r1", title: "Recent One - Live", day: isoDay(offset: 11), venue: "V2", firstSeenSec: nowSec - 86_400 * 5),
            makeItem(id: "r2", title: "Recent Two - Live", day: isoDay(offset: 12), venue: "V3", firstSeenSec: nowSec - 86_400 * 6),
            makeItem(id: "r3", title: "Recent Three - Live", day: isoDay(offset: 13), venue: "V4", firstSeenSec: nowSec - 86_400 * 7),
        ]
        var recentDedupe = DiscoveryDedupeState()
        let recentResult = DiscoveryFeedPlanner.selectNewestShelf(from: mostlyRecent, dedupe: &recentDedupe, todayIso: todayIso, now: referenceNow)
        XCTAssertEqual(recentResult?.title, "Ostatnio dodane")

        let halfFresh = [
            makeItem(id: "f1", title: "Fresh One - Live", day: isoDay(offset: 10), venue: "V1", firstSeenSec: nowSec - 3_600),
            makeItem(id: "f2", title: "Fresh Two - Live", day: isoDay(offset: 11), venue: "V2", firstSeenSec: nowSec - 7_200),
            makeItem(id: "r1", title: "Recent One - Live", day: isoDay(offset: 12), venue: "V3", firstSeenSec: nowSec - 86_400 * 5),
            makeItem(id: "r2", title: "Recent Two - Live", day: isoDay(offset: 13), venue: "V4", firstSeenSec: nowSec - 86_400 * 6),
        ]
        var freshDedupe = DiscoveryDedupeState()
        let freshResult = DiscoveryFeedPlanner.selectNewestShelf(from: halfFresh, dedupe: &freshDedupe, todayIso: todayIso, now: referenceNow)
        XCTAssertEqual(freshResult?.title, "Nowe")
    }

    func testSingleCategoryFilterEmitsTourShelfInsteadOfRepeatingTag() {
        var items: [LocalSearchItem] = []
        for index in 0..<18 {
            items.append(makeItem(
                id: "m-\(index)",
                title: "Band \(index) - Concert",
                day: isoDay(offset: index + 1),
                tags: ["muzyka"],
                venue: "Venue \(index)",
                rank: Double(50 - index),
                flags: index >= 12 ? EventSignalBadge.tourFlag : 0
            ))
        }

        let modules = DiscoveryFeedPlanner.selectModules(
            items: items,
            dayRange: .defaultOpen,
            filterTagIds: ["muzyka"],
            now: referenceNow
        )

        let shelfTitles = modules.compactMap { module -> String? in
            guard case .shelf(_, let title, _) = module else { return nil }
            return title
        }
        XCTAssertTrue(shelfTitles.contains("Polecane"))
        XCTAssertTrue(shelfTitles.contains("W trasie"))
        XCTAssertFalse(shelfTitles.contains("Muzyka"))
    }

    func testCadencePlacementHandlesIntraDayTrailingGuardAndNoBackToBackBanners() {
        let sample = makeItem(id: "s", title: "Sample", day: todayIso)
        let dummyModules: [DiscoveryFeedModule] = [
            .shelf(id: "s0", title: "Polecane", items: [sample]),
            .banner(id: "b0", item: sample, badgeLabel: "Popularne", badgeSymbol: "flame.fill", badgeKind: .popular),
            .shelf(id: "s1", title: "Nowe", items: [sample]),
            .shelf(id: "s2", title: "Muzyka", items: [sample]),
            .banner(id: "b1", item: sample, badgeLabel: "Polecane", badgeSymbol: "sparkles", badgeKind: .featured),
        ]

        let singleHugeDay = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [50])
        XCTAssertEqual(singleHugeDay[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: 9)]?.map(\.id), ["s0"])
        XCTAssertEqual(singleHugeDay[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: 21)]?.map(\.id), ["b0"])
        XCTAssertEqual(singleHugeDay[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: 33)]?.map(\.id), ["s1"])
        XCTAssertEqual(singleHugeDay[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: 45)]?.map(\.id), ["s2"])
        XCTAssertNil(singleHugeDay[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: nil)])

        let tooShort = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [5, 5])
        XCTAssertTrue(tooShort.isEmpty)

        let snapToDayBoundary = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [9, 20])
        XCTAssertEqual(snapToDayBoundary[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: nil)]?.map(\.id), ["s0"])

        var noConsecutiveBannersInput: [LocalSearchItem] = []
        for index in 0..<70 {
            noConsecutiveBannersInput.append(makeItem(
                id: "nc-\(index)",
                title: "Headline \(index) - Show",
                day: isoDay(offset: index + 1),
                tags: ["muzyka"],
                venue: "Hall \(index)",
                source: "ebilet",
                rank: 60 - Double(index % 20)
            ))
        }
        let selected = DiscoveryFeedPlanner.selectModules(
            items: noConsecutiveBannersInput,
            dayRange: .defaultOpen,
            filterTagIds: ["muzyka"],
            now: referenceNow
        )
        assertNoBackToBackBanners(selected)
    }

    func testSmallCityKolobrzegYieldsMixAndAtMostOneBannerWithoutSpam() {
        let venues = ["RCK Kołobrzeg", "Hala Milenium", "Scena Plenerowa"]
        let tags = ["komedia", "komedia", "muzyka", "teatr"]
        var items: [LocalSearchItem] = []
        for index in 0..<28 {
            items.append(makeItem(
                id: "kb-\(index)",
                title: "Kolobrzeg Show \(index) - Wieczor",
                day: isoDay(offset: index + 1),
                tags: [tags[index % tags.count]],
                venue: venues[index % venues.count],
                source: "kupbilecik",
                rank: index < 15 ? 35 : 15
            ))
        }
        let sectionCounts = Array(repeating: 1, count: 22) + Array(repeating: 2, count: 3)

        let plan = DiscoveryFeedPlanner.plan(
            items: items,
            sectionCounts: sectionCounts,
            isSearchPresented: false,
            dayRange: .defaultOpen,
            filterTagIds: nil,
            now: referenceNow
        )

        let placed = plan.insertions.values.flatMap { $0 }
        let banners = placed.filter(\.isBanner)
        XCTAssertLessThanOrEqual(banners.count, 1)
        XCTAssertLessThanOrEqual(placed.count, 2)
        guard case .shelf(_, let title, let mixItems)? = plan.modules.first else {
            return XCTFail("Expected Polecane Mix for small city")
        }
        XCTAssertEqual(title, "Polecane")
        XCTAssertGreaterThanOrEqual(mixItems.count, 6)
        assertNoBackToBackBanners(plan.modules)
    }

    func testGatesHideVerticalModulesForSearchNarrowRangeAndCinemaOnly() {
        let items = (0..<20).map {
            makeItem(id: "g-\($0)", title: "Event \($0) - Show", day: isoDay(offset: $0 + 1), tags: ["muzyka"], venue: "V\($0)", rank: 40)
        }
        XCTAssertTrue(DiscoveryFeedPlanner.plan(items: items, sectionCounts: [20], isSearchPresented: true, dayRange: .defaultOpen, filterTagIds: nil, now: referenceNow).modules.isEmpty)
        XCTAssertTrue(DiscoveryFeedPlanner.plan(items: items, sectionCounts: [20], isSearchPresented: false, dayRange: DayRange(startOffset: 0, endOffset: 1), filterTagIds: nil, now: referenceNow).modules.isEmpty)
        XCTAssertTrue(DiscoveryFeedPlanner.plan(items: items, sectionCounts: [20], isSearchPresented: false, dayRange: .defaultOpen, filterTagIds: ["filmy"], now: referenceNow).modules.isEmpty)
    }

    func testOptionalArtistFieldDecodesSafelyAndMatchesFuzzySearch() throws {
        let withArtistJSON = #"{"id":"a1","ds":"nowy program: 19:00, Tama, Poznań","d":"2026-12-10","tg":["komedia"],"ar":"Abelard Giza"}"#
        let withoutArtistJSON = #"{"id":"a2","ds":"Legacy Concert: 20:00, Tama, Poznań","d":"2026-12-11","tg":["muzyka"]}"#

        let withArtist = try JSONDecoder().decode(LocalSearchItem.self, from: Data(withArtistJSON.utf8))
        let withoutArtist = try JSONDecoder().decode(LocalSearchItem.self, from: Data(withoutArtistJSON.utf8))

        XCTAssertEqual(withArtist.ar, "Abelard Giza")
        XCTAssertNil(withoutArtist.ar)

        let docs = PolishFuzzyMatcher.prepare([withArtist, withoutArtist])
        let exact = PolishFuzzyMatcher.search(query: "Abelard Giza", in: docs)
        XCTAssertEqual(exact.first?.item.id, "a1")
        XCTAssertEqual(exact.first?.tier, .exactPhrase)

        let fuzzy = PolishFuzzyMatcher.search(query: "Abelard Gizza", in: docs)
        XCTAssertEqual(fuzzy.first?.item.id, "a1")
    }

    func testDiscoveryHubArtistAndVenueCleaningAndPluralization() {
        let tribute = makeItem(id: "tr", title: "Hans Zimmer przy świecach - Koncert", day: isoDay(offset: 3), tags: ["muzyka"], venue: "Aula")
        let bareFirst = makeItem(id: "bf", title: "Karol - nowy program", day: isoDay(offset: 4), tags: ["komedia"], venue: "Scena")
        let bareFirstProgram = makeItem(id: "bfp", title: "Karol w programie \"Test\"", day: isoDay(offset: 4), tags: ["komedia"], venue: "Scena")
        let suffixedArtist = makeItem(id: "sa", title: "Maciej Brudzewski w nowym programie \"Live\"", day: isoDay(offset: 4), tags: ["komedia"], venue: "Scena")
        let standupSuffix = makeItem(id: "ss", title: "Grzegorz Dolniak stand-up: Mogło być gorzej", day: isoDay(offset: 4), tags: ["komedia"], venue: "Scena")
        let promoter = makeItem(id: "pm", title: "hypeart.group zaprasza: Noc", day: isoDay(offset: 4), tags: ["muzyka"], venue: "Scena")
        let bareCity = makeItem(id: "bc", title: "Warszawa | Event Nocny", day: isoDay(offset: 4), tags: ["muzyka"], venue: "Scena")
        let generic = makeItem(id: "gn", title: "Nowy program - Wieczór", day: isoDay(offset: 5), tags: ["komedia"], venue: "Scena")
        let quoted = makeItem(id: "qt", title: "\"Zimowy sen\" - recital", day: isoDay(offset: 6), tags: ["muzyka"], venue: "Scena")
        let explicit = makeItem(id: "ex", title: "w programie \"Test\"", day: isoDay(offset: 7), tags: ["komedia"], venue: "Scena", artist: "Rafał Pacześ")
        let prefixed = makeItem(id: "pr", title: "Stand-up: Grzegorz Dolniak - Mogło być gorzej", day: isoDay(offset: 8), tags: ["komedia"], venue: "Scena")
        let kabaret = makeItem(id: "kb", title: "Kabaret Neo-Nówka - Pokolenie DNA", day: isoDay(offset: 9), tags: ["komedia"], venue: "Scena")

        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: tribute))
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: bareFirst))
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: bareFirstProgram))
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: suffixedArtist), "Maciej Brudzewski")
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: standupSuffix), "Grzegorz Dolniak")
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: promoter))
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: bareCity, cityName: "Warszawa"))
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: generic))
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: quoted))
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: explicit), "Rafał Pacześ")
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: prefixed), "Grzegorz Dolniak")
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: kabaret), "Kabaret Neo-Nówka")

        XCTAssertEqual(DiscoveryHubBuilder.cleanVenueName("TEATR KOMEDIA., Warszawa", cityName: "Warszawa"), "Teatr Komedia")
        XCTAssertEqual(DiscoveryHubBuilder.cleanVenueName("BLUE NOTE POZNAŃ, Poznań", cityName: "Poznań"), "Blue Note Poznań")
        XCTAssertEqual(DiscoveryHubBuilder.cleanVenueName("Centrum Kultury 105 w Koszalinie, Koszalin", cityName: "Koszalin"), "Centrum Kultury 105")
        XCTAssertNil(DiscoveryHubBuilder.cleanVenueName("Unnamed Road, Poznań", cityName: "Poznań"))
        XCTAssertNil(DiscoveryHubBuilder.cleanVenueName("Poznań, Poznań", cityName: "Poznań"))

        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(1), "1 termin")
        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(2), "2 terminy")
        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(4), "4 terminy")
        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(5), "5 terminów")
        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(12), "12 terminów")
        XCTAssertEqual(DiscoveryHubBuilder.datesCountLabel(22), "22 terminy")
    }

    func testPaginationAnchorsStayImmutableWhenNextPageAppends() {
        let sample = makeItem(id: "s", title: "Sample", day: todayIso)
        let dummyModules: [DiscoveryFeedModule] = (0..<6).map { index in
            .shelf(id: "m\(index)", title: "Shelf \(index)", items: [sample])
        }

        let page1Short = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [8, 3, 3], hasMorePages: true)
        let page2Short = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [8, 3, 10], hasMorePages: false)
        assertZeroShiftedModules(from: page1Short, to: page2Short)
        XCTAssertTrue(page1Short.isEmpty)
        XCTAssertEqual(page2Short[DiscoveryFeedInsertion(sectionIndex: 1, afterRowIndex: nil)]?.map(\.id), ["m0"])

        let finalShortPage = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [9, 5], hasMorePages: false)
        let openShortPage = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [9, 5], hasMorePages: true)
        XCTAssertTrue(openShortPage.isEmpty)
        XCTAssertEqual(finalShortPage[DiscoveryFeedInsertion(sectionIndex: 0, afterRowIndex: nil)]?.map(\.id), ["m0"])

        let page1Long = DiscoveryFeedPlanner.placeModules(
            dummyModules,
            sectionCounts: [10, 12, 12, 12, 8, 3, 3],
            hasMorePages: true
        )
        let page2Long = DiscoveryFeedPlanner.placeModules(
            dummyModules,
            sectionCounts: [10, 12, 12, 12, 8, 3, 10, 12],
            hasMorePages: false
        )
        assertZeroShiftedModules(from: page1Long, to: page2Long)
        XCTAssertEqual(page1Long.values.flatMap { $0 }.count, 4)
        XCTAssertGreaterThan(page2Long.values.flatMap { $0 }.count, 4)

        let hugeDayOpen = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [50], hasMorePages: true)
        let hugeDayFinal = DiscoveryFeedPlanner.placeModules(dummyModules, sectionCounts: [50], hasMorePages: false)
        assertZeroShiftedModules(from: hugeDayOpen, to: hugeDayFinal)
        XCTAssertEqual(hugeDayOpen.values.flatMap { $0 }.count, 3)
        XCTAssertEqual(hugeDayFinal.values.flatMap { $0 }.count, 4)
    }

    func testArtistNormalizationPreservesExplicitDotStripsCityShoutAndExcludesGenericEvening() {
        let cityShout = makeItem(id: "cs", title: "KOSZALIN! Kuba Wu - Stand-up", day: isoDay(offset: 3), tags: ["komedia"], venue: "CK 105")
        let explicitDot = makeItem(id: "ed", title: "Koncert specjalny", day: isoDay(offset: 4), tags: ["muzyka"], venue: "Tama", artist: "Hubert.")
        let explicitAcronym = makeItem(id: "ea", title: "Live in Warsaw", day: isoDay(offset: 5), tags: ["muzyka"], venue: "Stodoła", artist: "M.I.A.")
        let genericEvening = makeItem(id: "ge", title: "Niezapomniany wieczór - Gala", day: isoDay(offset: 6), tags: ["muzyka"], venue: "Filharmonia")

        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: cityShout, cityName: "Koszalin"), "Kuba Wu")
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: explicitDot, cityName: "Poznań"), "Hubert.")
        XCTAssertEqual(DiscoveryHubBuilder.extractArtistName(from: explicitAcronym, cityName: "Warszawa"), "M.I.A.")
        XCTAssertNil(DiscoveryHubBuilder.extractArtistName(from: genericEvening, cityName: "Koszalin"))
    }

    func testDiscoveryHubPrefersBaseArtistImageAndSkipsMaratonyVenues() {
        let items = [
            makeItem(id: "u1", title: "Urszula - Akustycznie", day: isoDay(offset: 2), tags: ["muzyka"], venue: "Tama", source: "eventim", thumb: "https://images2.productserve.com/?w=200", rank: 90),
            makeItem(id: "u2", title: "Urszula - Największe Hity", day: isoDay(offset: 12), tags: ["muzyka"], venue: "Tama", source: "kupbilecik", thumb: "https://static.kupbilecik.pl/img/baza/urszula.webp", rank: 40),
            makeItem(id: "p1", title: "Piotr Bałtroczyk - Live", day: isoDay(offset: 5), tags: ["komedia"], venue: "Blue Note", source: "kupbilecik", thumb: "https://static.kupbilecik.pl/img/baza/piotr.webp", rank: 50),
            makeItem(id: "g1", title: "Grzegorz Dolniak - Show", day: isoDay(offset: 6), tags: ["komedia"], venue: "Blue Note", source: "kupbilecik", thumb: "https://static.kupbilecik.pl/img/baza/dolniak.webp", rank: 50),
            makeItem(id: "run1", title: "Bieg Zimowy", day: isoDay(offset: 7), tags: ["biegi"], venue: "Poznań (5 km)", source: "maratonypolskie", thumb: "https://example.com/run.jpg", rank: 80),
            makeItem(id: "run2", title: "Bieg Wiosenny", day: isoDay(offset: 8), tags: ["biegi"], venue: "Poznań (5 km)", source: "maratonypolskie", thumb: "https://example.com/run2.jpg", rank: 80),
        ]

        let hub = DiscoveryHubBuilder.build(items: items, cityName: "Poznań", todayIso: todayIso, now: referenceNow)
        let urszula = hub.artists.first { $0.name == "Urszula" }
        XCTAssertEqual(urszula?.imageURL, "https://static.kupbilecik.pl/img/baza/urszula.webp")
        XCTAssertEqual(urszula?.eventCount, 2)
        XCTAssertFalse(hub.venues.contains { $0.name.contains("5 km") })
        XCTAssertEqual(hub.mixShelf?.title, "Polecane · Poznań")
    }

    private func assertUniqueModule(
        _ module: DiscoveryFeedModule,
        seenIDs: inout Set<String>,
        seenStems: inout Set<String>
    ) {
        for item in moduleItems(module) {
            assertUniqueItem(item, seenIDs: &seenIDs, seenStems: &seenStems)
        }
    }

    private func assertUniqueItem(
        _ item: LocalSearchItem,
        seenIDs: inout Set<String>,
        seenStems: inout Set<String>
    ) {
        XCTAssertTrue(seenIDs.insert(item.id).inserted, "Duplicate item ID: \(item.id)")
        let stem = DiscoveryFeedPlanner.titleStem(for: item)
        guard !stem.isEmpty else { return }
        XCTAssertTrue(seenStems.insert(stem).inserted, "Duplicate title stem: \(stem)")
    }

    private func assertChronologicalIfShelf(_ module: DiscoveryFeedModule) {
        guard case .shelf(let id, _, let items) = module else { return }
        let keys = items.map { item in
            (item.d, DiscoveryFeedPlanner.earliestLiveShowtimeOrSentinel(for: item, todayIso: todayIso, now: referenceNow), item.id)
        }
        for index in 1..<keys.count {
            XCTAssertTrue(keys[index - 1] <= keys[index], "Shelf \(id) is not chronological at index \(index)")
        }
    }

    private func assertNoDefaultImage(_ module: DiscoveryFeedModule) {
        for item in moduleItems(module) {
            XCTAssertTrue(DiscoveryFeedPlanner.hasRealImage(item.th), "Default image slipped into \(module.id): \(item.id)")
        }
    }

    private func assertNoBackToBackBanners(_ modules: [DiscoveryFeedModule]) {
        for index in 1..<modules.count {
            XCTAssertFalse(modules[index - 1].isBanner && modules[index].isBanner, "Back-to-back banners at \(index)")
        }
    }

    private func assertZeroShiftedModules(
        from earlier: [DiscoveryFeedInsertion: [DiscoveryFeedModule]],
        to later: [DiscoveryFeedInsertion: [DiscoveryFeedModule]]
    ) {
        let laterSlots = moduleSlotMap(from: later)
        for (slot, modules) in earlier {
            assertModulesMatchSlot(modules, expectedSlot: slot, laterSlots: laterSlots)
        }
    }

    private func assertModulesMatchSlot(
        _ modules: [DiscoveryFeedModule],
        expectedSlot: DiscoveryFeedInsertion,
        laterSlots: [String: DiscoveryFeedInsertion]
    ) {
        for module in modules {
            XCTAssertEqual(laterSlots[module.id], expectedSlot, "Module \(module.id) shifted on pagination")
        }
    }

    private func moduleSlotMap(
        from insertions: [DiscoveryFeedInsertion: [DiscoveryFeedModule]]
    ) -> [String: DiscoveryFeedInsertion] {
        var result: [String: DiscoveryFeedInsertion] = [:]
        for (slot, modules) in insertions {
            recordModuleSlots(modules, slot: slot, into: &result)
        }
        return result
    }

    private func recordModuleSlots(
        _ modules: [DiscoveryFeedModule],
        slot: DiscoveryFeedInsertion,
        into map: inout [String: DiscoveryFeedInsertion]
    ) {
        for module in modules {
            map[module.id] = slot
        }
    }

    private func moduleItems(_ module: DiscoveryFeedModule) -> [LocalSearchItem] {
        switch module {
        case .shelf(_, _, let items): return items
        case .banner(_, let item, _, _, _): return [item]
        }
    }

    private func isoDay(offset: Int) -> String {
        let calendar = AppConstants.warsawCalendar
        let today = calendar.startOfDay(for: referenceNow)
        let target = calendar.date(byAdding: .day, value: offset, to: today) ?? referenceNow
        return AppConstants.isoDayFormatter.string(from: target)
    }

    private func makeItem(
        id: String,
        title: String,
        day: String,
        times: [String] = ["19:00"],
        tags: [String] = ["muzyka"],
        venue: String = "Klub Tama",
        source: String = "ebilet",
        thumb: String? = "https://cdn.example.com/poster.jpg",
        rank: Double = 40,
        flags: Int = 0,
        sourcesCount: Int = 1,
        firstSeenSec: Double? = nil,
        artist: String? = nil
    ) -> LocalSearchItem {
        let timeLabel = times.first ?? "19:00"
        return LocalSearchItem(
            id: id,
            ds: "\(title): \(timeLabel), \(venue), Poznań",
            d: day,
            tm: times,
            tg: tags,
            s: source,
            th: thumb,
            so: 0,
            rk: rank,
            fl: flags,
            sc: sourcesCount,
            fs: firstSeenSec,
            lu: nil,
            ar: artist
        )
    }
}
