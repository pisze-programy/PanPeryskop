import Foundation

struct HolidaySearchMatch: Sendable, Identifiable, Hashable {
    let offer: HolidayOffer
    let tier: SearchMatchTier
    let score: Int

    var id: String { offer.id }
}

struct HolidayFilteredSearchResult: Sendable, Equatable {
    let inFilter: [HolidaySearchMatch]
    let outsideFilter: [HolidaySearchMatch]

    var outsideFilterCount: Int { outsideFilter.count }
}

struct PreparedHolidaySearchDocument: Sendable, Identifiable {
    let offer: HolidayOffer
    let normalizedHotel: String
    let normalizedCountry: String
    let normalizedRegion: String
    let normalizedOperator: String
    let normalizedBoard: String
    let normalizedThemes: String
    let hotelTokens: [IndexedToken]
    let hotelCompounds: [IndexedToken]
    let countryTokens: [IndexedToken]
    let regionTokens: [IndexedToken]
    let operatorTokens: [IndexedToken]
    let metaTokens: [IndexedToken]

    var id: String { offer.id }

    init(
        offer: HolidayOffer,
        languageCode: String = Region.fallback.languageCode,
        todayIso: String = HolidayFormatters.todayIso()
    ) {
        var cache = HolidayFuzzyTokenCache()
        self.init(offer: offer, languageCode: languageCode, todayIso: todayIso, cache: &cache)
    }

    fileprivate init(
        offer: HolidayOffer,
        languageCode: String,
        todayIso: String,
        cache: inout HolidayFuzzyTokenCache
    ) {
        self.offer = offer
        let hotel = HolidayFuzzyExtractedField(text: offer.hotelName)
        let country = cache.extract(offer.country)
        let region = cache.extract(offer.region)
        let op = cache.extract(offer.operatorName)
        let boardText = Self.boardText(for: offer, languageCode: languageCode)
        let isExotic = offer.tagFlags.contains(.exotic) || cache.isExoticCountry(offer.country)
        let themesText = Self.themePhrase(for: offer, isExotic: isExotic, todayIso: todayIso)
        let board = cache.extract(boardText)
        let themes = cache.extract(themesText)

        self.normalizedHotel = hotel.normalized
        self.normalizedCountry = country.normalized
        self.normalizedRegion = region.normalized
        self.normalizedOperator = op.normalized
        self.normalizedBoard = board.normalized
        self.normalizedThemes = themes.normalized
        self.hotelTokens = hotel.tokens
        self.hotelCompounds = hotel.compounds
        self.countryTokens = country.combinedTokens
        self.regionTokens = region.combinedTokens
        self.operatorTokens = op.combinedTokens
        self.metaTokens = board.combinedTokens + themes.combinedTokens
    }

    private static func boardText(for offer: HolidayOffer, languageCode: String) -> String {
        let primary = HolidayFormatters.boardLabel(for: offer, languageCode: languageCode)
        guard let capabilities = offer.browseCapabilities else { return primary }
        if capabilities.matches(board: .allInclusive24h) && !offer.isAllInclusive24h {
            return offer.boardGroup == .allInclusive
                ? "\(primary) 24h Ultra"
                : "\(primary) All Inclusive 24h Ultra"
        }
        if capabilities.matches(board: .allInclusive) && offer.boardGroup != .allInclusive {
            return "\(primary) All Inclusive"
        }
        return primary
    }

    private static func themePhrase(
        for offer: HolidayOffer,
        isExotic: Bool,
        todayIso: String
    ) -> String {
        var parts: [String] = []
        if offer.isAllInclusive24h {
            parts.append("All Inclusive 24h Ultra")
        }
        if HolidayFiltering.matchesTripType(offer, type: .lastMinute, todayIso: todayIso) {
            parts.append("Last Minute")
        }
        if HolidayFiltering.matchesTripType(offer, type: .firstMinute) {
            parts.append("First Minute")
        }
        if HolidayFiltering.matchesTripType(offer, type: .cityBreak) {
            parts.append("City Break")
        }
        if isExotic {
            parts.append("Egzotyka")
        }
        if offer.isRoundTrip {
            parts.append("Objazdowe wycieczki objazdowe")
        }
        if offer.stars >= 5 {
            parts.append("5 gwiazdek")
        }
        if HolidayFiltering.matchesTripType(offer, type: .deals) {
            parts.append("Okazje promocje obnizki")
        }
        return parts.joined(separator: " ")
    }
}

private struct HolidayFuzzyExtractedField {
    let normalized: String
    let tokens: [IndexedToken]
    let compounds: [IndexedToken]
    let combinedTokens: [IndexedToken]

    init(text: String) {
        let extracted = PolishFuzzyMatcher.extractTokensAndCompounds(from: text)
        self.normalized = extracted.tokens.map(\.text).joined(separator: " ")
        self.tokens = extracted.tokens
        self.compounds = extracted.compounds
        self.combinedTokens = extracted.tokens + extracted.compounds
    }
}

