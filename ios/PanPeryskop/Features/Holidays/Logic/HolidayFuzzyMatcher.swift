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
    let combinedCharMask: UInt64

    var id: String { offer.id }

    init(offer: HolidayOffer, languageCode: String = Region.fallback.languageCode) {
        self.offer = offer
        let hotel = PolishFuzzyMatcher.extractTokensAndCompounds(from: offer.hotelName)
        let country = PolishFuzzyMatcher.extractTokensAndCompounds(from: offer.country)
        let region = PolishFuzzyMatcher.extractTokensAndCompounds(from: offer.region)
        let op = PolishFuzzyMatcher.extractTokensAndCompounds(from: offer.operatorName)
        let boardText = HolidayFormatters.boardLabel(for: offer, languageCode: languageCode)
        let themesText = Self.themePhrase(for: offer)
        let board = PolishFuzzyMatcher.extractTokensAndCompounds(from: boardText)
        let themes = PolishFuzzyMatcher.extractTokensAndCompounds(from: themesText)

        self.normalizedHotel = hotel.tokens.map(\.text).joined(separator: " ")
        self.normalizedCountry = country.tokens.map(\.text).joined(separator: " ")
        self.normalizedRegion = region.tokens.map(\.text).joined(separator: " ")
        self.normalizedOperator = op.tokens.map(\.text).joined(separator: " ")
        self.normalizedBoard = board.tokens.map(\.text).joined(separator: " ")
        self.normalizedThemes = themes.tokens.map(\.text).joined(separator: " ")
        self.hotelTokens = hotel.tokens
        self.hotelCompounds = hotel.compounds
        self.countryTokens = country.tokens + country.compounds
        self.regionTokens = region.tokens + region.compounds
        self.operatorTokens = op.tokens + op.compounds
        self.metaTokens = board.tokens + board.compounds + themes.tokens + themes.compounds
        self.combinedCharMask = Self.mergeMasks(
            hotel.tokens,
            country.tokens,
            region.tokens,
            op.tokens,
            board.tokens,
            themes.tokens
        )
    }

    private static func themePhrase(for offer: HolidayOffer) -> String {
        var parts: [String] = []
        if offer.isAllInclusive24h {
            parts.append("All Inclusive 24h Ultra")
        }
        if offer.tagFlags.contains(.lastMinute) || offer.signalFlags.contains(.lastMinute) {
            parts.append("Last Minute")
        }
        if offer.tagFlags.contains(.firstMinute) {
            parts.append("First Minute")
        }
        if HolidayInspirationBuilder.isWinter2026_2027(offer) {
            parts.append("Zima 2026 2027")
        }
        if HolidayInspirationBuilder.isSummer2027(offer)
            || (offer.tagFlags.contains(.firstMinute) && offer.departureDate >= HolidayDiscoveryPlanner.summer2027StartIso)
        {
            parts.append("Lato 2027")
        }
        if offer.tagFlags.contains(.cityBreak) {
            parts.append("City Break")
        }
        if offer.tagFlags.contains(.exotic) || HolidayCatalog.exoticCountries.contains(offer.country) {
            parts.append("Egzotyka")
        }
        if offer.isRoundTrip {
            parts.append("Objazdowe wycieczki objazdowe")
        }
        if offer.stars >= 5 {
            parts.append("5 gwiazdek")
        }
        if offer.hasVerifiedDiscount {
            parts.append("Okazje promocje obnizki")
        }
        return parts.joined(separator: " ")
    }

    private static func mergeMasks(_ groups: [IndexedToken]...) -> UInt64 {
        groups.reduce(UInt64(0)) { partial, group in
            partial | group.reduce(UInt64(0)) { $0 | $1.charMask }
        }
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
        languageCode: String = Region.fallback.languageCode
    ) -> [PreparedHolidaySearchDocument] {
        offers.map { PreparedHolidaySearchDocument(offer: $0, languageCode: languageCode) }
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

    private static func evaluate(
        _ doc: PreparedHolidaySearchDocument,
        query: PreparedQuery
    ) -> ScoredHoliday? {
        if let phraseScore = exactPhraseScore(doc, phrase: query.normalizedPhrase) {
            return ScoredHoliday(offer: doc.offer, tier: .exactPhrase, score: phraseScore)
        }
        var totalScore = 0
        var allExact = true
        for token in query.tokens {
            guard let hit = bestTokenHit(token, in: doc) else { return nil }
            totalScore += hit.score
            if !hit.isExact { allExact = false }
        }
        let tier: SearchMatchTier = allExact ? .allTokensExact : .fuzzy
        return ScoredHoliday(offer: doc.offer, tier: tier, score: totalScore)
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
