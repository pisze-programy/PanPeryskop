import Foundation

struct DiscoveryHubCategory: Identifiable, Sendable, Hashable {
    let id: String
    let label: String
    let symbolName: String
    let count: Int
    let query: String
}

struct DiscoveryHubShelf: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let items: [LocalSearchItem]
}

struct DiscoveryHubArtist: Identifiable, Sendable, Hashable {
    let id: String
    let name: String
    let imageURL: String?
    let eventCount: Int
}

struct DiscoveryHubVenue: Identifiable, Sendable, Hashable {
    let id: String
    let name: String
    let imageURL: String?
    let eventCount: Int
}

struct DiscoveryHubData: Sendable, Equatable {
    let cityName: String
    let categories: [DiscoveryHubCategory]
    let mixShelf: DiscoveryHubShelf?
    let artists: [DiscoveryHubArtist]
    let venues: [DiscoveryHubVenue]
    let newestShelf: DiscoveryHubShelf?
    let categoryShelves: [DiscoveryHubShelf]

    var isEmpty: Bool {
        categories.isEmpty
            && mixShelf == nil
            && artists.isEmpty
            && venues.isEmpty
            && newestShelf == nil
            && categoryShelves.isEmpty
    }
}

enum DiscoveryHubBuilder: Sendable {
    static let minimumArtists = 3
    static let maximumArtists = 15
    static let minimumVenues = 2
    static let maximumVenues = 12
    static let maximumCategoryShelves = 3

    private static let minimumMultiEventVenues = 3
    private static let artistMinLength = 2
    private static let artistMaxLength = 36
    private static let venueMinLength = 2
    private static let multiDateArtistBoost: Double = 25
    private static let artistEventCountWeight: Double = 8
    private static let polishLocale = Locale(identifier: "pl_PL")
    private static let artistEligibleTags: Set<String> = ["muzyka", "komedia"]

    private static let categorySpecs: [(id: String, label: String, symbol: String, query: String)] = [
        ("muzyka", "Muzyka", "music.mic", "Muzyka"),
        ("komedia", "Komedia", "face.smiling", "Komedia"),
        ("teatr", "Teatr", "theatermasks", "Teatr"),
        ("meetup", "Meetup", "person.3", "Meetup"),
        ("biegi", "Biegi", "figure.run", "Biegi"),
        ("inne", "Inne", "sparkles", "Inne"),
        ("filmy", "Filmy", "film", "Filmy"),
    ]

    private static let categoryOrder: [String: Int] = Dictionary(
        uniqueKeysWithValues: categorySpecs.enumerated().map { ($0.element.id, $0.offset) }
    )

    private static let leadingEventPrefixes = [
        "stand-up:",
        "stand up:",
        "koncert:",
        "kabaret:",
    ]

    private static let tributeKeywords: [StaticString] = [
        "przy swiecach",
        "candlelight",
        "tribute",
        "symfonicz",
    ]

    private static let trailingArtistSuffixes = [
        " w nowym programie",
        " w programie",
        " - nowy program",
        " nowy program",
        " stand-up",
        " stand up",
        " w trasie",
    ]

    private static let promoterSuffixes = [
        " zaprasza",
        " zapraszaja",
        " presents",
        " prezentuje",
    ]

    private static let genericArtistContains: [StaticString] = [
        "wielka gala",
        "wielki koncert",
        "gala operowa",
        "gala noworoczna",
        "niezapomniany wieczor",
    ]

    private static let genericArtistSuffixes = [
        " koncert",
        " festiwal",
        " festival",
    ]

    private static let genericArtistPrefixes = [
        "nowy program",
        "w programie",
        "spektakl",
        "wieczor",
        "festiwal",
        "gala",
        "koncert",
        "impreza",
        "open mic",
        "testy",
        "support",
        "sylwester",
        "premiera",
        "bilety",
        "muzyka",
        "stand-up",
        "stand up",
        "standup",
    ]

    private static let genericArtistExact: Set<String> = [
        "kabaret",
        "show",
        "bal",
        "noc",
        "quiz",
        "karaoke",
        "jam session",
        "trasa",
        "scena",
        "klub",
        "disco",
        "party",
    ]

    private static let leadingQuotes: Set<Character> = ["\"", "„", "”", "«", "»", "'"]
    private static let trailingNoiseCharacters = CharacterSet(charactersIn: ".,;:!?/-–—…(")
        .union(.whitespacesAndNewlines)
    private static let explicitTrailingNoiseCharacters = CharacterSet(charactersIn: ",;:!?/-–—…(")
        .union(.whitespacesAndNewlines)

    private static let lowercaseConnectors: Set<String> = [
        "w", "we", "i", "z", "ze", "na", "do", "od", "u", "o", "po",
        "pod", "nad", "przy", "za", "im.", "nr", "de", "of", "the", "and",
    ]