private struct HolidayFuzzyTokenCache {
    private var fields: [String: HolidayFuzzyExtractedField] = [:]
    private var exoticByCountry: [String: Bool] = [:]

    mutating func extract(_ text: String) -> HolidayFuzzyExtractedField {
        if let hit = fields[text] { return hit }
        let computed = HolidayFuzzyExtractedField(text: text)
        fields[text] = computed
        return computed
    }

    mutating func isExoticCountry(_ country: String) -> Bool {
        if let hit = exoticByCountry[country] { return hit }
        let computed = HolidayCatalog.isExoticCountry(country)
        exoticByCountry[country] = computed
        return computed
    }
}

enum HolidayFuzzyMatcher: Sendable {
    static let minimumQueryLength = PolishFuzzyMatcher.minimumQueryLength

    private static let hotelExactBonus = 95
    private static let countryExactBonus = 90
    private static let regionExactBonus = 80
    private static let operatorExactBonus = 72
    private static let metaExactBonus = 60
    private static let jaroThreshold = 0.85

    private struct PreparedQuery {
        let normalizedPhrase: String
        let tokens: [IndexedToken]
    }

    private struct ScoredHoliday {
        let offer: HolidayOffer
        let tier: SearchMatchTier
        let score: Int
    }

    private struct TokenHit {
        let score: Int
        let isExact: Bool
    }

    static func prepareDocuments(
        from offers: [HolidayOffer],
        languageCode: String = Region.fallback.languageCode,
        todayIso: String = HolidayFormatters.todayIso()
    ) -> [PreparedHolidaySearchDocument] {
        let activeOffers = HolidayFiltering.activeOffers(offers, todayIso: todayIso)
        var cache = HolidayFuzzyTokenCache()
        var documents: [PreparedHolidaySearchDocument] = []
        documents.reserveCapacity(activeOffers.count)
        for offer in activeOffers {
            documents.append(
                PreparedHolidaySearchDocument(
                    offer: offer,
                    languageCode: languageCode,
                    todayIso: todayIso,
                    cache: &cache
                )
            )
        }
        return documents
    }

    static func search(
        query: String,
        in documents: [PreparedHolidaySearchDocument],
        matchesFilter: (HolidayOffer) -> Bool
    ) -> HolidayFilteredSearchResult {
        let allMatches = search(query: query, in: documents)
        var inside: [HolidaySearchMatch] = []
        var outside: [HolidaySearchMatch] = []
        for match in allMatches {
            appendPartitioned(match, matchesFilter: matchesFilter, inside: &inside, outside: &outside)
        }
        return HolidayFilteredSearchResult(inFilter: inside, outsideFilter: outside)
    }

    static func search(
        query: String,
        in documents: [PreparedHolidaySearchDocument]
    ) -> [HolidaySearchMatch] {
        guard let prepared = prepareQuery(query) else { return [] }
        var scored: [ScoredHoliday] = []
        scored.reserveCapacity(min(documents.count, 128))
        for doc in documents {
            appendIfMatched(doc, query: prepared, into: &scored)
        }
        scored.sort(by: compareScored)
        return scored.map { HolidaySearchMatch(offer: $0.offer, tier: $0.tier, score: $0.score) }
    }

