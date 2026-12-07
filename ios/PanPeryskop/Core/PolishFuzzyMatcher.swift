import Foundation

enum SearchMatchTier: Int, Comparable, Sendable, Hashable {
    case surnameFallback = 1
    case fuzzy = 2
    case semantic = 3
    case allTokensExact = 4
    case exactPhrase = 5

    static func < (lhs: SearchMatchTier, rhs: SearchMatchTier) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}

struct SearchMatch: Sendable, Identifiable, Hashable {
    let item: LocalSearchItem
    let tier: SearchMatchTier
    let score: Int

    var id: String { item.id }
}

struct FilteredSearchResult: Sendable {
    let inFilter: [SearchMatch]
    let outsideFilter: [SearchMatch]

    var outsideFilterCount: Int { outsideFilter.count }
}

struct IndexedToken: Sendable, Hashable {
    let text: String
    let units: [UInt16]
    let charMask: UInt64

    init(_ text: String) {
        self.text = text
        let encoded = Array(text.utf16)
        self.units = encoded
        self.charMask = PolishFuzzyMatcher.computeCharMask(encoded)
    }
}

struct PreparedSearchDocument: Sendable, Identifiable {
    let item: LocalSearchItem
    let normalizedTitle: String
    let normalizedArtist: String
    let normalizedVenue: String
    let titleTokens: [IndexedToken]
    let titleCompounds: [IndexedToken]
    let artistTokens: [IndexedToken]
    let artistCompounds: [IndexedToken]
    let venueTokens: [IndexedToken]
    let venueCompounds: [IndexedToken]
    let sourceToken: IndexedToken?
    let tags: [String]
    let sortTime: String

    var id: String { item.id }

    init(item: LocalSearchItem) {
        self.item = item
        let split = PolishFuzzyMatcher.splitEventDescription(item.ds)
        let titleExtracted = PolishFuzzyMatcher.extractTokensAndCompounds(from: split.title)
        let artistExtracted = PolishFuzzyMatcher.extractTokensAndCompounds(from: item.ar ?? "")
        let combinedVenue = PolishFuzzyMatcher.combineVenue(parsed: split.venue, extra: item.lu)
        let venueExtracted = PolishFuzzyMatcher.extractTokensAndCompounds(from: combinedVenue)
        self.normalizedTitle = titleExtracted.tokens.map(\.text).joined(separator: " ")
        self.normalizedArtist = artistExtracted.tokens.map(\.text).joined(separator: " ")
        self.normalizedVenue = venueExtracted.tokens.map(\.text).joined(separator: " ")
        self.titleTokens = titleExtracted.tokens
        self.titleCompounds = titleExtracted.compounds
        self.artistTokens = artistExtracted.tokens
        self.artistCompounds = artistExtracted.compounds
        self.venueTokens = venueExtracted.tokens
        self.venueCompounds = venueExtracted.compounds
        self.sourceToken = PolishFuzzyMatcher.makeOptionalToken(item.s)
        self.tags = item.tg.map(PolishFuzzyMatcher.normalize).filter { !$0.isEmpty }
        self.sortTime = PolishFuzzyMatcher.earliestKnownShowtime(item.tm)
    }
}

enum PolishFuzzyMatcher: Sendable {
    static let minimumQueryLength = 2
    static let maxQueryTokens = 16

    private static let shortTokenLimit = 4
    private static let mediumTokenLimit = 5
    private static let jaroWinklerMinPrefix = 4
    private static let jaroWinklerMaxPrefix = 4
    private static let jaroWinklerScale = 0.1
    private static let jaroWinklerThreshold = 0.85
    private static let surnameFallbackMinLength = 5
    private static let surnameFallbackJaroThreshold = 0.88
    private static let polishLocale = Locale(identifier: "pl_PL")
    private static let unknownSortTime = "99:99"

    private static let diminutiveGroups: [[String]] = [
        ["maciek", "maciej"],
        ["piotrek", "piotr"],
        ["kuba", "jakub"],
        ["tomek", "tomasz"],
        ["krzysiek", "krzysztof"],
        ["bartek", "bartosz"],
        ["michal", "misiek"],
        ["pawel", "pawelek"],
        ["marcin", "marcinek"],
        ["lukasz", "luki"],
        ["mateusz", "mati"],
        ["wojtek", "wojciech"],
        ["grzesiek", "grzegorz"],
        ["marek", "mareczek"],
        ["ania", "anna"],
        ["kasia", "katarzyna"],
        ["gosia", "malgorzata"],
        ["ola", "aleksandra"],
        ["asia", "joanna"],
        ["basia", "barbara"],
        ["magda", "magdalena"],
        ["aga", "agnieszka"],
        ["zuzia", "zuzanna"],
        ["karola", "karolina"],
        ["natalia", "natalka"],
    ]

    private static let extraFirstNames: Set<String> = [
        "adam", "alicja", "amelia", "artur", "beata", "damian", "daniel", "darek",
        "dariusz", "dawid", "dominik", "dorota", "ewa", "filip", "hania", "hanna",
        "igor", "iza", "izabela", "jacek", "jan", "janek", "julia", "justyna",
        "kamil", "karol", "kinga", "klaudia", "lena", "maja", "maria", "marta",
        "martyna", "monika", "olga", "patrycja", "patryk", "paulina", "przemek",
        "przemyslaw", "radek", "radoslaw", "rafal", "robert", "sebastian", "sylwia",
        "szymon", "weronika", "wiktor",
    ]

    private static let diminutiveMap: [String: [IndexedToken]] = buildDiminutiveMap()
    private static let knownFirstNames: Set<String> = buildKnownFirstNames()

    private static let categorySynonymMap: [String: [String]] = [
        "komedia": ["komedia"],
        "standup": ["komedia"],
        "stand-up": ["komedia"],
        "kabaret": ["komedia"],
        "kabarety": ["komedia"],
        "roast": ["komedia"],
        "impro": ["komedia"],
        "komik": ["komedia"],
        "muzyka": ["muzyka"],
        "koncert": ["muzyka"],
        "koncerty": ["muzyka"],
        "festiwal": ["muzyka"],
        "festiwale": ["muzyka"],
        "dj": ["muzyka"],
        "jazz": ["muzyka"],
        "rock": ["muzyka"],
        "hiphop": ["muzyka"],
        "hip-hop": ["muzyka"],
        "filharmonia": ["muzyka"],
        "metal": ["muzyka"],
        "rap": ["muzyka"],
        "recital": ["muzyka"],
        "opera": ["muzyka", "teatr"],
        "filmy": ["filmy"],
        "kino": ["filmy"],
        "seans": ["filmy"],
        "seanse": ["filmy"],
        "film": ["filmy"],
        "imax": ["filmy"],
        "premiera": ["filmy"],
        "teatr": ["teatr"],
        "spektakl": ["teatr"],
        "spektakle": ["teatr"],
        "sztuka": ["teatr"],
        "musical": ["teatr"],
        "musicale": ["teatr"],
        "balet": ["teatr"],
        "biegi": ["biegi"],
        "bieg": ["biegi"],
        "bieganie": ["biegi"],
        "maraton": ["biegi"],
        "polmaraton": ["biegi"],
        "5k": ["biegi"],
        "10k": ["biegi"],
        "parkrun": ["biegi"],
        "cross": ["biegi"],
        "ultra": ["biegi"],
        "meetup": ["meetup"],
        "warsztat": ["meetup"],
        "warsztaty": ["meetup"],
        "networking": ["meetup"],
        "konferencja": ["meetup"],
        "konferencje": ["meetup"],
        "spotkanie": ["meetup"],
        "spotkania": ["meetup"],
        "prelekcja": ["meetup"],
        "prelekcje": ["meetup"],
        "inne": ["inne"],
    ]

