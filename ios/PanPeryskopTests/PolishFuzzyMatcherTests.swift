import XCTest
@testable import PanPeryskop

final class PolishFuzzyMatcherTests: XCTestCase {
    private static let baseURL = URL(string: "https://api.panperyskop.app")!

    private func makeFixtureDocs() -> [PreparedSearchDocument] {
        PolishFuzzyMatcher.prepare([
            LocalSearchItem(
                id: "baltroczyk",
                ds: "Piotr Bałtroczyk: 19:00, Sala Ziemi",
                d: "2026-12-10",
                tm: ["19:00"],
                tg: ["komedia"],
                s: "kupbilecik",
                rk: 48
            ),
            LocalSearchItem(
                id: "podsiadlo",
                ds: "Dawid Podsiadło: 20:00, PGE Narodowy",
                d: "2026-12-15",
                tm: ["20:00"],
                tg: ["muzyka"],
                s: "ebilet",
                rk: 92,
                sc: 2
            ),
            LocalSearchItem(
                id: "polmaraton",
                ds: "Półmaraton Poznański: 09:00, Poznań (21 km)",
                d: "2027-04-12",
                tm: ["09:00"],
                tg: ["biegi"],
                s: "maratonypolskie",
                rk: 60
            ),
            LocalSearchItem(
                id: "chopin",
                ds: "Chopin & Friends - koncerty fortepianowe przy świecach: 18:30, Pałac Staszica",
                d: "2026-12-11",
                tm: ["18:30"],
                tg: ["muzyka"],
                s: "going",
                rk: 55
            ),
            LocalSearchItem(
                id: "bendler",
                ds: "Stand-up: Adam Van Bendler: 19:00, Kino Apollo",
                d: "2027-03-26",
                tm: ["19:00"],
                tg: ["komedia"],
                s: "kupbilecik",
                rk: 82,
                fl: 4,
                sc: 2
            ),
            LocalSearchItem(
                id: "cinemacity",
                ds: "Diuna 2: 17:45, Cinema City Mokotów",
                d: "2026-12-06",
                tm: ["17:45", "20:30"],
                tg: ["filmy"],
                s: "cinemacity"
            ),
            LocalSearchItem(
                id: "hiphop",
                ds: "Hip-hop Nocą: 22:00, Proxima",
                d: "2026-12-12",
                tm: ["22:00"],
                tg: ["muzyka"],
                s: "going"
            ),
            LocalSearchItem(
                id: "bermudy",
                ds: "Bermudy: 19:30, Dom Tramwajarza",
                d: "2026-12-09",
                tm: ["19:30"],
                tg: ["teatr"],
                s: "going"
            ),
            LocalSearchItem(
                id: "dolny",
                ds: "Maciej Dolny: 19:00, Klub Komediowy",
                d: "2026-12-14",
                tm: ["19:00"],
                tg: ["komedia"],
                s: "kupbilecik"
            ),
            LocalSearchItem(
                id: "dolniak",
                ds: "Grzegorz Dolniak: 20:00, Scena Relax",
                d: "2026-12-16",
                tm: ["20:00"],
                tg: ["komedia"],
                s: "ebilet"
            ),
            LocalSearchItem(
                id: "ai-meetup",
                ds: "AI Meetup Poznań: 18:00, Concordia Design",
                d: "2026-12-08",
                tm: ["18:00"],
                tg: ["meetup"],
                s: "meetup"
            ),
            LocalSearchItem(
                id: "hi-meetup",
                ds: "Hi Tech Networking: 18:00, Hub",
                d: "2026-12-08",
                tm: ["18:00"],
                tg: ["meetup"],
                s: "meetup"
            ),
            LocalSearchItem(
                id: "main-event",
                ds: "Main Stage Show: 21:00, Arena",
                d: "2026-12-08",
                tm: ["21:00"],
                tg: ["muzyka"],
                s: "going"
            ),
            LocalSearchItem(
                id: "club-lu",
                ds: "Late Night Techno: 23:00, Warszawa",
                d: "2026-12-13",
                tm: ["23:00"],
                tg: ["muzyka"],
                s: "ra",
                lu: "Smolna 38"
            ),
        ])
    }