    private static let preservedUppercaseTokens: Set<String> = [
        "II", "III", "IV", "VI", "VII", "VIII", "IX", "X", "XI", "XII",
        "CK", "DK", "MOK", "MDK", "CSK", "MTP", "ACK", "BOK", "MCK",
        "NCK", "GOK", "WOK", "ZDK", "OK", "OSIR", "MOSIR", "AWF", "UAM",
        "UW", "UJ", "AGH", "PKIN", "PGE", "COS", "ICE", "TAURON", "ERGO",
    ]

    private static let irregularCityLocativeStems: [String: [String]] = [
        "bialystok": ["bialymstok", "bialystok"],
        "lodz": ["lodzi", "lodz"],
        "krakow": ["krakowi", "krakow"],
        "wroclaw": ["wroclawi", "wroclaw"],
        "rzeszow": ["rzeszowi", "rzeszow"],
        "zielona gora": ["zielonej gor", "zielona gor"],
        "gorzow wielkopolski": ["gorzowi", "gorzow"],
        "bielsko-biala": ["bielsku", "bielsko"],
        "czestochowa": ["czestochowi", "czestochow"],
        "warszawa": ["warszawi", "warszaw"],
        "poznan": ["poznani", "poznan"],
        "koszalin": ["koszalini", "koszalin"],
        "kolobrzeg": ["kolobrzeg"],
        "gdansk": ["gdansk"],
        "gdynia": ["gdyni", "gdyn"],
        "sopot": ["sopoci", "sopot"],
        "szczecin": ["szczecini", "szczecin"],
        "torun": ["toruni", "torun"],
        "lublin": ["lublini", "lublin"],
        "katowice": ["katowic"],
        "bydgoszcz": ["bydgoszcz"],
        "olsztyn": ["olsztyni", "olsztyn"],
        "kielce": ["kielc"],
        "opole": ["opol"],
        "zakopane": ["zakopan"],
        "radom": ["radomi", "radom"],
        "gliwice": ["gliwic"],
    ]

    private struct CityContext: Sendable {
        let normalizedTokens: String
        let locativeStems: [String]

        init(cityName: String) {
            self.normalizedTokens = PolishFuzzyMatcher.normalizedTokenPhrase(cityName)
            self.locativeStems = DiscoveryHubBuilder.cityLocativeStems(for: cityName)
        }
    }

    private struct HubCandidate {
        let item: LocalSearchItem
        let hasRealImage: Bool
    }

    private struct ArtistAccumulator {
        let key: String
        var displayName: String
        var hasMixedCase: Bool
        var eventCount = 0
        var distinctDays: Set<String> = []
        var maxRank: Double = 0
        var bestImage: String?
        var bestImageTier = -1
        var bestImageRank: Double = -1
    }

    private struct VenueAccumulator {
        let key: String
        var displayName: String
        var hasMixedCase: Bool
        var eventCount = 0
        var maxRank: Double = 0
        var bestImage: String?
        var bestImageTier = -1
        var bestImageRank: Double = -1
    }

    static func build(
        items: [LocalSearchItem],
        cityName: String,
        todayIso: String? = nil,
        now: Date = Date()
    ) -> DiscoveryHubData {
        let resolvedToday = todayIso ?? AppConstants.isoDayFormatter.string(from: now)
        let city = CityContext(cityName: cityName)
        let collected = collectHubInputs(from: items, todayIso: resolvedToday, now: now)
        let allPhotoTags = DiscoveryFeedPlanner.photoShelfCategories.map(\.id)

        let categories = buildCategories(from: collected.categoryCounts)
        let preparedBuckets = DiscoveryFeedPlanner.prepareMixBuckets(
            from: collected.photoEligible,
            allowedTags: allPhotoTags,
            allowUntagged: true
        )
        var dedupe = DiscoveryDedupeState()
        let mixShelf = buildMixShelf(
            prepared: preparedBuckets,
            cityName: cityName,
            allowedTags: allPhotoTags,
            dedupe: &dedupe,
            todayIso: resolvedToday,
            now: now
        )
        let artists = extractArtists(from: collected.candidates, city: city)
        let venues = extractVenues(from: collected.candidates, city: city)
        let newestShelf = buildNewestShelf(
            from: collected.photoEligible,
            dedupe: &dedupe,
            todayIso: resolvedToday,
            now: now
        )
        let categoryShelves = buildCategoryShelves(
            sortedBuckets: preparedBuckets.allBuckets,
            allowedTags: allPhotoTags,
            dedupe: &dedupe,
            todayIso: resolvedToday,
            now: now
        )
        return DiscoveryHubData(
            cityName: cityName,
            categories: categories,
            mixShelf: mixShelf,
            artists: artists,
            venues: venues,
            newestShelf: newestShelf,
            categoryShelves: categoryShelves
        )
    }