    private static func prepareQuery(_ raw: String) -> PreparedQuery? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= minimumQueryLength else { return nil }
        let normalizedTokens = Array(PolishFuzzyMatcher.tokenize(trimmed).prefix(PolishFuzzyMatcher.maxQueryTokens))
        guard !normalizedTokens.isEmpty else { return nil }
        let phrase = normalizedTokens.joined(separator: " ")
        return PreparedQuery(
            normalizedPhrase: phrase,
            tokens: normalizedTokens.map(IndexedToken.init)
        )
    }

    private static func appendPartitioned(
        _ match: HolidaySearchMatch,
        matchesFilter: (HolidayOffer) -> Bool,
        inside: inout [HolidaySearchMatch],
        outside: inout [HolidaySearchMatch]
    ) {
        if matchesFilter(match.offer) {
            inside.append(match)
        } else {
            outside.append(match)
        }
    }

    private static func appendIfMatched(
        _ doc: PreparedHolidaySearchDocument,
        query: PreparedQuery,
        into scored: inout [ScoredHoliday]
    ) {
        guard let match = evaluate(doc, query: query) else { return }
        scored.append(match)
    }

    private struct TokenMatchAccumulator {
        var matched = true
        var totalScore = 0
        var allExact = true

        mutating func accumulate(_ hit: TokenHit?) {
            guard let hit else {
                matched = false
                return
            }
            totalScore += hit.score
            allExact = allExact && hit.isExact
        }
    }

    private static func evaluate(
        _ doc: PreparedHolidaySearchDocument,
        query: PreparedQuery
    ) -> ScoredHoliday? {
        if let phraseScore = exactPhraseScore(doc, phrase: query.normalizedPhrase) {
            return ScoredHoliday(offer: doc.offer, tier: .exactPhrase, score: phraseScore)
        }
        var accumulator = TokenMatchAccumulator()
        var index = 0
        while index < query.tokens.count && accumulator.matched {
            accumulator.accumulate(bestTokenHit(query.tokens[index], in: doc))
            index += 1
        }
        guard accumulator.matched else { return nil }
        let tier: SearchMatchTier = accumulator.allExact ? .allTokensExact : .fuzzy
        return ScoredHoliday(offer: doc.offer, tier: tier, score: accumulator.totalScore)
    }

    private static func exactPhraseScore(_ doc: PreparedHolidaySearchDocument, phrase: String) -> Int? {
        if doc.normalizedHotel == phrase { return 300 }
        if doc.normalizedCountry == phrase { return 280 }
        if doc.normalizedRegion == phrase { return 255 }
        if doc.normalizedOperator == phrase { return 240 }
        if doc.normalizedHotel.contains(phrase) { return 235 }
        if doc.normalizedCountry.contains(phrase) { return 220 }
        if doc.normalizedRegion.contains(phrase) { return 205 }
        if doc.normalizedOperator.contains(phrase) { return 195 }
        if doc.normalizedBoard.contains(phrase) { return 185 }
        if doc.normalizedThemes.contains(phrase) { return 180 }
        return nil
    }

    private static func bestTokenHit(
        _ token: IndexedToken,
        in doc: PreparedHolidaySearchDocument
    ) -> TokenHit? {
        let candidates: [TokenHit?] = [
            matchField(token, against: doc.hotelTokens, weight: hotelExactBonus),
            matchField(token, against: doc.hotelCompounds, weight: hotelExactBonus - 6),
            matchField(token, against: doc.countryTokens, weight: countryExactBonus),
            matchField(token, against: doc.regionTokens, weight: regionExactBonus),
            matchField(token, against: doc.operatorTokens, weight: operatorExactBonus),
            matchField(token, against: doc.metaTokens, weight: metaExactBonus),
        ]
        return candidates.compactMap { $0 }.max { $0.score < $1.score }
    }

    private static func matchField(
        _ query: IndexedToken,
        against tokens: [IndexedToken],
        weight: Int
    ) -> TokenHit? {
        tokens.compactMap { scoreTokenPair(query, $0, weight: weight) }
            .max { $0.score < $1.score }
    }

    private static func scoreTokenPair(
        _ query: IndexedToken,
        _ candidate: IndexedToken,
        weight: Int
    ) -> TokenHit? {
        if candidate.text == query.text {
            return TokenHit(score: weight, isExact: true)
        }
        if candidate.text.hasPrefix(query.text) {
            return TokenHit(score: weight - 8, isExact: true)
        }
        if query.units.count >= 4 && candidate.text.contains(query.text) {
            return TokenHit(score: weight - 14, isExact: true)
        }
        return fuzzyScoreTokenPair(query, candidate, weight: weight)
    }

    private static func fuzzyScoreTokenPair(
        _ query: IndexedToken,
        _ candidate: IndexedToken,
        weight: Int
    ) -> TokenHit? {
        let queryLength = query.units.count
        guard queryLength >= 4 else { return nil }
        let maxDistance = queryLength >= 6 ? 2 : 1
        let lengthDiff = abs(queryLength - candidate.units.count)
        guard lengthDiff <= maxDistance else { return nil }
        let missingMask = query.charMask & ~candidate.charMask
        guard missingMask.nonzeroBitCount <= maxDistance else { return nil }
        let distance = PolishFuzzyMatcher.optimalStringAlignmentDistance(
            query.text,
            candidate.text,
            maxDistance: maxDistance
        )
        if distance <= maxDistance {
            return TokenHit(score: max(10, weight - 22 - distance * 8), isExact: false)
        }
        let jaro = PolishFuzzyMatcher.jaroWinkler(query.text, candidate.text)
        guard jaro >= jaroThreshold else { return nil }
        return TokenHit(score: max(10, weight - 30), isExact: false)
    }

    private static func compareScored(_ lhs: ScoredHoliday, _ rhs: ScoredHoliday) -> Bool {
        if lhs.tier != rhs.tier { return lhs.tier > rhs.tier }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        if lhs.offer.score != rhs.offer.score { return lhs.offer.score > rhs.offer.score }
        if lhs.offer.pricePerPerson != rhs.offer.pricePerPerson {
            return lhs.offer.pricePerPerson < rhs.offer.pricePerPerson
        }
        return lhs.offer.id < rhs.offer.id
    }
}