    private func makePost(
        id: String,
        source: String? = "kupbilecik",
        isSoldOut: Bool = false,
        rankScore: Double? = nil,
        signalFlags: Int? = nil,
        badges: [String]? = nil,
        sourcesCount: Int? = nil,
        firstSeenAt: Double? = nil
    ) -> Post {
        Post(
            id: id,
            user_id: "u-seed",
            type: .photo,
            lat: 52.23,
            lng: 21.01,
            description: "Event \(id): 19:00, Venue",
            media_key: nil,
            thumb_key: nil,
            created_at: 1_796_533_200_000,
            likes_count: 0,
            views_count: 0,
            shares_count: 0,
            dislikes_count: 0,
            grid_cell_id: nil,
            liked: false,
            disliked: false,
            watched: false,
            author_name: "seed",
            media_url: nil,
            thumb_url: nil,
            author_avatar_url: nil,
            is_sponsored: false,
            category: AppConstants.categoryEvents,
            link_url: "https://example.com/\(id)",
            is_sold_out: isSoldOut,
            showtimes: ["19:00"],
            tags: ["komedia"],
            distinction: nil,
            source: source,
            meta: nil,
            rankScore: rankScore,
            signalFlags: signalFlags,
            badges: badges,
            sourcesCount: sourcesCount,
            firstSeenAt: firstSeenAt
        )
    }

    func testPolishDiacriticsAndStrokedLFolding() {
        XCTAssertEqual(PolishFuzzyMatcher.normalize("ĄĆĘŁŃÓŚŹŻąćęłńóśźż"), "acelnoszzacelnoszz")
        XCTAssertEqual(PolishFuzzyMatcher.normalize("Piotr Bałtroczyk"), "piotr baltroczyk")
        XCTAssertEqual(PolishFuzzyMatcher.normalize("Łódź"), "lodz")
    }

    func testAllTwentySpecCasesAndSurnameRescue() {
        let docs = makeFixtureDocs()
        XCTAssertTrue(ids("baltroczyk", in: docs).contains("baltroczyk"))
        XCTAssertTrue(ids("podsiadlo", in: docs).contains("podsiadlo"))
        XCTAssertEqual(ids("polmaraton", in: docs).first, "polmaraton")
        XCTAssertTrue(ids("swiece chopin", in: docs).contains("chopin"))
        XCTAssertTrue(ids("posiadlo", in: docs).contains("podsiadlo"))
        XCTAssertTrue(ids("choipn", in: docs).contains("chopin"))
        XCTAssertTrue(ids("bendor", in: docs).contains("bendler"))
        XCTAssertEqual(ids("Standup", in: docs).first, "bendler")
        XCTAssertEqual(ids("stand up", in: docs).first, "bendler")
        XCTAssertTrue(ids("cinemacity", in: docs).contains("cinemacity"))
        XCTAssertEqual(ids("hiphop", in: docs).first, "hiphop")
        XCTAssertTrue(ids("spektakl", in: docs).contains("bermudy"))
        XCTAssertTrue(ids("kabaret", in: docs).contains("baltroczyk"))

        let dolniakIds = ids("Maciek dolniak", in: docs)
        XCTAssertEqual(dolniakIds.prefix(2), ["dolny", "dolniak"])

        XCTAssertTrue(ids("Piotrek baltroczyk", in: docs).contains("baltroczyk"))
        XCTAssertTrue(ids("tramwajarz", in: docs).contains("bermudy"))
        XCTAssertTrue(ids("bendler adam", in: docs).contains("bendler"))

        let aiIds = ids("ai", in: docs)
        XCTAssertEqual(aiIds, ["ai-meetup"])
        XCTAssertTrue(ids("xyzqwerty", in: docs).isEmpty)

        let filtered = PolishFuzzyMatcher.search(query: "Maciek dolniak", in: docs) { item in
            item.tg.contains("biegi")
        }
        XCTAssertTrue(filtered.inFilter.isEmpty)
        XCTAssertEqual(filtered.outsideFilterCount, 2)
        XCTAssertTrue(ids("smolna", in: docs).contains("club-lu"))
    }