    static func datesCountLabel(_ count: Int) -> String {
        let magnitude = abs(count)
        if magnitude == 1 { return "\(count) termin" }
        let mod100 = magnitude % 100
        let mod10 = magnitude % 10
        if (2...4).contains(mod10) && !(12...14).contains(mod100) {
            return "\(count) terminy"
        }
        return "\(count) terminów"
    }

    static func extractArtistName(from item: LocalSearchItem, cityName: String = "") -> String? {
        extractArtistName(from: item, city: CityContext(cityName: cityName))
    }

    static func cleanVenueName(_ raw: String, cityName: String) -> String? {
        cleanedVenueEntry(raw, city: CityContext(cityName: cityName))?.name
    }

    static func extractArtists(from items: [LocalSearchItem], cityName: String = "") -> [DiscoveryHubArtist] {
        let city = CityContext(cityName: cityName)
        let candidates = items.map { HubCandidate(item: $0, hasRealImage: DiscoveryFeedPlanner.hasRealImage($0.th)) }
        return extractArtists(from: candidates, city: city)
    }

    static func extractVenues(from items: [LocalSearchItem], cityName: String) -> [DiscoveryHubVenue] {
        let city = CityContext(cityName: cityName)
        let candidates = items.map { HubCandidate(item: $0, hasRealImage: DiscoveryFeedPlanner.hasRealImage($0.th)) }
        return extractVenues(from: candidates, city: city)
    }

    private static func collectHubInputs(
        from items: [LocalSearchItem],
        todayIso: String,
        now: Date
    ) -> (categoryCounts: [String: Int], candidates: [HubCandidate], photoEligible: [LocalSearchItem]) {
        var counts: [String: Int] = [:]
        var candidates: [HubCandidate] = []
        var photoEligible: [LocalSearchItem] = []
        for item in items {
            recordLiveHubItem(
                item,
                todayIso: todayIso,
                now: now,
                counts: &counts,
                candidates: &candidates,
                photoEligible: &photoEligible
            )
        }
        return (counts, candidates, photoEligible)
    }

    private static func recordLiveHubItem(
        _ item: LocalSearchItem,
        todayIso: String,
        now: Date,
        counts: inout [String: Int],
        candidates: inout [HubCandidate],
        photoEligible: inout [LocalSearchItem]
    ) {
        guard item.isLive(todayIso: todayIso, now: now) else { return }
        accumulateCategoryCounts(for: item, into: &counts)
        guard !item.isSoldOut, !DiscoveryFeedPlanner.isCinema(item) else { return }
        let hasPhoto = DiscoveryFeedPlanner.hasRealImage(item.th)
        candidates.append(HubCandidate(item: item, hasRealImage: hasPhoto))
        guard hasPhoto else { return }
        photoEligible.append(item)
    }

    private static func extractArtistName(from item: LocalSearchItem, city: CityContext) -> String? {
        if let explicit = cleanedArtistCandidate(item.ar, city: city, isExplicit: true) {
            return explicit
        }
        guard item.tg.contains(where: { artistEligibleTags.contains($0) }) else { return nil }
        let fullTitle = String(DiscoveryFeedPlanner.trimWhitespace(PolishFuzzyMatcher.splitEventDescription(item.ds).title))
        guard !fullTitle.isEmpty, !isTributeTitle(fullTitle) else { return nil }
        let withoutEventPrefix = stripLeadingEventPrefix(fullTitle)
        let withoutCityShout = stripLeadingCityShoutPrefix(withoutEventPrefix, city: city)
        let stripped = stripLeadingEventPrefix(withoutCityShout)
        guard let first = stripped.first, !leadingQuotes.contains(first) else { return nil }
        guard let segment = prefixBeforeFirstDelimiter(in: stripped) else { return nil }
        return cleanedArtistCandidate(segment, city: city, isExplicit: false)
    }

    private static func cleanedVenueEntry(_ raw: String, city: CityContext) -> (name: String, key: String)? {
        let firstSegment = raw.split(separator: ",", maxSplits: 1).first ?? raw[...]
        let trimmed = trimTrailingNoise(firstSegment)
        guard !trimmed.isEmpty else { return nil }
        let normalizedInitial = PolishFuzzyMatcher.normalize(trimmed)
        guard !DiscoveryFeedPlanner.containsLowercaseASCII(normalizedInitial, needle: "unnamed road") else { return nil }
        guard !isOnlinePlaceholder(normalizedInitial) else { return nil }
        let withoutCity = stripTrailingCitySuffix(trimmed, city: city)
        let cleaned = trimTrailingNoise(withoutCity[...])
        guard cleaned.count >= venueMinLength else { return nil }
        let key = PolishFuzzyMatcher.normalizedTokenPhrase(cleaned)
        guard !isBareCityKey(key, city: city) else { return nil }
        return (normalizeAllCapsIfNeeded(cleaned), key)
    }