    private struct PreparedQueryTerm {
        let token: IndexedToken
        let diminutives: [IndexedToken]
        let synonymTags: [String]
        let maxEditDistance: Int
    }

    private struct PreparedQueryGroup {
        let parts: [PreparedQueryTerm]
        let joined: PreparedQueryTerm?
    }

    private struct PreparedQuery {
        let phrase: String
        let groups: [PreparedQueryGroup]
        let joinedAll: PreparedQueryTerm?
        let surnameFallbackTarget: IndexedToken?
    }

    private struct TokenMatchQuality {
        let tier: SearchMatchTier
        let score: Int
    }

    private struct MatchWorkspace {
        var prevPrev: [Int] = Array(repeating: 0, count: 64)
        var prev: [Int] = Array(repeating: 0, count: 64)
        var curr: [Int] = Array(repeating: 0, count: 64)
        var lhsMatched: [Bool] = Array(repeating: false, count: 64)
        var rhsMatched: [Bool] = Array(repeating: false, count: 64)

        mutating func ensureOSACapacity(_ width: Int) {
            guard prev.count < width else { return }
            prevPrev = Array(repeating: 0, count: width)
            prev = Array(repeating: 0, count: width)
            curr = Array(repeating: 0, count: width)
        }

        mutating func resetJaroFlags(lhsCount: Int, rhsCount: Int) {
            ensureBoolCapacity(&lhsMatched, count: lhsCount)
            ensureBoolCapacity(&rhsMatched, count: rhsCount)
            clearFlags(&lhsMatched, count: lhsCount)
            clearFlags(&rhsMatched, count: rhsCount)
        }

        private func ensureBoolCapacity(_ buffer: inout [Bool], count: Int) {
            guard buffer.count < count else { return }
            buffer = Array(repeating: false, count: count)
        }

        private func clearFlags(_ buffer: inout [Bool], count: Int) {
            for index in 0..<count {
                buffer[index] = false
            }
        }
    }

    private struct ScoredDocument {
        let doc: PreparedSearchDocument
        let tier: SearchMatchTier
        let score: Int
    }

    private enum FastFoldStatus {
        case alreadyNormalized
        case needsFastFold
        case requiresFallback
    }

    static func normalize(_ text: String) -> String {
        guard !text.isEmpty else { return "" }
        if let fast = fastNormalize(text) {
            return fast
        }
        return foundationNormalize(text)
    }

    static func tokenize(_ text: String) -> [String] {
        let normalized = normalize(text)
        guard !normalized.isEmpty else { return [] }
        if let fast = fastTokenize(normalized) {
            return fast
        }
        return normalized.split(whereSeparator: { !isTokenCharacter($0) }).map(String.init)
    }

    static func normalizedTokenPhrase(_ text: String) -> String {
        let normalized = normalize(text)
        guard !normalized.isEmpty else { return "" }
        if let fast = fastTokenPhrase(normalized) {
            return fast
        }
        return normalized.split(whereSeparator: { !isTokenCharacter($0) }).joined(separator: " ")
    }