    func testOperaSynonymMatchesMuzykaAndTeatr() {
        let tags = Set(PolishFuzzyMatcher.synonymTags(for: "opera"))
        XCTAssertEqual(tags, ["muzyka", "teatr"])
    }

    func testJaroWinklerAndOSAMetrics() {
        let score = PolishFuzzyMatcher.jaroWinkler("dolniak", "dolny")
        XCTAssertEqual(score, 0.874, accuracy: 0.002)
        XCTAssertEqual(PolishFuzzyMatcher.optimalStringAlignmentDistance("choipn", "chopin"), 1)
        XCTAssertEqual(PolishFuzzyMatcher.optimalStringAlignmentDistance("posiadlo", "podsiadlo"), 1)
        XCTAssertEqual(PolishFuzzyMatcher.optimalStringAlignmentDistance("bendor", "bendler"), 2)
        XCTAssertTrue(PolishFuzzyMatcher.search(query: "a", in: makeFixtureDocs()).isEmpty)
    }

    func testPolishResultsPluralization() {
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(0), "0 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(1), "1 wynik")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(2), "2 wyniki")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(4), "4 wyniki")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(5), "5 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(11), "11 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(12), "12 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(14), "14 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(21), "21 wyników")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(22), "22 wyniki")
        XCTAssertEqual(PolishFuzzyMatcher.resultsCountLabel(25), "25 wyników")
    }

    func testHighlightDistributorAntiFatigueRules() {
        let soldOut = makePost(id: "sold", isSoldOut: true, rankScore: 99, badges: ["popular"])
        let cinema = makePost(id: "cine", source: "helios", rankScore: 99, badges: ["popular"])
        let freshOnly = makePost(id: "new", rankScore: 5, badges: ["new"])
        let filler = (0..<6).map { makePost(id: "f\($0)", rankScore: 0) }
        let blocked = HighlightDistributor.highlightedIDs(for: [("2026-12-06", [soldOut, cinema, freshOnly] + filler)])
        XCTAssertTrue(blocked.isEmpty)

        let tiny = [makePost(id: "t0", rankScore: 80, badges: ["popular"]), makePost(id: "t1", rankScore: 80, badges: ["popular"])]
        XCTAssertTrue(HighlightDistributor.highlightedIDs(for: [("2026-12-06", tiny)]).isEmpty)

        let threeRows = [
            makePost(id: "s0", rankScore: 35, badges: ["featured"]),
            makePost(id: "s1", rankScore: 90, badges: ["popular"]),
            makePost(id: "s2", rankScore: 10),
        ]
        XCTAssertEqual(HighlightDistributor.highlightedIDs(for: [("2026-12-06", threeRows)]), ["s1"])

        let smallDayA = (0..<9).map { makePost(id: "a\($0)", rankScore: 60, badges: ["featured"]) }
        let smallDayB = (0..<6).map { makePost(id: "b\($0)", rankScore: 60, badges: ["featured"]) }
        let pickedSmall = HighlightDistributor.highlightedIDs(for: [("2026-12-06", smallDayA), ("2026-12-07", smallDayB)])
        XCTAssertLessThanOrEqual(smallDayA.filter { pickedSmall.contains($0.id) }.count, 1)
        XCTAssertLessThanOrEqual(smallDayB.filter { pickedSmall.contains($0.id) }.count, 1)
        XCTAssertLessThanOrEqual(pickedSmall.count, 3)

        let bigDay = (0..<12).map { makePost(id: "big\($0)", rankScore: 70, badges: ["popular"]) }
        let pickedBig = HighlightDistributor.highlightedIDs(for: [("2026-12-06", bigDay)])
        XCTAssertEqual(pickedBig.count, 2)
        let indices = bigDay.enumerated().compactMap { pickedBig.contains($0.element.id) ? $0.offset : nil }
        XCTAssertEqual(indices.count, 2)
        XCTAssertGreaterThanOrEqual(indices[1] - indices[0], 4)
        XCTAssertLessThanOrEqual(indices.filter { $0 < 4 }.count, 1)

        let multiDay = (0..<5).map { day in
            ("2026-12-0\(day + 1)", (0..<5).map { row in
                makePost(id: "d\(day)r\(row)", rankScore: 50 + Double(row), badges: ["featured"])
            })
        }
        let pickedMulti = HighlightDistributor.highlightedIDs(for: multiDay)
        XCTAssertLessThanOrEqual(pickedMulti.count, 5)
        let flat = multiDay.flatMap(\.1)
        let flatIndices = flat.enumerated().compactMap { pickedMulti.contains($0.element.id) ? $0.offset : nil }
        for pair in zip(flatIndices, flatIndices.dropFirst()) {
            XCTAssertGreaterThanOrEqual(pair.1 - pair.0, 4)
        }
    }