    private static func extractArtists(from candidates: [HubCandidate], city: CityContext) -> [DiscoveryHubArtist] {
        var groups: [String: ArtistAccumulator] = [:]
        for candidate in candidates {
            recordArtist(from: candidate, city: city, into: &groups)
        }
        let ranked = groups.values
            .filter { $0.bestImage != nil }
            .sorted(by: compareArtistAccumulators)
        guard ranked.count >= minimumArtists else { return [] }
        return ranked.prefix(maximumArtists).map { acc in
            DiscoveryHubArtist(
                id: acc.key,
                name: normalizeMultiWordAllCapsArtist(acc.displayName),
                imageURL: acc.bestImage,
                eventCount: acc.eventCount
            )
        }
    }

    private static func extractVenues(from candidates: [HubCandidate], city: CityContext) -> [DiscoveryHubVenue] {
        var groups: [String: VenueAccumulator] = [:]
        for candidate in candidates {
            recordVenue(from: candidate, city: city, into: &groups)
        }
        let withImages = groups.values.filter { $0.bestImage != nil }
        let multiEvent = withImages.filter { $0.eventCount >= 2 }
        let pool = multiEvent.count >= minimumMultiEventVenues ? multiEvent : withImages
        let sorted = pool.sorted(by: compareVenueAccumulators)
        guard sorted.count >= minimumVenues else { return [] }
        return sorted.prefix(maximumVenues).map { acc in
            DiscoveryHubVenue(
                id: acc.key,
                name: acc.displayName,
                imageURL: acc.bestImage,
                eventCount: acc.eventCount
            )
        }
    }

    private static func buildCategories(from counts: [String: Int]) -> [DiscoveryHubCategory] {
        categorySpecs
            .compactMap { spec in
                let count = counts[spec.id, default: 0]
                guard count > 0 else { return nil }
                return DiscoveryHubCategory(
                    id: spec.id,
                    label: spec.label,
                    symbolName: spec.symbol,
                    count: count,
                    query: spec.query
                )
            }
            .sorted { lhs, rhs in
                if lhs.count != rhs.count { return lhs.count > rhs.count }
                return (categoryOrder[lhs.id] ?? 99) < (categoryOrder[rhs.id] ?? 99)
            }
    }

    private static func accumulateCategoryCounts(for item: LocalSearchItem, into counts: inout [String: Int]) {
        if item.tg.isEmpty { return }
        if item.tg.count == 1 {
            incrementCategoryIfKnown(item.tg[0], into: &counts)
            return
        }
        for tag in Set(item.tg) where categoryOrder[tag] != nil {
            counts[tag, default: 0] += 1
        }
    }

    private static func incrementCategoryIfKnown(_ tag: String, into counts: inout [String: Int]) {
        guard categoryOrder[tag] != nil else { return }
        counts[tag, default: 0] += 1
    }