    private static func foundationNormalize(_ text: String) -> String {
        // Foundation diacritic folding does not strip the stroke from Polish ł or Ł.
        let replaced = text
            .replacingOccurrences(of: "ł", with: "l")
            .replacingOccurrences(of: "Ł", with: "l")
        return replaced.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: polishLocale)
    }

    private static func fastNormalize(_ text: String) -> String? {
        var result: String?
        let usedContiguous = text.utf8.withContiguousStorageIfAvailable { bytes in
            result = foldContiguousUTF8(bytes, original: text)
        } != nil
        if usedContiguous { return result }
        let copied = Array(text.utf8)
        return copied.withUnsafeBufferPointer { foldContiguousUTF8($0, original: text) }
    }

    private static func foldContiguousUTF8(
        _ bytes: UnsafeBufferPointer<UInt8>,
        original: String
    ) -> String? {
        let status = scanFastFoldStatus(bytes)
        if status == .requiresFallback { return nil }
        if status == .alreadyNormalized { return original }
        return String(unsafeUninitializedCapacity: bytes.count) { destination in
            writeFoldedUTF8(bytes, into: destination)
        }
    }

    private static func scanFastFoldStatus(_ bytes: UnsafeBufferPointer<UInt8>) -> FastFoldStatus {
        var index = 0
        var changed = false
        var valid = true
        while index < bytes.count && valid {
            let step = classifyUTF8Step(bytes, at: index)
            valid = step != 0
            changed = changed || step < 0
            index += abs(step)
        }
        guard valid else { return .requiresFallback }
        return changed ? .needsFastFold : .alreadyNormalized
    }

    @inline(__always)
    private static func classifyUTF8Step(_ bytes: UnsafeBufferPointer<UInt8>, at index: Int) -> Int {
        let byte = bytes[index]
        if byte < 0x80 {
            return isASCIIUppercase(byte) ? -1 : 1
        }
        if index + 1 < bytes.count, foldedTwoByteASCII(lead: byte, trail: bytes[index + 1]) != nil {
            return -2
        }
        if byte == 0xC2, index + 1 < bytes.count, isUnchangedLatin1Symbol(bytes[index + 1]) {
            return 2
        }
        if byte == 0xE2, index + 2 < bytes.count, bytes[index + 1] == 0x80, isUnchangedGeneralPunctuation(bytes[index + 2]) {
            return 3
        }
        return 0
    }

    private static func writeFoldedUTF8(
        _ source: UnsafeBufferPointer<UInt8>,
        into destination: UnsafeMutableBufferPointer<UInt8>
    ) -> Int {
        var readIndex = 0
        var writeIndex = 0
        while readIndex < source.count {
            copyNextFoldedSequence(source, readIndex: &readIndex, into: destination, writeIndex: &writeIndex)
        }
        return writeIndex
    }

    @inline(__always)
    private static func copyNextFoldedSequence(
        _ source: UnsafeBufferPointer<UInt8>,
        readIndex: inout Int,
        into destination: UnsafeMutableBufferPointer<UInt8>,
        writeIndex: inout Int
    ) {
        let byte = source[readIndex]
        if byte < 0x80 {
            destination[writeIndex] = isASCIIUppercase(byte) ? (byte | 0x20) : byte
            readIndex += 1
            writeIndex += 1
            return
        }
        if let folded = foldedTwoByteASCII(lead: byte, trail: source[readIndex + 1]) {
            destination[writeIndex] = folded
            readIndex += 2
            writeIndex += 1
            return
        }
        if byte == 0xC2 {
            destination[writeIndex] = byte
            destination[writeIndex + 1] = source[readIndex + 1]
            readIndex += 2
            writeIndex += 2
            return
        }
        destination[writeIndex] = byte
        destination[writeIndex + 1] = source[readIndex + 1]
        destination[writeIndex + 2] = source[readIndex + 2]
        readIndex += 3
        writeIndex += 3
    }

    @inline(__always)
    private static func isASCIIUppercase(_ byte: UInt8) -> Bool {
        byte >= 0x41 && byte <= 0x5A
    }

    @inline(__always)
    private static func isASCIITokenByte(_ byte: UInt8) -> Bool {
        (byte >= 0x61 && byte <= 0x7A) || (byte >= 0x30 && byte <= 0x39)
    }

    @inline(__always)
    private static func foldedTwoByteASCII(lead: UInt8, trail: UInt8) -> UInt8? {
        switch lead {
        case 0xC3: return foldedLatin1Trail(trail)
        case 0xC4: return foldedPolishC4Trail(trail)
        case 0xC5: return foldedPolishC5Trail(trail)
        default: return nil
        }
    }

    @inline(__always)
    private static func foldedLatin1Trail(_ trail: UInt8) -> UInt8? {
        switch trail {
        case 0x80...0x85, 0xA0...0xA5: return 0x61
        case 0x87, 0xA7: return 0x63
        case 0x88...0x8B, 0xA8...0xAB: return 0x65
        case 0x8C...0x8F, 0xAC...0xAF: return 0x69
        case 0x91, 0xB1: return 0x6E
        case 0x92...0x96, 0xB2...0xB6: return 0x6F
        case 0x99...0x9C, 0xB9...0xBC: return 0x75
        case 0x9D, 0xBD, 0xBF: return 0x79
        default: return nil
        }
    }

    @inline(__always)
    private static func foldedPolishC4Trail(_ trail: UInt8) -> UInt8? {
        switch trail {
        case 0x84, 0x85: return 0x61
        case 0x86, 0x87: return 0x63
        case 0x98, 0x99: return 0x65
        default: return nil
        }
    }

    @inline(__always)
    private static func foldedPolishC5Trail(_ trail: UInt8) -> UInt8? {
        switch trail {
        case 0x81, 0x82: return 0x6C
        case 0x83, 0x84: return 0x6E
        case 0x9A, 0x9B: return 0x73
        case 0xB9...0xBC: return 0x7A
        default: return nil
        }
    }

    @inline(__always)
    private static func isUnchangedLatin1Symbol(_ trail: UInt8) -> Bool {
        trail == 0xA0 || trail == 0xAB || trail == 0xB7 || trail == 0xBB
    }

    @inline(__always)
    private static func isUnchangedGeneralPunctuation(_ trail: UInt8) -> Bool {
        switch trail {
        case 0x93, 0x94, 0x98, 0x99, 0x9C, 0x9D, 0x9E, 0xA2, 0xA6:
            return true
        default:
            return false
        }
    }

    private static func fastTokenize(_ normalized: String) -> [String]? {
        var result: [String]?
        let usedContiguous = normalized.utf8.withContiguousStorageIfAvailable { bytes in
            result = tokenizeContiguousUTF8(bytes)
        } != nil
        if usedContiguous { return result }
        let copied = Array(normalized.utf8)
        return copied.withUnsafeBufferPointer(tokenizeContiguousUTF8)
    }

    private static func tokenizeContiguousUTF8(_ bytes: UnsafeBufferPointer<UInt8>) -> [String]? {
        var tokens: [String] = []
        var index = 0
        var valid = true
        while index < bytes.count && valid {
            valid = consumeNextTokenOrSeparator(bytes, index: &index, into: &tokens)
        }
        return valid ? tokens : nil
    }

    @inline(__always)
    private static func consumeNextTokenOrSeparator(
        _ bytes: UnsafeBufferPointer<UInt8>,
        index: inout Int,
        into tokens: inout [String]
    ) -> Bool {
        let byte = bytes[index]
        if isASCIITokenByte(byte) {
            let start = index
            index = advancePastASCIIToken(bytes, from: index + 1)
            tokens.append(String(decoding: bytes[start..<index], as: UTF8.self))
            return true
        }
        return advancePastKnownSeparator(bytes, index: &index)
    }

    private static func fastTokenPhrase(_ normalized: String) -> String? {
        var result: String?
        let usedContiguous = normalized.utf8.withContiguousStorageIfAvailable { bytes in
            result = buildTokenPhraseUTF8(bytes)
        } != nil
        if usedContiguous { return result }
        let copied = Array(normalized.utf8)
        return copied.withUnsafeBufferPointer(buildTokenPhraseUTF8)
    }

    private static func buildTokenPhraseUTF8(_ bytes: UnsafeBufferPointer<UInt8>) -> String? {
        var valid = true
        let output = String(unsafeUninitializedCapacity: bytes.count) { destination in
            var readIndex = 0
            var writeIndex = 0
            while readIndex < bytes.count && valid {
                valid = copyNextTokenToPhrase(bytes, readIndex: &readIndex, into: destination, writeIndex: &writeIndex)
            }
            return valid ? writeIndex : 0
        }
        return valid ? output : nil
    }

    @inline(__always)
    private static func copyNextTokenToPhrase(
        _ source: UnsafeBufferPointer<UInt8>,
        readIndex: inout Int,
        into destination: UnsafeMutableBufferPointer<UInt8>,
        writeIndex: inout Int
    ) -> Bool {
        guard isASCIITokenByte(source[readIndex]) else {
            return advancePastKnownSeparator(source, index: &readIndex)
        }
        appendSeparatorSpaceIfNeeded(into: destination, writeIndex: &writeIndex)
        let end = advancePastASCIIToken(source, from: readIndex + 1)
        copyByteRange(source, from: readIndex, to: end, into: destination, writeIndex: &writeIndex)
        readIndex = end
        return true
    }

    @inline(__always)
    private static func appendSeparatorSpaceIfNeeded(
        into destination: UnsafeMutableBufferPointer<UInt8>,
        writeIndex: inout Int
    ) {
        guard writeIndex > 0 else { return }
        destination[writeIndex] = 0x20
        writeIndex += 1
    }

    @inline(__always)
    private static func copyByteRange(
        _ source: UnsafeBufferPointer<UInt8>,
        from start: Int,
        to end: Int,
        into destination: UnsafeMutableBufferPointer<UInt8>,
        writeIndex: inout Int
    ) {
        var cursor = start
        while cursor < end {
            destination[writeIndex] = source[cursor]
            writeIndex += 1
            cursor += 1
        }
    }

    @inline(__always)
    private static func advancePastASCIIToken(_ bytes: UnsafeBufferPointer<UInt8>, from start: Int) -> Int {
        var index = start
        while index < bytes.count && isASCIITokenByte(bytes[index]) {
            index += 1
        }
        return index
    }

    @inline(__always)
    private static func advancePastKnownSeparator(_ bytes: UnsafeBufferPointer<UInt8>, index: inout Int) -> Bool {
        let byte = bytes[index]
        if byte < 0x80 {
            index += 1
            return true
        }
        if byte == 0xC2, index + 1 < bytes.count, isUnchangedLatin1Symbol(bytes[index + 1]) {
            index += 2
            return true
        }
        if byte == 0xE2, index + 2 < bytes.count, bytes[index + 1] == 0x80, isUnchangedGeneralPunctuation(bytes[index + 2]) {
            index += 3
            return true
        }
        return false
    }

    static func prepare(_ items: [LocalSearchItem]) -> [PreparedSearchDocument] {
        items.map(PreparedSearchDocument.init)
    }

    static func diminutiveVariants(for token: String) -> Set<String> {
        let key = normalize(token)
        guard let list = diminutiveMap[key] else { return [] }
        return Set(list.map(\.text))
    }

    static func isKnownFirstName(_ token: String) -> Bool {
        let key = normalize(token).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else { return false }
        return knownFirstNames.contains(key)
    }

    static func synonymTags(for token: String) -> [String] {
        let key = normalize(token)
        return categorySynonymMap[key] ?? []
    }

    static func search(
        query: String,
        in documents: [PreparedSearchDocument],
        limit: Int? = nil
    ) -> [SearchMatch] {
        guard let prepared = prepareQuery(query) else { return [] }
        var workspace = MatchWorkspace()
        var scored: [ScoredDocument] = []
        for doc in documents {
            appendIfMatched(doc, query: prepared, workspace: &workspace, into: &scored)
        }
        scored.sort(by: compareScoredDocuments)
        let matches = scored.map { SearchMatch(item: $0.doc.item, tier: $0.tier, score: $0.score) }
        guard let limit, limit >= 0, matches.count > limit else { return matches }
        return Array(matches.prefix(limit))
    }

    static func search(
        query: String,
        in documents: [PreparedSearchDocument],
        matchesFilter: (LocalSearchItem) -> Bool
    ) -> FilteredSearchResult {
        let allMatches = search(query: query, in: documents)
        var inside: [SearchMatch] = []
        var outside: [SearchMatch] = []
        for match in allMatches {
            partitionMatch(match, matchesFilter: matchesFilter, inside: &inside, outside: &outside)
        }
        return FilteredSearchResult(inFilter: inside, outsideFilter: outside)
    }

    static func jaroWinkler(_ lhs: String, _ rhs: String) -> Double {
        var workspace = MatchWorkspace()
        return jaroWinklerUnits(Array(normalize(lhs).utf16), Array(normalize(rhs).utf16), workspace: &workspace)
    }

    static func optimalStringAlignmentDistance(_ lhs: String, _ rhs: String, maxDistance: Int = Int.max) -> Int {
        var workspace = MatchWorkspace()
        return osaDistanceUnits(
            Array(normalize(lhs).utf16),
            Array(normalize(rhs).utf16),
            maxDistance: maxDistance,
            workspace: &workspace
        )
    }

    static func resultsCountLabel(_ count: Int) -> String {
        let magnitude = abs(count)
        if magnitude == 1 { return "\(count) wynik" }
        let mod100 = magnitude % 100
        let mod10 = magnitude % 10
        if (2...4).contains(mod10) && !(12...14).contains(mod100) {
            return "\(count) wyniki"
        }
        return "\(count) wyników"
    }

    static func computeCharMask(_ units: [UInt16]) -> UInt64 {
        var mask: UInt64 = 0
        for unit in units {
            mask |= charBit(for: unit)
        }
        return mask
    }

    @inline(__always)
    private static func charBit(for unit: UInt16) -> UInt64 {
        if unit >= 97 && unit <= 122 { return UInt64(1) << UInt64(unit - 97) }
        if unit >= 48 && unit <= 57 { return UInt64(1) << UInt64(26 + (unit - 48)) }
        return 0
    }

    static func extractTokensAndCompounds(from text: String) -> (tokens: [IndexedToken], compounds: [IndexedToken]) {
        let normalized = normalize(text)
        guard !normalized.isEmpty else { return ([], []) }
        let rawSegments = normalized.split(whereSeparator: \.isWhitespace)
        var rawTokens: [String] = []
        var compoundSet: Set<String> = []
        for segment in rawSegments {
            collectSegmentTokens(segment, tokens: &rawTokens, compounds: &compoundSet)
        }
        appendAdjacentCompounds(from: rawTokens, into: &compoundSet)
        let tokenSet = Set(rawTokens)
        let uniqueCompounds = compoundSet.subtracting(tokenSet).sorted().map(IndexedToken.init)
        return (rawTokens.map(IndexedToken.init), uniqueCompounds)
    }

    static func splitEventDescription(_ description: String) -> (title: String, venue: String?) {
        findEventSplit(in: description, from: description.utf8.startIndex) ?? (description, nil)
    }

    private static func findEventSplit(
        in description: String,
        from start: String.Index
    ) -> (title: String, venue: String?)? {
        let utf8 = description.utf8
        guard let colonIndex = utf8[start...].firstIndex(of: 0x3A) else { return nil }
        if let venue = parseVenueAfterTime(in: description, colonIndex: colonIndex) {
            let title = trimHorizontalSpaces(description[..<colonIndex])
            return (title.isEmpty ? description : title, venue)
        }
        return findEventSplit(in: description, from: utf8.index(after: colonIndex))
    }

    static func combineVenue(parsed: String?, extra: String?) -> String {
        let parts = [parsed, extra]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return parts.joined(separator: " ")
    }

    static func makeOptionalToken(_ raw: String?) -> IndexedToken? {
        guard let raw else { return nil }
        let normalized = normalize(raw).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return nil }
        return IndexedToken(normalized)
    }

    static func earliestKnownShowtime(_ showtimes: [String]) -> String {
        var earliest: String?
        for time in showtimes {
            earliest = earlierKnownShowtime(time, current: earliest)
        }
        return earliest ?? unknownSortTime
    }

    @inline(__always)
    private static func earlierKnownShowtime(_ candidate: String, current: String?) -> String? {
        guard !candidate.isEmpty, candidate != AppConstants.unknownTime else { return current }
        guard let current else { return candidate }
        return candidate < current ? candidate : current
    }

    private static func trimHorizontalSpaces(_ slice: Substring) -> String {
        let utf8 = slice.utf8
        guard let first = utf8.first, let last = utf8.last else { return "" }
        if first >= 0x80 || last >= 0x80 {
            return slice.trimmingCharacters(in: .whitespaces)
        }
        var start = utf8.startIndex
        while start < utf8.endIndex && isASCIIHorizontalSpace(utf8[start]) {
            start = utf8.index(after: start)
        }
        var end = utf8.endIndex
        while end > start && isASCIIHorizontalSpace(utf8[utf8.index(before: end)]) {
            end = utf8.index(before: end)
        }
        return String(slice[start..<end])
    }

    @inline(__always)
    private static func isASCIIHorizontalSpace(_ byte: UInt8) -> Bool {
        byte == 0x20 || byte == 0x09
    }

    private static func parseVenueAfterTime(in text: String, colonIndex: String.Index) -> String? {
        let utf8 = text.utf8
        var index = skipSpaces(in: text, from: utf8.index(after: colonIndex))
        guard let afterHour = consumeDigits(in: utf8, from: index, minCount: 1, maxCount: 2) else { return nil }
        guard afterHour < utf8.endIndex, utf8[afterHour] == 0x3A else { return nil }
        let minuteStart = utf8.index(after: afterHour)
        guard let afterMinute = consumeDigits(in: utf8, from: minuteStart, minCount: 2, maxCount: 2) else { return nil }
        guard afterMinute < utf8.endIndex, utf8[afterMinute] == 0x2C else { return nil }
        index = skipSpaces(in: text, from: utf8.index(after: afterMinute))
        let venue = trimHorizontalSpaces(text[index...])
        return venue.isEmpty ? nil : venue
    }

    private static func skipSpaces(in text: String, from start: String.Index) -> String.Index {
        let utf8 = text.utf8
        var index = start
        while index < utf8.endIndex && isASCIIWhitespace(utf8[index]) {
            index = utf8.index(after: index)
        }
        guard index < utf8.endIndex, utf8[index] >= 0x80 else { return index }
        while index < text.endIndex && text[index].isWhitespace {
            index = text.index(after: index)
        }
        return index
    }

    @inline(__always)
    private static func isASCIIWhitespace(_ byte: UInt8) -> Bool {
        byte == 0x20 || (byte >= 0x09 && byte <= 0x0D)
    }

    private static func consumeDigits(
        in utf8: String.UTF8View,
        from start: String.Index,
        minCount: Int,
        maxCount: Int
    ) -> String.Index? {
        var index = start
        var count = 0
        while index < utf8.endIndex && count < maxCount && utf8[index] >= 0x30 && utf8[index] <= 0x39 {
            index = utf8.index(after: index)
            count += 1
        }
        return count >= minCount ? index : nil
    }

    private static func collectSegmentTokens(
        _ segment: Substring,
        tokens: inout [String],
        compounds: inout Set<String>
    ) {
        let hyphenChunks = segment.split(whereSeparator: isJoinerPunctuation)
        var segmentParts: [String] = []
        for chunk in hyphenChunks {
            appendAlphanumericWords(from: chunk, into: &segmentParts)
        }
        tokens.append(contentsOf: segmentParts)
        if segmentParts.count >= 2 && segment.contains(where: isJoinerPunctuation) {
            compounds.insert(segmentParts.joined())
        }
    }

    private static func appendAlphanumericWords(from chunk: Substring, into output: inout [String]) {
        let words = chunk.split(whereSeparator: { !isTokenCharacter($0) })
        for word in words {
            output.append(String(word))
        }
    }

    private static func appendAdjacentCompounds(from tokens: [String], into compounds: inout Set<String>) {
        guard tokens.count >= 2 else { return }
        for index in 0..<(tokens.count - 1) {
            compounds.insert(tokens[index] + tokens[index + 1])
        }
    }

    private static func isJoinerPunctuation(_ character: Character) -> Bool {
        character == "-" || character == "–" || character == "—" || character == "'" || character == "’"
    }

    private static func isTokenCharacter(_ character: Character) -> Bool {
        character.isLetter || character.isNumber
    }

    private static func buildDiminutiveMap() -> [String: [IndexedToken]] {
        var map: [String: Set<String>] = [:]
        for group in diminutiveGroups {
            registerDiminutiveGroup(group, into: &map)
        }
        return map.mapValues { $0.sorted().map(IndexedToken.init) }
    }

    private static func registerDiminutiveGroup(_ group: [String], into map: inout [String: Set<String>]) {
        let all = Set(group)
        for name in group {
            map[name, default: []].formUnion(all.subtracting([name]))
        }
    }

    private static func buildKnownFirstNames() -> Set<String> {
        var names = extraFirstNames
        for group in diminutiveGroups {
            names.formUnion(group)
        }
        return names
    }

    private static func prepareQuery(_ raw: String) -> PreparedQuery? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= minimumQueryLength else { return nil }
        let normalized = normalize(trimmed)
        let rawSegments = normalized.split(whereSeparator: \.isWhitespace)
        let groups = Array(rawSegments.lazy.compactMap(makeQueryGroup).prefix(maxQueryTokens))
        guard !groups.isEmpty else { return nil }
        let allParts = groups.flatMap(\.parts).map(\.token.text)
        let phrase = allParts.joined(separator: " ")
        let joinedAll = makeJoinedQueryTerm(allParts)
        let fallbackTarget = makeSurnameFallbackTarget(allParts)
        return PreparedQuery(
            phrase: phrase,
            groups: groups,
            joinedAll: joinedAll,
            surnameFallbackTarget: fallbackTarget
        )
    }

    private static func makeQueryGroup(_ segment: Substring) -> PreparedQueryGroup? {
        var words: [String] = []
        var unused: Set<String> = []
        collectSegmentTokens(segment, tokens: &words, compounds: &unused)
        guard !words.isEmpty else { return nil }
        let capped = Array(words.prefix(maxQueryTokens))
        let parts = capped.map(makeQueryTerm)
        let joined = capped.count >= 2 ? makeQueryTerm(capped.joined()) : nil
        return PreparedQueryGroup(parts: parts, joined: joined)
    }

    private static func makeJoinedQueryTerm(_ parts: [String]) -> PreparedQueryTerm? {
        guard parts.count == 2 else { return nil }
        return makeQueryTerm(parts[0] + parts[1])
    }

    private static func makeSurnameFallbackTarget(_ parts: [String]) -> IndexedToken? {
        guard parts.count == 2 else { return nil }
        guard knownFirstNames.contains(parts[0]) else { return nil }
        guard parts[1].count >= surnameFallbackMinLength else { return nil }
        return IndexedToken(parts[1])
    }

    private static func makeQueryTerm(_ text: String) -> PreparedQueryTerm {
        let token = IndexedToken(text)
        return PreparedQueryTerm(
            token: token,
            diminutives: diminutiveMap[text] ?? [],
            synonymTags: categorySynonymMap[text] ?? [],
            maxEditDistance: allowedEditDistance(for: token.units.count)
        )
    }

    @inline(__always)
    private static func allowedEditDistance(for length: Int) -> Int {
        if length < shortTokenLimit { return 0 }
        if length <= mediumTokenLimit { return 1 }
        return 2
    }

    private static func partitionMatch(
        _ match: SearchMatch,
        matchesFilter: (LocalSearchItem) -> Bool,
        inside: inout [SearchMatch],
        outside: inout [SearchMatch]
    ) {
        if matchesFilter(match.item) {
            inside.append(match)
            return
        }
        outside.append(match)
    }

    private static func appendIfMatched(
        _ doc: PreparedSearchDocument,
        query: PreparedQuery,
        workspace: inout MatchWorkspace,
        into scored: inout [ScoredDocument]
    ) {
        guard let result = evaluate(doc: doc, query: query, workspace: &workspace) else { return }
        scored.append(ScoredDocument(doc: doc, tier: result.tier, score: result.score))
    }

    private static func evaluate(
        doc: PreparedSearchDocument,
        query: PreparedQuery,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        if let phraseQuality = exactPhraseQuality(doc: doc, phrase: query.phrase) {
            return phraseQuality
        }
        let grouped = evaluateGroups(doc: doc, groups: query.groups, workspace: &workspace)
        let joined = evaluateJoinedQuery(doc: doc, joinedAll: query.joinedAll)
        if let primary = bestQuality(grouped, joined) {
            return primary
        }
        return evaluateSurnameFallback(doc: doc, target: query.surnameFallbackTarget, workspace: &workspace)
    }

    private static func exactPhraseQuality(doc: PreparedSearchDocument, phrase: String) -> TokenMatchQuality? {
        guard !phrase.isEmpty else { return nil }
        let titleMatch = phraseQuality(in: doc.normalizedTitle, phrase: phrase, exact: 10_000, prefix: 9_500, inner: 8_500)
        let artistMatch = phraseQuality(in: doc.normalizedArtist, phrase: phrase, exact: 9_800, prefix: 9_200, inner: 8_300)
        return bestQuality(titleMatch, artistMatch)
    }

    private static func phraseQuality(
        in field: String,
        phrase: String,
        exact: Int,
        prefix: Int,
        inner: Int
    ) -> TokenMatchQuality? {
        guard !field.isEmpty else { return nil }
        if field == phrase {
            return TokenMatchQuality(tier: .exactPhrase, score: exact)
        }
        if field.hasPrefix(phrase) && isWordBoundary(in: field, after: phrase) {
            return TokenMatchQuality(tier: .exactPhrase, score: prefix)
        }
        if phrase.contains(" ") && containsWholePhrase(phrase, in: field) {
            return TokenMatchQuality(tier: .exactPhrase, score: inner)
        }
        return nil
    }

    private static func isWordBoundary(in text: String, after prefix: String) -> Bool {
        guard text.count > prefix.count else { return true }
        let index = text.index(text.startIndex, offsetBy: prefix.count)
        return text[index] == " "
    }

    private static func containsWholePhrase(_ phrase: String, in text: String) -> Bool {
        guard let range = text.range(of: phrase) else { return false }
        let startsAtBoundary = range.lowerBound == text.startIndex || text[text.index(before: range.lowerBound)] == " "
        let endsAtBoundary = range.upperBound == text.endIndex || text[range.upperBound] == " "
        return startsAtBoundary && endsAtBoundary
    }

    private static func evaluateGroups(
        doc: PreparedSearchDocument,
        groups: [PreparedQueryGroup],
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        evaluateGroupSequence(
            doc: doc,
            groups: groups,
            index: 0,
            lowestTier: .allTokensExact,
            totalScore: 0,
            workspace: &workspace
        )
    }

    private static func evaluateGroupSequence(
        doc: PreparedSearchDocument,
        groups: [PreparedQueryGroup],
        index: Int,
        lowestTier: SearchMatchTier,
        totalScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard index < groups.count else {
            return TokenMatchQuality(tier: lowestTier, score: totalScore / groups.count)
        }
        guard let quality = evaluateGroup(doc: doc, group: groups[index], workspace: &workspace) else {
            return nil
        }
        return evaluateGroupSequence(
            doc: doc,
            groups: groups,
            index: index + 1,
            lowestTier: min(lowestTier, quality.tier),
            totalScore: totalScore + quality.score,
            workspace: &workspace
        )
    }

    private static func evaluateGroup(
        doc: PreparedSearchDocument,
        group: PreparedQueryGroup,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard let joined = group.joined else {
            return evaluatePartSequence(
                doc: doc,
                parts: group.parts,
                index: 0,
                lowestTier: .allTokensExact,
                totalScore: 0,
                workspace: &workspace
            )
        }
        let joinedQuality = evaluateTerm(doc: doc, term: joined, workspace: &workspace)
        let splitQuality = evaluatePartSequence(
            doc: doc,
            parts: group.parts,
            index: 0,
            lowestTier: .allTokensExact,
            totalScore: 0,
            workspace: &workspace
        )
        return bestQuality(joinedQuality, splitQuality)
    }

    private static func evaluatePartSequence(
        doc: PreparedSearchDocument,
        parts: [PreparedQueryTerm],
        index: Int,
        lowestTier: SearchMatchTier,
        totalScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard index < parts.count else {
            return TokenMatchQuality(tier: lowestTier, score: totalScore / parts.count)
        }
        guard let quality = evaluateTerm(doc: doc, term: parts[index], workspace: &workspace) else {
            return nil
        }
        return evaluatePartSequence(
            doc: doc,
            parts: parts,
            index: index + 1,
            lowestTier: min(lowestTier, quality.tier),
            totalScore: totalScore + quality.score,
            workspace: &workspace
        )
    }

    private static func evaluateJoinedQuery(
        doc: PreparedSearchDocument,
        joinedAll: PreparedQueryTerm?
    ) -> TokenMatchQuality? {
        guard let joinedAll else { return nil }
        if let exact = exactOrPrefixQuality(doc: doc, token: joinedAll.token) {
            return exact
        }
        return semanticQuality(doc: doc, term: joinedAll)
    }

    private static func evaluateTerm(
        doc: PreparedSearchDocument,
        term: PreparedQueryTerm,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        if let exact = exactOrPrefixQuality(doc: doc, token: term.token) {
            return exact
        }
        if let semantic = semanticQuality(doc: doc, term: term) {
            return semantic
        }
        return fuzzyQuality(doc: doc, term: term, workspace: &workspace)
    }

    private static func exactOrPrefixQuality(doc: PreparedSearchDocument, token: IndexedToken) -> TokenMatchQuality? {
        var best: TokenMatchQuality?
        best = bestQuality(best, directMatch(token, in: doc.titleTokens, exactScore: 7_500, prefixScore: 6_800))
        best = bestQuality(best, directMatch(token, in: doc.titleCompounds, exactScore: 7_300, prefixScore: 6_500))
        best = bestQuality(best, directMatch(token, in: doc.artistTokens, exactScore: 7_400, prefixScore: 6_700))
        best = bestQuality(best, directMatch(token, in: doc.artistCompounds, exactScore: 7_200, prefixScore: 6_400))
        best = bestQuality(best, directMatch(token, in: doc.venueTokens, exactScore: 6_200, prefixScore: 5_600))
        best = bestQuality(best, directMatch(token, in: doc.venueCompounds, exactScore: 6_000, prefixScore: 5_400))
        best = bestQuality(best, sourceDirectMatch(token, source: doc.sourceToken))
        return best
    }

    private static func sourceDirectMatch(_ query: IndexedToken, source: IndexedToken?) -> TokenMatchQuality? {
        guard let source else { return nil }
        if source.units == query.units {
            return TokenMatchQuality(tier: .allTokensExact, score: 5_500)
        }
        if hasUnitPrefix(source.units, prefix: query.units) {
            return TokenMatchQuality(tier: .allTokensExact, score: 5_000)
        }
        return nil
    }

    private static func directMatch(
        _ query: IndexedToken,
        in candidates: [IndexedToken],
        exactScore: Int,
        prefixScore: Int
    ) -> TokenMatchQuality? {
        var best: TokenMatchQuality?
        for candidate in candidates {
            best = bestQuality(best, directTokenScore(query, candidate, exactScore: exactScore, prefixScore: prefixScore))
        }
        return best
    }

    @inline(__always)
    private static func directTokenScore(
        _ query: IndexedToken,
        _ candidate: IndexedToken,
        exactScore: Int,
        prefixScore: Int
    ) -> TokenMatchQuality? {
        if candidate.units == query.units {
            return TokenMatchQuality(tier: .allTokensExact, score: exactScore)
        }
        if hasUnitPrefix(candidate.units, prefix: query.units) {
            return TokenMatchQuality(tier: .allTokensExact, score: prefixScore)
        }
        return nil
    }

    @inline(__always)
    private static func hasUnitPrefix(_ candidate: [UInt16], prefix: [UInt16]) -> Bool {
        guard candidate.count >= prefix.count, !prefix.isEmpty else { return false }
        var index = 0
        while index < prefix.count && candidate[index] == prefix[index] {
            index += 1
        }
        return index == prefix.count
    }

    private static func semanticQuality(doc: PreparedSearchDocument, term: PreparedQueryTerm) -> TokenMatchQuality? {
        var best: TokenMatchQuality?
        for variant in term.diminutives {
            best = bestQuality(best, diminutiveMatch(variant, in: doc))
        }
        if matchesSynonymTag(term.synonymTags, docTags: doc.tags) {
            best = bestQuality(best, TokenMatchQuality(tier: .semantic, score: 4_200))
        }
        return best
    }

    private static func diminutiveMatch(_ variant: IndexedToken, in doc: PreparedSearchDocument) -> TokenMatchQuality? {
        if containsExact(variant, in: doc.titleTokens) {
            return TokenMatchQuality(tier: .semantic, score: 4_800)
        }
        if containsExact(variant, in: doc.artistTokens) {
            return TokenMatchQuality(tier: .semantic, score: 4_700)
        }
        if containsExact(variant, in: doc.venueTokens) {
            return TokenMatchQuality(tier: .semantic, score: 4_400)
        }
        return nil
    }

    private static func containsExact(_ target: IndexedToken, in candidates: [IndexedToken]) -> Bool {
        candidates.contains { $0.units == target.units }
    }

    private static func matchesSynonymTag(_ synonymTags: [String], docTags: [String]) -> Bool {
        guard !synonymTags.isEmpty, !docTags.isEmpty else { return false }
        return synonymTags.contains { docTags.contains($0) }
    }

    private static func fuzzyQuality(
        doc: PreparedSearchDocument,
        term: PreparedQueryTerm,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard term.token.units.count >= shortTokenLimit else { return nil }
        var best: TokenMatchQuality?
        best = bestQuality(best, fuzzyInList(term, candidates: doc.titleTokens, baseScore: 3_000, workspace: &workspace))
        best = bestQuality(best, fuzzyInList(term, candidates: doc.titleCompounds, baseScore: 2_800, workspace: &workspace))
        best = bestQuality(best, fuzzyInList(term, candidates: doc.artistTokens, baseScore: 2_900, workspace: &workspace))
        best = bestQuality(best, fuzzyInList(term, candidates: doc.artistCompounds, baseScore: 2_700, workspace: &workspace))
        best = bestQuality(best, fuzzyInList(term, candidates: doc.venueTokens, baseScore: 2_400, workspace: &workspace))
        best = bestQuality(best, fuzzyInList(term, candidates: doc.venueCompounds, baseScore: 2_200, workspace: &workspace))
        return best
    }

    private static func fuzzyInList(
        _ term: PreparedQueryTerm,
        candidates: [IndexedToken],
        baseScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        var best: TokenMatchQuality?
        for candidate in candidates {
            let quality = fuzzyTokenQuality(term, candidate: candidate, baseScore: baseScore, workspace: &workspace)
            best = bestQuality(best, quality)
        }
        return best
    }

    private static func fuzzyTokenQuality(
        _ term: PreparedQueryTerm,
        candidate: IndexedToken,
        baseScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        let osaQuality = osaTokenQuality(term, candidate: candidate, baseScore: baseScore, workspace: &workspace)
        let jwQuality = jaroTokenQuality(term.token, candidate: candidate, baseScore: baseScore, workspace: &workspace)
        return bestQuality(osaQuality, jwQuality)
    }

    private static func osaTokenQuality(
        _ term: PreparedQueryTerm,
        candidate: IndexedToken,
        baseScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        let maxDist = term.maxEditDistance
        guard maxDist > 0 else { return nil }
        guard abs(term.token.units.count - candidate.units.count) <= maxDist else { return nil }
        guard maskEditLowerBound(term.token.charMask, candidate.charMask) <= maxDist else { return nil }
        let dist = osaDistanceUnits(term.token.units, candidate.units, maxDistance: maxDist, workspace: &workspace)
        guard dist <= maxDist else { return nil }
        return TokenMatchQuality(tier: .fuzzy, score: baseScore + (maxDist - dist) * 250 + 100)
    }

    private static func jaroTokenQuality(
        _ query: IndexedToken,
        candidate: IndexedToken,
        baseScore: Int,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard hasFourUnitPrefixMatch(query.units, candidate.units) else { return nil }
        let similarity = jaroWinklerUnits(query.units, candidate.units, workspace: &workspace)
        guard similarity >= jaroWinklerThreshold else { return nil }
        return TokenMatchQuality(tier: .fuzzy, score: baseScore + Int((similarity * 400).rounded()))
    }

    private static func evaluateSurnameFallback(
        doc: PreparedSearchDocument,
        target: IndexedToken?,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        guard let target else { return nil }
        var best: TokenMatchQuality?
        best = bestQuality(best, surnameMatchInList(target, candidates: doc.titleTokens, workspace: &workspace))
        best = bestQuality(best, surnameMatchInList(target, candidates: doc.titleCompounds, workspace: &workspace))
        best = bestQuality(best, surnameMatchInList(target, candidates: doc.artistTokens, workspace: &workspace))
        best = bestQuality(best, surnameMatchInList(target, candidates: doc.artistCompounds, workspace: &workspace))
        return best
    }

    private static func surnameMatchInList(
        _ target: IndexedToken,
        candidates: [IndexedToken],
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        var best: TokenMatchQuality?
        for candidate in candidates {
            best = bestQuality(best, surnameTokenQuality(target, candidate: candidate, workspace: &workspace))
        }
        return best
    }

    private static func surnameTokenQuality(
        _ target: IndexedToken,
        candidate: IndexedToken,
        workspace: inout MatchWorkspace
    ) -> TokenMatchQuality? {
        if candidate.units == target.units {
            return TokenMatchQuality(tier: .surnameFallback, score: 1_500)
        }
        guard hasFourUnitPrefixMatch(target.units, candidate.units) else { return nil }
        let similarity = jaroWinklerUnits(target.units, candidate.units, workspace: &workspace)
        guard similarity >= surnameFallbackJaroThreshold else { return nil }
        return TokenMatchQuality(tier: .surnameFallback, score: 1_000 + Int((similarity * 400).rounded()))
    }

    @inline(__always)
    private static func hasFourUnitPrefixMatch(_ lhs: [UInt16], _ rhs: [UInt16]) -> Bool {
        guard lhs.count >= jaroWinklerMinPrefix, rhs.count >= jaroWinklerMinPrefix else { return false }
        return lhs[0] == rhs[0] && lhs[1] == rhs[1] && lhs[2] == rhs[2] && lhs[3] == rhs[3]
    }

    @inline(__always)
    private static func maskEditLowerBound(_ lhs: UInt64, _ rhs: UInt64) -> Int {
        max((lhs & ~rhs).nonzeroBitCount, (rhs & ~lhs).nonzeroBitCount)
    }

    @inline(__always)
    private static func bestQuality(_ lhs: TokenMatchQuality?, _ rhs: TokenMatchQuality?) -> TokenMatchQuality? {
        guard let lhs else { return rhs }
        guard let rhs else { return lhs }
        if lhs.tier != rhs.tier { return lhs.tier > rhs.tier ? lhs : rhs }
        return lhs.score >= rhs.score ? lhs : rhs
    }

    private static func jaroWinklerUnits(
        _ lhs: [UInt16],
        _ rhs: [UInt16],
        workspace: inout MatchWorkspace
    ) -> Double {
        if lhs.isEmpty && rhs.isEmpty { return 1.0 }
        if lhs.isEmpty || rhs.isEmpty { return 0.0 }
        if lhs == rhs { return 1.0 }
        let matchWindow = max(max(lhs.count, rhs.count) / 2 - 1, 0)
        workspace.resetJaroFlags(lhsCount: lhs.count, rhsCount: rhs.count)
        let matches = collectJaroMatches(lhs, rhs, window: matchWindow, workspace: &workspace)
        guard matches > 0 else { return 0.0 }
        let transpositions = countJaroTranspositions(lhs, rhs, workspace: workspace)
        let matchCount = Double(matches)
        let jaro = (
            matchCount / Double(lhs.count)
                + matchCount / Double(rhs.count)
                + (matchCount - Double(transpositions) / 2.0) / matchCount
        ) / 3.0
        let prefix = min(jaroWinklerMaxPrefix, sharedPrefixLength(lhs, rhs))
        return jaro + Double(prefix) * jaroWinklerScale * (1.0 - jaro)
    }

    private static func collectJaroMatches(
        _ lhs: [UInt16],
        _ rhs: [UInt16],
        window: Int,
        workspace: inout MatchWorkspace
    ) -> Int {
        var matches = 0
        for i in 0..<lhs.count {
            matches += markJaroMatch(index: i, lhs: lhs, rhs: rhs, window: window, workspace: &workspace)
        }
        return matches
    }

    private static func markJaroMatch(
        index: Int,
        lhs: [UInt16],
        rhs: [UInt16],
        window: Int,
        workspace: inout MatchWorkspace
    ) -> Int {
        let low = max(0, index - window)
        let high = min(rhs.count - 1, index + window)
        guard low <= high else { return 0 }
        let target = lhs[index]
        var cursor = low
        while cursor <= high && (workspace.rhsMatched[cursor] || rhs[cursor] != target) {
            cursor += 1
        }
        guard cursor <= high else { return 0 }
        workspace.lhsMatched[index] = true
        workspace.rhsMatched[cursor] = true
        return 1
    }

    private static func countJaroTranspositions(
        _ lhs: [UInt16],
        _ rhs: [UInt16],
        workspace: MatchWorkspace
    ) -> Int {
        var mismatches = 0
        var rhsIndex = 0
        for lhsIndex in 0..<lhs.count {
            mismatches += transpositionIncrement(
                lhsIndex: lhsIndex,
                rhsIndex: &rhsIndex,
                lhs: lhs,
                rhs: rhs,
                workspace: workspace
            )
        }
        return mismatches
    }

    private static func transpositionIncrement(
        lhsIndex: Int,
        rhsIndex: inout Int,
        lhs: [UInt16],
        rhs: [UInt16],
        workspace: MatchWorkspace
    ) -> Int {
        guard workspace.lhsMatched[lhsIndex] else { return 0 }
        rhsIndex = nextMatchedIndex(in: workspace.rhsMatched, from: rhsIndex, limit: rhs.count)
        let mismatch = lhs[lhsIndex] != rhs[rhsIndex] ? 1 : 0
        rhsIndex += 1
        return mismatch
    }

    private static func nextMatchedIndex(in flags: [Bool], from start: Int, limit: Int) -> Int {
        var index = start
        while index < limit && !flags[index] {
            index += 1
        }
        return index
    }

    private static func sharedPrefixLength(_ lhs: [UInt16], _ rhs: [UInt16]) -> Int {
        let bound = min(lhs.count, rhs.count)
        var length = 0
        while length < bound && lhs[length] == rhs[length] {
            length += 1
        }
        return length
    }

    private static func osaDistanceUnits(
        _ lhs: [UInt16],
        _ rhs: [UInt16],
        maxDistance: Int,
        workspace: inout MatchWorkspace
    ) -> Int {
        if lhs == rhs { return 0 }
        if lhs.isEmpty { return rhs.count }
        if rhs.isEmpty { return lhs.count }
        let overflow = maxDistance == Int.max ? Int.max : maxDistance + 1
        if abs(lhs.count - rhs.count) > maxDistance { return overflow }

        let width = rhs.count + 1
        workspace.ensureOSACapacity(width)
        initializeFirstOSARow(&workspace.prev, width: width)
        var row = 1
        var previousRowMin = 0
        var aborted = false
        while row <= lhs.count && !aborted {
            let rowMin = fillOSARow(row: row, lhs: lhs, rhs: rhs, workspace: &workspace)
            aborted = rowMin > maxDistance && previousRowMin > maxDistance
            previousRowMin = rowMin
            rotateOSARows(&workspace)
            row += 1
        }
        return aborted ? overflow : workspace.prev[rhs.count]
    }

    private static func initializeFirstOSARow(_ row: inout [Int], width: Int) {
        for j in 0..<width {
            row[j] = j
        }
    }

    private static func fillOSARow(
        row i: Int,
        lhs: [UInt16],
        rhs: [UInt16],
        workspace: inout MatchWorkspace
    ) -> Int {
        workspace.curr[0] = i
        var rowMin = i
        for j in 1...rhs.count {
            let cell = computeOSACell(i: i, j: j, lhs: lhs, rhs: rhs, workspace: workspace)
            workspace.curr[j] = cell
            rowMin = min(rowMin, cell)
        }
        return rowMin
    }

    @inline(__always)
    private static func computeOSACell(
        i: Int,
        j: Int,
        lhs: [UInt16],
        rhs: [UInt16],
        workspace: MatchWorkspace
    ) -> Int {
        let cost = lhs[i - 1] == rhs[j - 1] ? 0 : 1
        let deletion = workspace.prev[j] + 1
        let insertion = workspace.curr[j - 1] + 1
        let substitution = workspace.prev[j - 1] + cost
        let best = min(deletion, min(insertion, substitution))
        guard i > 1 && j > 1 && lhs[i - 1] == rhs[j - 2] && lhs[i - 2] == rhs[j - 1] else {
            return best
        }
        return min(best, workspace.prevPrev[j - 2] + 1)
    }

    @inline(__always)
    private static func rotateOSARows(_ workspace: inout MatchWorkspace) {
        swap(&workspace.prevPrev, &workspace.prev)
        swap(&workspace.prev, &workspace.curr)
    }

    private static func compareScoredDocuments(_ lhs: ScoredDocument, _ rhs: ScoredDocument) -> Bool {
        if lhs.tier != rhs.tier { return lhs.tier > rhs.tier }
        if lhs.score != rhs.score { return lhs.score > rhs.score }
        if lhs.doc.item.d != rhs.doc.item.d { return lhs.doc.item.d < rhs.doc.item.d }
        if lhs.doc.sortTime != rhs.doc.sortTime { return lhs.doc.sortTime < rhs.doc.sortTime }
        if lhs.doc.item.rk != rhs.doc.item.rk { return lhs.doc.item.rk > rhs.doc.item.rk }
        return lhs.doc.item.id < rhs.doc.item.id
    }
}