    func testMidFeedShelfInsertionDayIndex() {
        XCTAssertNil(HighlightDistributor.midFeedShelfInsertionDayIndex(for: []))
        XCTAssertNil(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 5)]))
        XCTAssertNil(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 6)]))
        XCTAssertNil(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 2), ("d2", 3)]))
        XCTAssertEqual(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 3), ("d2", 3)]), 1)
        XCTAssertEqual(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 8), ("d2", 2)]), 0)
        XCTAssertEqual(HighlightDistributor.midFeedShelfInsertionDayIndex(for: [("d1", 2), ("d2", 3), ("d3", 4)]), 2)
    }

    func testLocalSearchItemDecodingPreviewAndLiveness() throws {
        let json = """
        {
          "city": "warszawa",
          "v": 1,
          "generatedAt": 1796579900000,
          "count": 1,
          "items": [
            {
              "id": "p-1",
              "ds": "Stand-up: Adam Van Bendler: 19:00, Kino Apollo",
              "d": "2026-12-06",
              "tm": ["19:00"],
              "tg": ["komedia"],
              "s": "kupbilecik",
              "th": "/media/posts/p-1/thumb.jpg",
              "so": 0,
              "rk": 82.0,
              "fl": 4,
              "sc": 2,
              "fs": 1796400000,
              "lu": "Sala Główna"
            }
          ]
        }
        """
        let decoded = try JSONDecoder().decode(LocalSearchIndexResponse.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.city, "warszawa")
        XCTAssertEqual(decoded.v, 1)
        XCTAssertEqual(decoded.count, 1)
        let item = try XCTUnwrap(decoded.items.first)
        XCTAssertEqual(item.firstSeenAtMs, 1_796_400_000_000)

        let preview = item.toPreviewPost(baseURL: Self.baseURL)
        XCTAssertEqual(preview.resolvedThumbURL?.absoluteString, "https://api.panperyskop.app/media/posts/p-1/thumb.jpg")
        XCTAssertEqual(preview.primarySignalBadge, .popular)
        XCTAssertEqual(preview.clubNight?.venue, "Sala Główna")
        XCTAssertEqual(preview.rankScore, 82.0)
        XCTAssertEqual(preview.sourcesCount, 2)
        XCTAssertEqual(preview.firstSeenAt, 1_796_400_000_000)

        let isoFormatter = ISO8601DateFormatter()
        let liveNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T19:59:00+01:00"))
        let expiredNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T20:01:00+01:00"))
        XCTAssertTrue(item.isLive(todayIso: "2026-12-06", now: liveNow))
        XCTAssertFalse(item.isLive(todayIso: "2026-12-06", now: expiredNow))
        XCTAssertTrue(item.isLive(todayIso: "2026-12-05", now: expiredNow))
        XCTAssertFalse(item.isLive(todayIso: "2026-12-07", now: liveNow))

        let allDay = LocalSearchItem(id: "p-all", ds: "Festiwal: 00:00, Park", d: "2026-12-06", tm: ["00:00"])
        XCTAssertTrue(allDay.isLive(todayIso: "2026-12-06", now: expiredNow))
    }

    func testLiveShowtimesAndPreviewTrimming() throws {
        let isoFormatter = ISO8601DateFormatter()
        let eveningNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T20:35:00+01:00"))
        let multi = LocalSearchItem(
            id: "dzika-noc",
            ds: "Dzika noc 2: 15:50, Helios Posnania",
            d: "2026-12-06",
            tm: ["15:50", "18:50", "21:20"],
            tg: ["filmy"],
            s: "helios"
        )
        XCTAssertEqual(multi.liveShowtimes(todayIso: "2026-12-06", now: eveningNow), ["21:20"])
        XCTAssertTrue(multi.isLive(todayIso: "2026-12-06", now: eveningNow))

        let trimmedPreview = multi.toPreviewPost(baseURL: Self.baseURL, todayIso: "2026-12-06", now: eveningNow)
        XCTAssertEqual(trimmedPreview.showtimes, ["21:20"])
        XCTAssertEqual(DiscoveryDateLabel.format(post: trimmedPreview, now: eveningNow), "Dziś · 21:20")

        let untrimmedPreview = multi.toPreviewPost(baseURL: Self.baseURL)
        XCTAssertEqual(untrimmedPreview.showtimes, ["15:50", "18:50", "21:20"])

        let lateNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T22:25:00+01:00"))
        XCTAssertEqual(multi.liveShowtimes(todayIso: "2026-12-06", now: lateNow), [])
        XCTAssertFalse(multi.isLive(todayIso: "2026-12-06", now: lateNow))
        XCTAssertNil(multi.toPreviewPost(baseURL: Self.baseURL, todayIso: "2026-12-06", now: lateNow).showtimes)

        let graceBoundary = LocalSearchItem(
            id: "grace",
            ds: "Film: 19:34, Helios",
            d: "2026-12-06",
            tm: ["19:34", "19:35", "19:36"],
            tg: ["filmy"],
            s: "helios"
        )
        XCTAssertEqual(graceBoundary.liveShowtimes(todayIso: "2026-12-06", now: eveningNow), ["19:36"])

        let future = LocalSearchItem(
            id: "future-film",
            ds: "Dzika noc 2: 15:50, Helios Posnania",
            d: "2026-12-07",
            tm: ["15:50", "18:50", "21:20"],
            tg: ["filmy"],
            s: "helios"
        )
        XCTAssertEqual(future.liveShowtimes(todayIso: "2026-12-06", now: eveningNow), ["15:50", "18:50", "21:20"])
        XCTAssertEqual(
            future.toPreviewPost(baseURL: Self.baseURL, todayIso: "2026-12-06", now: eveningNow).showtimes,
            ["15:50", "18:50", "21:20"]
        )

        let allDay = LocalSearchItem(id: "all-day", ds: "Festiwal: 00:00, Park", d: "2026-12-06", tm: ["00:00"])
        XCTAssertEqual(allDay.liveShowtimes(todayIso: "2026-12-06", now: eveningNow), ["00:00"])
        XCTAssertEqual(
            allDay.toPreviewPost(baseURL: Self.baseURL, todayIso: "2026-12-06", now: eveningNow).showtimes,
            ["00:00"]
        )

        let mixed = LocalSearchItem(
            id: "mixed",
            ds: "Wydarzenie: 00:00, Park",
            d: "2026-12-06",
            tm: ["00:00", "15:50", "21:20"]
        )
        XCTAssertEqual(mixed.liveShowtimes(todayIso: "2026-12-06", now: eveningNow), ["00:00", "21:20"])
    }

    func testHydratedPostTrimsExpiredSameDayShowtimesAndBookings() throws {
        let isoFormatter = ISO8601DateFormatter()
        let eveningNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T20:35:00+01:00"))
        let lateNow = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T22:25:00+01:00"))
        let dayStart = try XCTUnwrap(isoFormatter.date(from: "2026-12-06T06:00:00+01:00"))
        let bookings = [
            ShowtimeBooking(time: "15:50", kind: "link", params: ["url": "https://bilety.example.com/1550"]),
            ShowtimeBooking(time: "18:50", kind: "link", params: ["url": "https://bilety.example.com/1850"]),
            ShowtimeBooking(time: "21:20", kind: "link", params: ["url": "https://bilety.example.com/2120"]),
        ]
        let hydrated = Post(
            id: "hydrated-film",
            user_id: "u-seed",
            type: .photo,
            lat: 52.4,
            lng: 16.9,
            description: "Dzika noc 2: 15:50, Helios Posnania",
            media_key: nil,
            thumb_key: nil,
            created_at: Int64(dayStart.timeIntervalSince1970 * 1000),
            likes_count: 0,
            views_count: 0,
            shares_count: 0,
            dislikes_count: 0,
            grid_cell_id: nil,
            liked: false,
            disliked: false,
            watched: false,
            author_name: "helios",
            media_url: nil,
            thumb_url: nil,
            author_avatar_url: nil,
            is_sponsored: false,
            category: AppConstants.categoryEvents,
            link_url: "https://helios.example.com/film",
            is_sold_out: false,
            showtimes: ["15:50", "18:50", "21:20"],
            showtime_booking: bookings,
            tags: ["filmy"],
            distinction: nil,
            source: "helios",
            meta: nil
        )

        let trimmed = LocalDiscoveryStore.trimmingExpiredShowtimes(
            hydrated,
            todayIso: "2026-12-06",
            now: eveningNow
        )
        XCTAssertEqual(trimmed.showtimes, ["21:20"])
        XCTAssertEqual(trimmed.showtime_booking?.map(\.time), ["21:20"])
        XCTAssertEqual(
            trimmed.preferredURL(selectedShowtime: "15:50")?.absoluteString,
            "https://bilety.example.com/2120"
        )
        XCTAssertEqual(
            trimmed.preferredURL(selectedShowtime: nil)?.absoluteString,
            "https://bilety.example.com/2120"
        )

        let fullyExpired = LocalDiscoveryStore.trimmingExpiredShowtimes(
            hydrated,
            todayIso: "2026-12-06",
            now: lateNow
        )
        XCTAssertNil(fullyExpired.showtimes)
        XCTAssertNil(fullyExpired.showtime_booking)
        XCTAssertEqual(
            fullyExpired.preferredURL(selectedShowtime: "21:20")?.absoluteString,
            "https://helios.example.com/film"
        )
    }

    func testHugePastedQueryCapsTokensSafely() {
        let docs = makeFixtureDocs()
        let repeatedWords = Array(repeating: "chopin", count: 5_000).joined(separator: " ")
        XCTAssertTrue(ids(repeatedWords, in: docs).contains("chopin"))

        let trailingNoise = (["chopin"] + Array(repeating: "chopin", count: 15) + Array(repeating: "zzzzzz", count: 5_000))
            .joined(separator: " ")
        XCTAssertTrue(ids(trailingNoise, in: docs).contains("chopin"))

        let repeatedHyphens = Array(repeating: "stand", count: 5_000).joined(separator: "-")
        XCTAssertTrue(ids(repeatedHyphens, in: docs).contains("bendler"))

        let leadingPunctuation = (Array(repeating: "-", count: 1_000) + ["chopin"]).joined(separator: " ")
        XCTAssertTrue(ids(leadingPunctuation, in: docs).contains("chopin"))
    }

    func testPostSignalDecodingBackwardCompatibilityAndBadgeSuppression() throws {
        let legacyJson = """
        {
          "id": "legacy-1",
          "user_id": "u1",
          "type": "photo",
          "lat": 52.0,
          "lng": 21.0,
          "description": "Legacy Event: 19:00, Club",
          "created_at": 1796533200000,
          "likes_count": 0,
          "views_count": 0,
          "shares_count": 0,
          "dislikes_count": 0,
          "liked": false,
          "disliked": false,
          "watched": false,
          "author_name": "seed"
        }
        """
        let legacy = try JSONDecoder().decode(Post.self, from: Data(legacyJson.utf8))
        XCTAssertNil(legacy.rankScore)
        XCTAssertNil(legacy.signalFlags)
        XCTAssertNil(legacy.badges)
        XCTAssertNil(legacy.sourcesCount)
        XCTAssertNil(legacy.firstSeenAt)
        XCTAssertNil(legacy.primarySignalBadge)

        let soldOut = makePost(id: "s", isSoldOut: true, rankScore: 90, badges: ["popular"])
        let cinema = makePost(id: "c", source: "multikino", rankScore: 90, badges: ["featured"])
        let popular = makePost(id: "p", rankScore: 10, badges: ["new", "popular"])
        let freshNow = Date(timeIntervalSince1970: 1_796_580_000)
        let fresh = makePost(id: "f", firstSeenAt: (1_796_580_000 - 3600) * 1000)
        let stale = makePost(id: "st", firstSeenAt: (1_796_580_000 - 73 * 3600) * 1000)

        XCTAssertNil(soldOut.primarySignalBadge)
        XCTAssertNil(cinema.primarySignalBadge)
        XCTAssertEqual(popular.primarySignalBadge, .popular)
        XCTAssertEqual(fresh.primarySignalBadge(at: freshNow), .new)
        XCTAssertNil(stale.primarySignalBadge(at: freshNow))
        XCTAssertEqual(popular.with(liked: true).badges, ["new", "popular"])
    }

    func testDiscoveryAPIClientOmitsAuthHeaderAndHandles304() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let client = HTTPClient(baseURL: "https://test.local", session: URLSession(configuration: config))
        defer { StubURLProtocol.handler = nil }

        StubURLProtocol.handler = { request in
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(request.url?.path, "/stories/search-index")
            XCTAssertEqual(request.value(forHTTPHeaderField: "If-None-Match"), "W/\"war-1\"")
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 304,
                httpVersion: nil,
                headerFields: ["ETag": "W/\"war-1\""]
            )!
            return (response, Data())
        }
        let notModified = try await APIClient.fetchSearchIndex(cityId: "warszawa", ifNoneMatch: "W/\"war-1\"", using: client)
        XCTAssertNil(notModified.response)
        XCTAssertEqual(notModified.etag, "W/\"war-1\"")

        let emptyByIDs = try await APIClient.fetchStoriesByIDs(["", "   "], using: client)
        XCTAssertTrue(emptyByIDs.isEmpty)

        StubURLProtocol.handler = { request in
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(request.url?.path, "/stories/highlights")
            let body = #"{"city":"warszawa","featured":[],"newest":[],"generatedAt":1796579900000}"#
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
        let highlights = try await APIClient.fetchHighlights(cityId: "warszawa", using: client)
        XCTAssertEqual(highlights.city, "warszawa")
        XCTAssertTrue(highlights.featured.isEmpty)

        StubURLProtocol.handler = { request in
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(request.url?.path, "/stories/search-index")
            let body = #"{"city":"poznan","v":1,"generatedAt":1796579900000,"count":0,"items":[]}"#
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: ["ETag": "W/\"poz-2\""]
            )!
            return (response, Data(body.utf8))
        }
        let freshIndex = try await APIClient.fetchSearchIndex(cityId: "poznan", using: client)
        XCTAssertEqual(freshIndex.response?.city, "poznan")
        XCTAssertEqual(freshIndex.etag, "W/\"poz-2\"")

        let idsInput = (0..<35).map { "id-\($0)" } + ["id-0", " id-1 "]
        final class RequestCounter: @unchecked Sendable {
            var batchSizes: [Int] = []
        }
        let counter = RequestCounter()
        StubURLProtocol.handler = { request in
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(request.url?.path, "/stories/by-ids")
            let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let rawIDs = items.first(where: { $0.name == "ids" })?.value ?? ""
            counter.batchSizes.append(rawIDs.split(separator: ",").count)
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(#"{"stories":[]}"#.utf8))
        }
        _ = try await APIClient.fetchStoriesByIDs(idsInput, using: client)
        XCTAssertEqual(counter.batchSizes, [30, 5])
    }

    private func ids(_ query: String, in docs: [PreparedSearchDocument]) -> [String] {
        PolishFuzzyMatcher.search(query: query, in: docs).map(\.id)
    }
}