    private static func buildMixShelf(
        prepared: DiscoveryFeedPlanner.PreparedMixBuckets,
        cityName: String,
        allowedTags: [String],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryHubShelf? {
        let items = DiscoveryFeedPlanner.selectMixItems(
            prepared: prepared,
            allowedTags: allowedTags,
            allowUntagged: true,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        guard items.count >= DiscoveryFeedPlanner.minimumShelfCards else { return nil }
        let trimmedCity = DiscoveryFeedPlanner.trimWhitespace(cityName)
        let title = trimmedCity.isEmpty ? "Polecane" : "Polecane · \(trimmedCity)"
        return DiscoveryHubShelf(id: "hub-mix", title: title, items: items)
    }

    private static func buildNewestShelf(
        from candidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryHubShelf? {
        guard let result = DiscoveryFeedPlanner.selectNewestShelf(
            from: candidates,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        ) else {
            return nil
        }
        return DiscoveryHubShelf(id: "hub-newest", title: result.title, items: result.items)
    }

    private static func buildCategoryShelves(
        sortedBuckets: [String: [LocalSearchItem]],
        allowedTags: [String],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [DiscoveryHubShelf] {
        let ordered = DiscoveryFeedPlanner.orderTagsByBucketCount(allowedTags, buckets: sortedBuckets)
        var shelves: [DiscoveryHubShelf] = []
        var index = 0
        while index < ordered.count && shelves.count < maximumCategoryShelves {
            appendCategoryShelf(tag: ordered[index], sortedCandidates: sortedBuckets[ordered[index]] ?? [], dedupe: &dedupe, todayIso: todayIso, now: now, into: &shelves)
            index += 1
        }
        return shelves
    }

    private static func appendCategoryShelf(
        tag: String,
        sortedCandidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date,
        into shelves: inout [DiscoveryHubShelf]
    ) {
        let picked = DiscoveryFeedPlanner.selectRankedShelfItems(
            fromSorted: sortedCandidates,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        guard picked.count >= DiscoveryFeedPlanner.minimumShelfCards else { return }
        shelves.append(
            DiscoveryHubShelf(
                id: "hub-cat-\(tag)",
                title: DiscoveryFeedPlanner.categoryLabel(for: tag),
                items: picked
            )
        )
    }

    private static func recordArtist(
        from candidate: HubCandidate,
        city: CityContext,
        into groups: inout [String: ArtistAccumulator]
    ) {
        let item = candidate.item
        guard let name = extractArtistName(from: item, city: city) else { return }
        let key = PolishFuzzyMatcher.normalizedTokenPhrase(name)
        guard !key.isEmpty else { return }
        var acc = groups[key] ?? ArtistAccumulator(
            key: key,
            displayName: name,
            hasMixedCase: isMixedCase(name)
        )
        updatePreferredDisplayName(name, current: &acc.displayName, hasMixedCase: &acc.hasMixedCase)
        acc.eventCount += 1
        acc.distinctDays.insert(item.d)
        acc.maxRank = max(acc.maxRank, finiteRank(item.rk))
        updateBestImage(
            for: item,
            tier: artistImageTier(for: item, hasRealImage: candidate.hasRealImage),
            bestImage: &acc.bestImage,
            bestTier: &acc.bestImageTier,
            bestRank: &acc.bestImageRank
        )
        groups[key] = acc
    }

    private static func recordVenue(
        from candidate: HubCandidate,
        city: CityContext,
        into groups: inout [String: VenueAccumulator]
    ) {
        let item = candidate.item
        guard !isMaratonyPolskie(item) else { return }
        let raw = DiscoveryFeedPlanner.rawVenueSegment(for: item)
        guard !raw.isEmpty, let entry = cleanedVenueEntry(raw, city: city), !entry.key.isEmpty else { return }
        var acc = groups[entry.key] ?? VenueAccumulator(
            key: entry.key,
            displayName: entry.name,
            hasMixedCase: isMixedCase(entry.name)
        )
        updatePreferredDisplayName(entry.name, current: &acc.displayName, hasMixedCase: &acc.hasMixedCase)
        acc.eventCount += 1
        acc.maxRank = max(acc.maxRank, finiteRank(item.rk))
        updateBestImage(
            for: item,
            tier: venueImageTier(for: item, hasRealImage: candidate.hasRealImage),
            bestImage: &acc.bestImage,
            bestTier: &acc.bestImageTier,
            bestRank: &acc.bestImageRank
        )
        groups[entry.key] = acc
    }

    private static func updatePreferredDisplayName(
        _ candidate: String,
        current: inout String,
        hasMixedCase: inout Bool
    ) {
        guard !hasMixedCase, isMixedCase(candidate) else { return }
        current = candidate
        hasMixedCase = true
    }

    private static func updateBestImage(
        for item: LocalSearchItem,
        tier: Int,
        bestImage: inout String?,
        bestTier: inout Int,
        bestRank: inout Double
    ) {
        guard tier > 0, let rawThumb = item.th else { return }
        let thumb = DiscoveryFeedPlanner.trimWhitespace(rawThumb)
        guard !thumb.isEmpty else { return }
        let rank = finiteRank(item.rk)
        let isBetter = tier > bestTier || (tier == bestTier && rank > bestRank)
        guard isBetter else { return }
        bestImage = String(thumb)
        bestTier = tier
        bestRank = rank
    }

    private static func artistImageTier(for item: LocalSearchItem, hasRealImage: Bool) -> Int {
        guard hasRealImage else { return 0 }
        if DiscoveryFeedPlanner.isBaseArtistImage(item.th) { return 3 }
        if !DiscoveryFeedPlanner.isEventimImage(item) { return 2 }
        return 1
    }

    private static func venueImageTier(for item: LocalSearchItem, hasRealImage: Bool) -> Int {
        guard hasRealImage else { return 0 }
        return DiscoveryFeedPlanner.isEventimImage(item) ? 1 : 2
    }

    private static func compareArtistAccumulators(_ lhs: ArtistAccumulator, _ rhs: ArtistAccumulator) -> Bool {
        let leftScore = artistScore(lhs)
        let rightScore = artistScore(rhs)
        if leftScore != rightScore { return leftScore > rightScore }
        if lhs.eventCount != rhs.eventCount { return lhs.eventCount > rhs.eventCount }
        if lhs.maxRank != rhs.maxRank { return lhs.maxRank > rhs.maxRank }
        return lhs.displayName.localizedCaseInsensitiveCompare(rhs.displayName) == .orderedAscending
    }

    private static func artistScore(_ acc: ArtistAccumulator) -> Double {
        let multiDate = acc.distinctDays.count >= 2 ? multiDateArtistBoost : 0
        return multiDate + acc.maxRank + Double(acc.eventCount) * artistEventCountWeight
    }

    private static func compareVenueAccumulators(_ lhs: VenueAccumulator, _ rhs: VenueAccumulator) -> Bool {
        if lhs.eventCount != rhs.eventCount { return lhs.eventCount > rhs.eventCount }
        if lhs.maxRank != rhs.maxRank { return lhs.maxRank > rhs.maxRank }
        return lhs.displayName.localizedCaseInsensitiveCompare(rhs.displayName) == .orderedAscending
    }

    private static func cleanedArtistCandidate(_ raw: String?, city: CityContext, isExplicit: Bool) -> String? {
        guard let raw else { return nil }
        let trimmed = trimTrailingNoise(raw[...], stripTrailingPeriod: !isExplicit)
        let cleaned = isExplicit ? trimmed : trimTrailingNoise(stripTrailingArtistSuffix(trimmed)[...])
        guard (artistMinLength...artistMaxLength).contains(cleaned.count) else { return nil }
        guard let first = cleaned.first, !leadingQuotes.contains(first) else { return nil }
        let normalized = PolishFuzzyMatcher.normalize(cleaned)
        guard !normalized.isEmpty else { return nil }
        guard !isGenericArtist(normalized) else { return nil }
        if !isExplicit, isPromoterLine(normalized) { return nil }
        if !isExplicit, isBareCityName(cleaned, city: city) { return nil }
        if !isExplicit, isBareSingleFirstName(normalized) { return nil }
        return cleaned
    }

    private static func stripTrailingArtistSuffix(_ text: String) -> String {
        let lower = PolishFuzzyMatcher.normalize(text)
        guard let suffix = trailingArtistSuffixes.first(where: { lower.hasSuffix($0) }) else {
            return text
        }
        return String(DiscoveryFeedPlanner.trimWhitespace(text.dropLast(suffix.count)))
    }

    private static func isPromoterLine(_ normalized: String) -> Bool {
        promoterSuffixes.contains { normalized.hasSuffix($0) }
    }

    private static func isTributeTitle(_ title: String) -> Bool {
        let normalized = PolishFuzzyMatcher.normalize(title)
        return tributeKeywords.contains { DiscoveryFeedPlanner.containsLowercaseASCII(normalized, needle: $0) }
    }

    private static func stripLeadingEventPrefix(_ title: String) -> String {
        let lower = PolishFuzzyMatcher.normalize(title)
        guard let prefix = leadingEventPrefixes.first(where: { lower.hasPrefix($0) }) else {
            return title
        }
        let trimmed = DiscoveryFeedPlanner.trimWhitespace(title.dropFirst(prefix.count))
        return trimmed.isEmpty ? title : String(trimmed)
    }

    private static func stripLeadingCityShoutPrefix(_ title: String, city: CityContext) -> String {
        guard !city.normalizedTokens.isEmpty, let bangIndex = title.firstIndex(of: "!") else { return title }
        let prefix = String(title[..<bangIndex])
        guard PolishFuzzyMatcher.normalizedTokenPhrase(prefix) == city.normalizedTokens else { return title }
        let afterBangs = title[bangIndex...].drop { $0 == "!" }
        guard let firstAfterBang = afterBangs.first, firstAfterBang.isWhitespace else { return title }
        let remainder = afterBangs.drop(while: \.isWhitespace)
        return remainder.isEmpty ? title : String(remainder)
    }

    private static func prefixBeforeFirstDelimiter(in text: String) -> String? {
        let utf8 = text.utf8
        var index = utf8.startIndex
        while index < utf8.endIndex && !startsTitleDelimiter(utf8, at: index) {
            index = utf8.index(after: index)
        }
        guard index < utf8.endIndex else { return nil }
        return String(text[..<index])
    }

    @inline(__always)
    private static func startsTitleDelimiter(_ utf8: String.UTF8View, at index: String.Index) -> Bool {
        let byte = utf8[index]
        if byte == 0x22 { return true }
        if byte == 0x3A { return matchesByte(utf8, after: index, expected: 0x20) }
        if byte == 0x20 { return startsSpacedDashOrPipe(utf8, at: index) }
        if byte == 0xE2 { return matchesLowDoubleQuote(utf8, at: index) }
        return false
    }

    @inline(__always)
    private static func matchesByte(_ utf8: String.UTF8View, after index: String.Index, expected: UInt8) -> Bool {
        let next = utf8.index(after: index)
        return next < utf8.endIndex && utf8[next] == expected
    }

    @inline(__always)
    private static func startsSpacedDashOrPipe(_ utf8: String.UTF8View, at spaceIndex: String.Index) -> Bool {
        let second = utf8.index(after: spaceIndex)
        guard second < utf8.endIndex else { return false }
        let mid = utf8[second]
        if mid == 0x2D || mid == 0x7C {
            return matchesByte(utf8, after: second, expected: 0x20)
        }
        guard mid == 0xE2 else { return false }
        return matchesTypographicDashThenSpace(utf8, from: second)
    }

    @inline(__always)
    private static func matchesTypographicDashThenSpace(_ utf8: String.UTF8View, from lead: String.Index) -> Bool {
        let b1 = utf8.index(after: lead)
        guard b1 < utf8.endIndex, utf8[b1] == 0x80 else { return false }
        let b2 = utf8.index(after: b1)
        guard b2 < utf8.endIndex, utf8[b2] == 0x93 || utf8[b2] == 0x94 else { return false }
        return matchesByte(utf8, after: b2, expected: 0x20)
    }

    @inline(__always)
    private static func matchesLowDoubleQuote(_ utf8: String.UTF8View, at lead: String.Index) -> Bool {
        let b1 = utf8.index(after: lead)
        guard b1 < utf8.endIndex, utf8[b1] == 0x80 else { return false }
        let b2 = utf8.index(after: b1)
        return b2 < utf8.endIndex && utf8[b2] == 0x9E
    }

    private static func isGenericArtist(_ normalized: String) -> Bool {
        if genericArtistExact.contains(normalized) { return true }
        if genericArtistContains.contains(where: { DiscoveryFeedPlanner.containsLowercaseASCII(normalized, needle: $0) }) {
            return true
        }
        if genericArtistSuffixes.contains(where: { normalized.hasSuffix($0) }) { return true }
        return genericArtistPrefixes.contains { hasPrefixToken(normalized, prefix: $0) }
    }

    private static func hasPrefixToken(_ text: String, prefix: String) -> Bool {
        guard text.hasPrefix(prefix) else { return false }
        guard let nextChar = text.dropFirst(prefix.count).first else { return true }
        return !nextChar.isLetter && !nextChar.isNumber
    }

    private static func isBareSingleFirstName(_ normalized: String) -> Bool {
        let tokens = normalized.split(whereSeparator: \.isWhitespace)
        guard tokens.count == 1 else { return false }
        return PolishFuzzyMatcher.isKnownFirstName(String(tokens[0]))
    }

    private static func stripTrailingCitySuffix(_ venue: String, city: CityContext) -> String {
        guard !city.locativeStems.isEmpty else { return venue }
        guard let range = lastSpaceWSpaceRange(in: venue) else { return venue }
        let tail = DiscoveryFeedPlanner.trimWhitespace(
            PolishFuzzyMatcher.normalize(String(venue[range.upperBound...]))
        )
        guard city.locativeStems.contains(where: { tail.hasPrefix($0) }) else { return venue }
        let prefix = DiscoveryFeedPlanner.trimWhitespace(venue[..<range.lowerBound])
        return prefix.count >= venueMinLength ? String(prefix) : venue
    }

    private static func lastSpaceWSpaceRange(in text: String) -> Range<String.Index>? {
        let utf8 = text.utf8
        guard utf8.count >= 3 else { return nil }
        var third = utf8.endIndex
        var end = utf8.index(before: third)
        var mid = utf8.index(before: end)
        var start = utf8.index(before: mid)
        while !isSpaceWSpace(utf8[start], utf8[mid], utf8[end]) && start > utf8.startIndex {
            third = end
            end = mid
            mid = start
            start = utf8.index(before: start)
        }
        return isSpaceWSpace(utf8[start], utf8[mid], utf8[end]) ? start..<third : nil
    }

    @inline(__always)
    private static func isSpaceWSpace(_ first: UInt8, _ second: UInt8, _ third: UInt8) -> Bool {
        first == 0x20 && (second == 0x77 || second == 0x57) && third == 0x20
    }

    private static func cityLocativeStems(for cityName: String) -> [String] {
        let normalized = String(DiscoveryFeedPlanner.trimWhitespace(PolishFuzzyMatcher.normalize(cityName)))
        guard normalized.count >= 3 else { return [] }
        if let mapped = irregularCityLocativeStems[normalized] {
            return mapped
        }
        let stemLength = max(3, normalized.count - 2)
        return [String(normalized.prefix(stemLength))]
    }

    private static func isBareCityName(_ venue: String, city: CityContext) -> Bool {
        guard !city.normalizedTokens.isEmpty else { return false }
        return PolishFuzzyMatcher.normalizedTokenPhrase(venue) == city.normalizedTokens
    }

    @inline(__always)
    private static func isBareCityKey(_ key: String, city: CityContext) -> Bool {
        !city.normalizedTokens.isEmpty && key == city.normalizedTokens
    }

    private static func isOnlinePlaceholder(_ normalized: String) -> Bool {
        normalized == "online" || normalized == "wydarzenie online"
    }

    private static func isMaratonyPolskie(_ item: LocalSearchItem) -> Bool {
        DiscoveryFeedPlanner.equalsTrimmedASCIICaseInsensitive(item.s, lowercaseTarget: "maratonypolskie")
    }

    private static func trimTrailingNoise(_ raw: Substring, stripTrailingPeriod: Bool = true) -> String {
        let trimmed = DiscoveryFeedPlanner.trimWhitespace(raw)
        let scalars = trimmed.unicodeScalars
        let noiseSet = stripTrailingPeriod ? trailingNoiseCharacters : explicitTrailingNoiseCharacters
        var end = scalars.endIndex
        while end > scalars.startIndex && isTrailingNoiseScalar(scalars[scalars.index(before: end)], stripPeriod: stripTrailingPeriod, fallback: noiseSet) {
            end = scalars.index(before: end)
        }
        return String(DiscoveryFeedPlanner.trimWhitespace(trimmed[scalars.startIndex..<end]))
    }

    @inline(__always)
    private static func isTrailingNoiseScalar(
        _ scalar: UnicodeScalar,
        stripPeriod: Bool,
        fallback: CharacterSet
    ) -> Bool {
        let value = scalar.value
        if value < 0x80 {
            return isASCIITrailingNoise(value, stripPeriod: stripPeriod)
        }
        if value == 0x2013 || value == 0x2014 || value == 0x2026 {
            return true
        }
        return fallback.contains(scalar)
    }

    @inline(__always)
    private static func isASCIITrailingNoise(_ value: UInt32, stripPeriod: Bool) -> Bool {
        switch value {
        case 0x09...0x0D, 0x20, 0x21, 0x28, 0x2C, 0x2D, 0x2F, 0x3A, 0x3B, 0x3F:
            return true
        case 0x2E:
            return stripPeriod
        default:
            return false
        }
    }

    private static func isAllCaps(_ text: String) -> Bool {
        let letters = text.filter(\.isLetter)
        guard letters.count >= 4 else { return false }
        return letters.allSatisfy(\.isUppercase)
    }

    private static func isMixedCase(_ text: String) -> Bool {
        let hasUpper = text.contains { $0.isLetter && $0.isUppercase }
        let hasLower = text.contains { $0.isLetter && $0.isLowercase }
        return hasUpper && hasLower
    }

    private static func normalizeAllCapsIfNeeded(_ text: String) -> String {
        guard isAllCaps(text) else { return text }
        let words = text.split(separator: " ", omittingEmptySubsequences: true)
        return words.enumerated().map { titleCasedWord(String($0.element), index: $0.offset) }
            .joined(separator: " ")
    }

    private static func normalizeMultiWordAllCapsArtist(_ text: String) -> String {
        guard isAllCaps(text) else { return text }
        let words = text.split(separator: " ", omittingEmptySubsequences: true)
        guard words.count >= 2 else { return text }
        return words.enumerated().map { titleCasedWord(String($0.element), index: $0.offset) }
            .joined(separator: " ")
    }

    private static func titleCasedWord(_ word: String, index: Int) -> String {
        let stripped = word.trimmingCharacters(in: CharacterSet.punctuationCharacters)
        if preservedUppercaseTokens.contains(stripped.uppercased()) {
            return word.uppercased(with: polishLocale)
        }
        let lower = word.lowercased(with: polishLocale)
        if index > 0 && lowercaseConnectors.contains(lower) {
            return lower
        }
        return titleCaseHyphenated(lower)
    }

    private static func titleCaseHyphenated(_ lower: String) -> String {
        lower
            .split(separator: "-", omittingEmptySubsequences: false)
            .map { capitalizeLeadingLetter(String($0)) }
            .joined(separator: "-")
    }

    private static func capitalizeLeadingLetter(_ token: String) -> String {
        guard let letterIndex = token.firstIndex(where: \.isLetter) else { return token }
        let upper = String(token[letterIndex]).uppercased(with: polishLocale)
        let prefix = token[..<letterIndex]
        let suffix = token[token.index(after: letterIndex)...]
        return "\(prefix)\(upper)\(suffix)"
    }

    private static func finiteRank(_ value: Double) -> Double {
        value.isFinite ? value : 0
    }
}
