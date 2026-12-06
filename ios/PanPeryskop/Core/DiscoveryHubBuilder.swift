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

    private static let titleDelimiters = [
        " - ",
        " | ",
        " – ",
        " — ",
        ": ",
        "\"",
        "„",
    ]

    private static let tributeKeywords = [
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

    private static let genericArtistContains = [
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
        let liveItems = items.filter { $0.isLive(todayIso: resolvedToday, now: now) }
        let availableNonCinema = liveItems.filter { !$0.isSoldOut && !DiscoveryFeedPlanner.isCinema($0) }
        let photoEligible = availableNonCinema.filter { DiscoveryFeedPlanner.hasRealImage($0.th) }
        let allPhotoTags = DiscoveryFeedPlanner.photoShelfCategories.map(\.id)

        let categories = buildCategories(from: liveItems)
        var dedupe = DiscoveryDedupeState()
        let mixShelf = buildMixShelf(
            from: photoEligible,
            cityName: cityName,
            allowedTags: allPhotoTags,
            dedupe: &dedupe,
            todayIso: resolvedToday,
            now: now
        )
        let artists = extractArtists(from: availableNonCinema, cityName: cityName)
        let venues = extractVenues(from: availableNonCinema, cityName: cityName)
        let newestShelf = buildNewestShelf(
            from: photoEligible,
            dedupe: &dedupe,
            todayIso: resolvedToday,
            now: now
        )
        let categoryShelves = buildCategoryShelves(
            from: photoEligible,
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
        if let explicit = cleanedArtistCandidate(item.ar, cityName: cityName, isExplicit: true) {
            return explicit
        }
        guard item.tg.contains(where: { artistEligibleTags.contains($0) }) else { return nil }
        let fullTitle = PolishFuzzyMatcher.splitEventDescription(item.ds).title
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !fullTitle.isEmpty, !isTributeTitle(fullTitle) else { return nil }
        let withoutEventPrefix = stripLeadingEventPrefix(fullTitle)
        let withoutCityShout = stripLeadingCityShoutPrefix(withoutEventPrefix, cityName: cityName)
        let stripped = stripLeadingEventPrefix(withoutCityShout)
        guard let first = stripped.first, !leadingQuotes.contains(first) else { return nil }
        guard let segment = prefixBeforeFirstDelimiter(in: stripped) else { return nil }
        return cleanedArtistCandidate(segment, cityName: cityName, isExplicit: false)
    }

    static func cleanVenueName(_ raw: String, cityName: String) -> String? {
        let firstSegment = raw.split(separator: ",", maxSplits: 1).first.map(String.init) ?? raw
        let trimmed = trimTrailingNoise(firstSegment)
        guard !trimmed.isEmpty else { return nil }
        let normalizedInitial = PolishFuzzyMatcher.normalize(trimmed)
        guard !normalizedInitial.contains("unnamed road") else { return nil }
        guard !isOnlinePlaceholder(normalizedInitial) else { return nil }
        let withoutCity = stripTrailingCitySuffix(trimmed, cityName: cityName)
        let cleaned = trimTrailingNoise(withoutCity)
        guard cleaned.count >= venueMinLength else { return nil }
        guard !isBareCityName(cleaned, cityName: cityName) else { return nil }
        return normalizeAllCapsIfNeeded(cleaned)
    }

    static func extractArtists(from items: [LocalSearchItem], cityName: String = "") -> [DiscoveryHubArtist] {
        var groups: [String: ArtistAccumulator] = [:]
        for item in items {
            recordArtist(from: item, cityName: cityName, into: &groups)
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

    static func extractVenues(from items: [LocalSearchItem], cityName: String) -> [DiscoveryHubVenue] {
        var groups: [String: VenueAccumulator] = [:]
        for item in items {
            recordVenue(from: item, cityName: cityName, into: &groups)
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

    private static func buildCategories(from items: [LocalSearchItem]) -> [DiscoveryHubCategory] {
        var counts: [String: Int] = [:]
        for item in items {
            accumulateCategoryCounts(for: item, into: &counts)
        }
        return categorySpecs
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
        for tag in Set(item.tg) where categoryOrder[tag] != nil {
            counts[tag, default: 0] += 1
        }
    }

    private static func buildMixShelf(
        from candidates: [LocalSearchItem],
        cityName: String,
        allowedTags: [String],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> DiscoveryHubShelf? {
        let items = DiscoveryFeedPlanner.selectMixItems(
            from: candidates,
            allowedTags: allowedTags,
            allowUntagged: true,
            dedupe: &dedupe,
            todayIso: todayIso,
            now: now
        )
        guard items.count >= DiscoveryFeedPlanner.minimumShelfCards else { return nil }
        let trimmedCity = cityName.trimmingCharacters(in: .whitespacesAndNewlines)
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
        from candidates: [LocalSearchItem],
        allowedTags: [String],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date
    ) -> [DiscoveryHubShelf] {
        let ordered = DiscoveryFeedPlanner.orderedCategoryTagsByCount(allowedTags, in: candidates)
        var shelves: [DiscoveryHubShelf] = []
        var index = 0
        while index < ordered.count && shelves.count < maximumCategoryShelves {
            appendCategoryShelf(tag: ordered[index], candidates: candidates, dedupe: &dedupe, todayIso: todayIso, now: now, into: &shelves)
            index += 1
        }
        return shelves
    }

    private static func appendCategoryShelf(
        tag: String,
        candidates: [LocalSearchItem],
        dedupe: inout DiscoveryDedupeState,
        todayIso: String,
        now: Date,
        into shelves: inout [DiscoveryHubShelf]
    ) {
        let tagCandidates = candidates.filter { $0.tg.contains(tag) }
        let picked = DiscoveryFeedPlanner.selectRankedShelfItems(
            from: tagCandidates,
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
        from item: LocalSearchItem,
        cityName: String,
        into groups: inout [String: ArtistAccumulator]
    ) {
        guard let name = extractArtistName(from: item, cityName: cityName) else { return }
        let key = PolishFuzzyMatcher.tokenize(name).joined(separator: " ")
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
            tier: artistImageTier(for: item),
            bestImage: &acc.bestImage,
            bestTier: &acc.bestImageTier,
            bestRank: &acc.bestImageRank
        )
        groups[key] = acc
    }

    private static func recordVenue(
        from item: LocalSearchItem,
        cityName: String,
        into groups: inout [String: VenueAccumulator]
    ) {
        guard !isMaratonyPolskie(item) else { return }
        let raw = DiscoveryFeedPlanner.rawVenueSegment(for: item)
        guard !raw.isEmpty, let name = cleanVenueName(raw, cityName: cityName) else { return }
        let key = PolishFuzzyMatcher.tokenize(name).joined(separator: " ")
        guard !key.isEmpty else { return }
        var acc = groups[key] ?? VenueAccumulator(
            key: key,
            displayName: name,
            hasMixedCase: isMixedCase(name)
        )
        updatePreferredDisplayName(name, current: &acc.displayName, hasMixedCase: &acc.hasMixedCase)
        acc.eventCount += 1
        acc.maxRank = max(acc.maxRank, finiteRank(item.rk))
        updateBestImage(
            for: item,
            tier: venueImageTier(for: item),
            bestImage: &acc.bestImage,
            bestTier: &acc.bestImageTier,
            bestRank: &acc.bestImageRank
        )
        groups[key] = acc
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
        guard tier > 0, let thumb = item.th?.trimmingCharacters(in: .whitespacesAndNewlines), !thumb.isEmpty else {
            return
        }
        let rank = finiteRank(item.rk)
        let isBetter = tier > bestTier || (tier == bestTier && rank > bestRank)
        guard isBetter else { return }
        bestImage = thumb
        bestTier = tier
        bestRank = rank
    }

    private static func artistImageTier(for item: LocalSearchItem) -> Int {
        guard DiscoveryFeedPlanner.hasRealImage(item.th) else { return 0 }
        if DiscoveryFeedPlanner.isBaseArtistImage(item.th) { return 3 }
        if !DiscoveryFeedPlanner.isEventimImage(item) { return 2 }
        return 1
    }

    private static func venueImageTier(for item: LocalSearchItem) -> Int {
        guard DiscoveryFeedPlanner.hasRealImage(item.th) else { return 0 }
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

    private static func cleanedArtistCandidate(_ raw: String?, cityName: String, isExplicit: Bool) -> String? {
        guard let raw else { return nil }
        let noiseSet = isExplicit ? explicitTrailingNoiseCharacters : trailingNoiseCharacters
        let trimmed = trimTrailingNoise(raw, characters: noiseSet)
        let cleaned = isExplicit ? trimmed : trimTrailingNoise(stripTrailingArtistSuffix(trimmed))
        guard (artistMinLength...artistMaxLength).contains(cleaned.count) else { return nil }
        guard let first = cleaned.first, !leadingQuotes.contains(first) else { return nil }
        let normalized = PolishFuzzyMatcher.normalize(cleaned)
        guard !normalized.isEmpty else { return nil }
        guard !isGenericArtist(normalized) else { return nil }
        if !isExplicit, isPromoterLine(normalized) { return nil }
        if !isExplicit, isBareCityName(cleaned, cityName: cityName) { return nil }
        if !isExplicit, isBareSingleFirstName(normalized) { return nil }
        return cleaned
    }

    private static func stripTrailingArtistSuffix(_ text: String) -> String {
        let lower = PolishFuzzyMatcher.normalize(text)
        guard let suffix = trailingArtistSuffixes.first(where: { lower.hasSuffix($0) }) else {
            return text
        }
        return String(text.dropLast(suffix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func isPromoterLine(_ normalized: String) -> Bool {
        promoterSuffixes.contains { normalized.hasSuffix($0) }
    }

    private static func isTributeTitle(_ title: String) -> Bool {
        let normalized = PolishFuzzyMatcher.normalize(title)
        return tributeKeywords.contains { normalized.contains($0) }
    }

    private static func stripLeadingEventPrefix(_ title: String) -> String {
        let lower = PolishFuzzyMatcher.normalize(title)
        guard let prefix = leadingEventPrefixes.first(where: { lower.hasPrefix($0) }) else {
            return title
        }
        let trimmed = String(title.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? title : trimmed
    }

    private static func stripLeadingCityShoutPrefix(_ title: String, cityName: String) -> String {
        guard let bangIndex = title.firstIndex(of: "!") else { return title }
        let normalizedCity = PolishFuzzyMatcher.tokenize(cityName).joined(separator: " ")
        guard !normalizedCity.isEmpty else { return title }
        let prefix = String(title[..<bangIndex])
        let normalizedPrefix = PolishFuzzyMatcher.tokenize(prefix).joined(separator: " ")
        guard normalizedPrefix == normalizedCity else { return title }
        let afterBangs = title[bangIndex...].drop { $0 == "!" }
        guard let firstAfterBang = afterBangs.first, firstAfterBang.isWhitespace else { return title }
        let remainder = afterBangs.drop(while: \.isWhitespace)
        return remainder.isEmpty ? title : String(remainder)
    }

    private static func prefixBeforeFirstDelimiter(in text: String) -> String? {
        var earliest: String.Index?
        for delimiter in titleDelimiters {
            earliest = earlierIndex(in: text, delimiter: delimiter, current: earliest)
        }
        guard let earliest else { return nil }
        return String(text[..<earliest])
    }

    private static func earlierIndex(
        in text: String,
        delimiter: String,
        current: String.Index?
    ) -> String.Index? {
        guard let found = text.range(of: delimiter)?.lowerBound else { return current }
        guard let current else { return found }
        return found < current ? found : current
    }

    private static func isGenericArtist(_ normalized: String) -> Bool {
        if genericArtistExact.contains(normalized) { return true }
        if genericArtistContains.contains(where: { normalized.contains($0) }) { return true }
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

    private static func stripTrailingCitySuffix(_ venue: String, cityName: String) -> String {
        let stems = cityLocativeStems(for: cityName)
        guard !stems.isEmpty else { return venue }
        guard let range = venue.range(of: " w ", options: [.backwards, .caseInsensitive]) else {
            return venue
        }
        let tail = PolishFuzzyMatcher.normalize(String(venue[range.upperBound...]))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard stems.contains(where: { tail.hasPrefix($0) }) else { return venue }
        let prefix = String(venue[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        return prefix.count >= venueMinLength ? prefix : venue
    }

    private static func cityLocativeStems(for cityName: String) -> [String] {
        let normalized = PolishFuzzyMatcher.normalize(cityName)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard normalized.count >= 3 else { return [] }
        if let mapped = irregularCityLocativeStems[normalized] {
            return mapped
        }
        let stemLength = max(3, normalized.count - 2)
        return [String(normalized.prefix(stemLength))]
    }

    private static func isBareCityName(_ venue: String, cityName: String) -> Bool {
        let normVenue = PolishFuzzyMatcher.tokenize(venue).joined(separator: " ")
        let normCity = PolishFuzzyMatcher.tokenize(cityName).joined(separator: " ")
        guard !normCity.isEmpty else { return false }
        return normVenue == normCity
    }

    private static func isOnlinePlaceholder(_ normalized: String) -> Bool {
        normalized == "online" || normalized == "wydarzenie online"
    }

    private static func isMaratonyPolskie(_ item: LocalSearchItem) -> Bool {
        item.s?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "maratonypolskie"
    }

    private static func trimTrailingNoise(
        _ raw: String,
        characters: CharacterSet = trailingNoiseCharacters
    ) -> String {
        var result = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while let last = result.unicodeScalars.last, characters.contains(last) {
            result.unicodeScalars.removeLast()
        }
        return result.trimmingCharacters(in: .whitespacesAndNewlines)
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
