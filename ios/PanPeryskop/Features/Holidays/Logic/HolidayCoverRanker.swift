import Foundation

enum HolidayCoverRanker: Sendable {
    static let defaultCandidateLimit = 5
    private static let highRatingThreshold = 4.3
    private static let mediumRatingThreshold = 4.0
    private static let strongReviewsThreshold = 20

    private static let preferredHostBytes: [UInt8] = Array("i.wakacje.pl".utf8)
    private static let keywordPokoj: [UInt8] = Array("pokoj".utf8)
    private static let keywordRoom: [UInt8] = Array("room".utf8)
    private static let keywordLobby: [UInt8] = Array("lobby".utf8)
    private static let keywordRecepcja: [UInt8] = Array("recepcja".utf8)
    private static let keywordLazienka: [UInt8] = Array("lazienka".utf8)
    private static let keywordBathroom: [UInt8] = Array("bathroom".utf8)
    private static let keywordRestauracja: [UInt8] = Array("restauracja".utf8)
    private static let keywordWnetrze: [UInt8] = Array("wnetrze".utf8)

    private struct RankedCandidate {
        let offer: HolidayOffer
        let urlString: String
        let hotelKey: String
        let starTier: Int
        let ratingTier: Int
        let imageTier: Int
        let bayesian: Double
    }

    private struct URLByteSpans {
        let host: Range<Int>
        let path: Range<Int>
    }

    private struct StreamingState {
        let limit: Int
        var topUniqueHotels: [RankedCandidate] = []
        var topDistinctURLs: [RankedCandidate] = []
        var hadCrossHotelURLCollision = false

        init(limit: Int) {
            self.limit = limit
            self.topUniqueHotels.reserveCapacity(limit)
            self.topDistinctURLs.reserveCapacity(limit)
        }
    }

    static func rankCoverCandidates(
        from offers: [HolidayOffer],
        limit: Int = defaultCandidateLimit
    ) -> [URL] {
        guard !offers.isEmpty, limit > 0 else { return [] }
        let maxStars = findMaxStars(in: offers)
        var state = StreamingState(limit: limit)
        var index = 0
        while index < offers.count && !state.hadCrossHotelURLCollision {
            considerOffer(offers[index], maxStars: maxStars, state: &state)
            index += 1
        }
        if state.hadCrossHotelURLCollision {
            return rankCoverCandidatesIterative(from: offers, maxStars: maxStars, limit: limit)
        }
        return finalizeURLs(
            topUniqueHotels: state.topUniqueHotels,
            topDistinctURLs: state.topDistinctURLs,
            limit: limit
        )
    }

    static func isInteriorImageURL(_ url: URL) -> Bool {
        withUTF8Bytes(of: url.absoluteString) { bytes in
            let spans = locateURLSpans(in: bytes)
            return containsInteriorKeyword(in: bytes, range: spans.path)
        }
    }

    private static func findMaxStars(in offers: [HolidayOffer]) -> Int {
        var maxStars = 0
        for offer in offers {
            maxStars = max(maxStars, offer.stars)
        }
        return maxStars
    }

    private static func considerOffer(
        _ offer: HolidayOffer,
        maxStars: Int,
        state: inout StreamingState
    ) {
        let stars = starTier(for: offer, maxStars: maxStars)
        let rating = ratingTier(for: offer)
        let isFull = state.topUniqueHotels.count == state.limit
        if isFull && !canBeatCutoffByCheapFields(offer: offer, starTier: stars, ratingTier: rating, cutoff: state.topUniqueHotels[state.limit - 1]) {
            return
        }

        let image = imageTier(for: offer.imageURL)
        if isFull && !canBeatCutoffAfterImage(offer: offer, starTier: stars, ratingTier: rating, imageTier: image, cutoff: state.topUniqueHotels[state.limit - 1]) {
            return
        }

        let bayesian = HolidayScoring.bayesianRating(for: offer) ?? -1
        if isFull && !canBeatCutoffFull(offer: offer, starTier: stars, ratingTier: rating, imageTier: image, bayesian: bayesian, cutoff: state.topUniqueHotels[state.limit - 1]) {
            return
        }

        let candidate = RankedCandidate(
            offer: offer,
            urlString: offer.imageURL.absoluteString,
            hotelKey: hotelKey(for: offer),
            starTier: stars,
            ratingTier: rating,
            imageTier: image,
            bayesian: bayesian
        )
        insertUniqueHotelCandidate(candidate, state: &state)
        guard !state.hadCrossHotelURLCollision else { return }
        if state.topUniqueHotels.count == state.limit {
            state.topDistinctURLs.removeAll(keepingCapacity: false)
            return
        }
        insertDistinctURLCandidate(candidate, limit: state.limit, into: &state.topDistinctURLs)
    }

    private static func rankCoverCandidatesIterative(
        from offers: [HolidayOffer],
        maxStars: Int,
        limit: Int
    ) -> [URL] {
        var urls: [URL] = []
        urls.reserveCapacity(min(limit, offers.count))
        var seenURLs: Set<String> = []
        seenURLs.reserveCapacity(limit)
        var seenHotels: Set<String> = []
        seenHotels.reserveCapacity(limit)

        collectIterativePass(
            from: offers,
            maxStars: maxStars,
            requireUniqueHotel: true,
            limit: limit,
            seenURLs: &seenURLs,
            seenHotels: &seenHotels,
            into: &urls
        )
        collectIterativePass(
            from: offers,
            maxStars: maxStars,
            requireUniqueHotel: false,
            limit: limit,
            seenURLs: &seenURLs,
            seenHotels: &seenHotels,
            into: &urls
        )
        return urls
    }

    private static func collectIterativePass(
        from offers: [HolidayOffer],
        maxStars: Int,
        requireUniqueHotel: Bool,
        limit: Int,
        seenURLs: inout Set<String>,
        seenHotels: inout Set<String>,
        into urls: inout [URL]
    ) {
        while urls.count < limit {
            guard let best = findBestEligible(
                in: offers,
                maxStars: maxStars,
                requireUniqueHotel: requireUniqueHotel,
                seenURLs: seenURLs,
                seenHotels: seenHotels
            ) else {
                return
            }
            seenURLs.insert(best.urlString)
            seenHotels.insert(best.hotelKey)
            urls.append(best.offer.imageURL)
        }
    }

    private static func findBestEligible(
        in offers: [HolidayOffer],
        maxStars: Int,
        requireUniqueHotel: Bool,
        seenURLs: Set<String>,
        seenHotels: Set<String>
    ) -> RankedCandidate? {
        var best: RankedCandidate?
        for offer in offers {
            updateBestEligible(
                offer,
                maxStars: maxStars,
                requireUniqueHotel: requireUniqueHotel,
                seenURLs: seenURLs,
                seenHotels: seenHotels,
                best: &best
            )
        }
        return best
    }

    private static func updateBestEligible(
        _ offer: HolidayOffer,
        maxStars: Int,
        requireUniqueHotel: Bool,
        seenURLs: Set<String>,
        seenHotels: Set<String>,
        best: inout RankedCandidate?
    ) {
        let stars = starTier(for: offer, maxStars: maxStars)
        let rating = ratingTier(for: offer)
        if let cutoff = best,
           !canBeatCutoffByCheapFields(offer: offer, starTier: stars, ratingTier: rating, cutoff: cutoff)
        {
            return
        }

        let urlString = offer.imageURL.absoluteString
        guard !seenURLs.contains(urlString) else { return }

        let image = imageTier(forURLString: urlString)
        if let cutoff = best,
           !canBeatCutoffAfterImage(
               offer: offer,
               starTier: stars,
               ratingTier: rating,
               imageTier: image,
               cutoff: cutoff
           )
        {
            return
        }

        let bayesian = HolidayScoring.bayesianRating(for: offer) ?? -1
        if let cutoff = best,
           !canBeatCutoffFull(
               offer: offer,
               starTier: stars,
               ratingTier: rating,
               imageTier: image,
               bayesian: bayesian,
               cutoff: cutoff
           )
        {
            return
        }

        let key = hotelKey(for: offer)
        guard !requireUniqueHotel || !seenHotels.contains(key) else { return }

        best = RankedCandidate(
            offer: offer,
            urlString: urlString,
            hotelKey: key,
            starTier: stars,
            ratingTier: rating,
            imageTier: image,
            bayesian: bayesian
        )
    }

    @inline(__always)
    private static func canBeatCutoffByCheapFields(
        offer: HolidayOffer,
        starTier: Int,
        ratingTier: Int,
        cutoff: RankedCandidate
    ) -> Bool {
        if starTier != cutoff.starTier { return starTier > cutoff.starTier }
        return ratingTier >= cutoff.ratingTier
    }

    @inline(__always)
    private static func canBeatCutoffAfterImage(
        offer: HolidayOffer,
        starTier: Int,
        ratingTier: Int,
        imageTier: Int,
        cutoff: RankedCandidate
    ) -> Bool {
        if starTier != cutoff.starTier { return starTier > cutoff.starTier }
        if ratingTier != cutoff.ratingTier { return ratingTier > cutoff.ratingTier }
        if imageTier != cutoff.imageTier { return imageTier > cutoff.imageTier }
        return offer.pricePerPerson >= cutoff.offer.pricePerPerson
    }

    @inline(__always)
    private static func canBeatCutoffFull(
        offer: HolidayOffer,
        starTier: Int,
        ratingTier: Int,
        imageTier: Int,
        bayesian: Double,
        cutoff: RankedCandidate
    ) -> Bool {
        if starTier != cutoff.starTier { return starTier > cutoff.starTier }
        if ratingTier != cutoff.ratingTier { return ratingTier > cutoff.ratingTier }
        if imageTier != cutoff.imageTier { return imageTier > cutoff.imageTier }
        if offer.pricePerPerson != cutoff.offer.pricePerPerson {
            return offer.pricePerPerson > cutoff.offer.pricePerPerson
        }
        if bayesian != cutoff.bayesian { return bayesian > cutoff.bayesian }
        return offer.id < cutoff.offer.id
    }

    private static func isBetter(_ lhs: RankedCandidate, than rhs: RankedCandidate) -> Bool {
        if lhs.starTier != rhs.starTier { return lhs.starTier > rhs.starTier }
        if lhs.ratingTier != rhs.ratingTier { return lhs.ratingTier > rhs.ratingTier }
        if lhs.imageTier != rhs.imageTier { return lhs.imageTier > rhs.imageTier }
        if lhs.offer.pricePerPerson != rhs.offer.pricePerPerson {
            return lhs.offer.pricePerPerson > rhs.offer.pricePerPerson
        }
        if lhs.bayesian != rhs.bayesian { return lhs.bayesian > rhs.bayesian }
        return lhs.offer.id < rhs.offer.id
    }

    private static func insertUniqueHotelCandidate(
        _ candidate: RankedCandidate,
        state: inout StreamingState
    ) {
        let hotelIdx = state.topUniqueHotels.firstIndex { $0.hotelKey == candidate.hotelKey }
        let urlIdx = state.topUniqueHotels.firstIndex { $0.urlString == candidate.urlString }
        if let urlIdx, state.topUniqueHotels[urlIdx].hotelKey != candidate.hotelKey {
            state.hadCrossHotelURLCollision = true
            return
        }
        if let hotelIdx, !isBetter(candidate, than: state.topUniqueHotels[hotelIdx]) { return }
        if let hotelIdx {
            state.topUniqueHotels.remove(at: hotelIdx)
        }
        insertSorted(candidate, limit: state.limit, into: &state.topUniqueHotels)
    }

    private static func insertDistinctURLCandidate(
        _ candidate: RankedCandidate,
        limit: Int,
        into list: inout [RankedCandidate]
    ) {
        guard removeWorseDuplicateURL(for: candidate, in: &list) else { return }
        insertSorted(candidate, limit: limit, into: &list)
    }

    private static func removeWorseDuplicateURL(
        for candidate: RankedCandidate,
        in list: inout [RankedCandidate]
    ) -> Bool {
        guard let urlIdx = list.firstIndex(where: { $0.urlString == candidate.urlString }) else {
            return true
        }
        guard isBetter(candidate, than: list[urlIdx]) else { return false }
        list.remove(at: urlIdx)
        return true
    }

    private static func insertSorted(
        _ candidate: RankedCandidate,
        limit: Int,
        into list: inout [RankedCandidate]
    ) {
        let insertionIndex = list.firstIndex { isBetter(candidate, than: $0) } ?? list.count
        guard insertionIndex < limit else { return }
        list.insert(candidate, at: insertionIndex)
        if list.count > limit {
            list.removeLast()
        }
    }

    private static func finalizeURLs(
        topUniqueHotels: [RankedCandidate],
        topDistinctURLs: [RankedCandidate],
        limit: Int
    ) -> [URL] {
        var urls: [URL] = []
        urls.reserveCapacity(min(limit, topUniqueHotels.count + topDistinctURLs.count))
        var seenURLs: Set<String> = []
        seenURLs.reserveCapacity(limit)

        for candidate in topUniqueHotels.prefix(limit) {
            seenURLs.insert(candidate.urlString)
            urls.append(candidate.offer.imageURL)
        }
        guard urls.count < limit else { return urls }

        var index = 0
        while index < topDistinctURLs.count && urls.count < limit {
            appendIfUnseen(topDistinctURLs[index], seenURLs: &seenURLs, into: &urls)
            index += 1
        }
        return urls
    }

    private static func appendIfUnseen(
        _ candidate: RankedCandidate,
        seenURLs: inout Set<String>,
        into urls: inout [URL]
    ) {
        guard seenURLs.insert(candidate.urlString).inserted else { return }
        urls.append(candidate.offer.imageURL)
    }

    private static func hotelKey(for offer: HolidayOffer) -> String {
        if let catalogHotelId = offer.catalogHotelId, !catalogHotelId.isEmpty {
            return catalogHotelId
        }
        return HolidayHotelGroup.groupKey(for: offer)
    }

    @inline(__always)
    private static func starTier(for offer: HolidayOffer, maxStars: Int) -> Int {
        if maxStars >= 5 {
            return offer.stars == 5 ? 1 : 0
        }
        return offer.stars == maxStars ? 1 : 0
    }

    @inline(__always)
    private static func ratingTier(for offer: HolidayOffer) -> Int {
        let rating = offer.rating ?? 0
        let reviews = offer.reviewsCount ?? 0
        if rating >= highRatingThreshold && reviews >= strongReviewsThreshold {
            return 3
        }
        if rating >= highRatingThreshold {
            return 2
        }
        if rating >= mediumRatingThreshold {
            return 1
        }
        return 0
    }

    private static func imageTier(for url: URL) -> Int {
        imageTier(forURLString: url.absoluteString)
    }

    private static func imageTier(forURLString urlString: String) -> Int {
        withUTF8Bytes(of: urlString) { bytes in
            let spans = locateURLSpans(in: bytes)
            if containsInteriorKeyword(in: bytes, range: spans.path) {
                return 0
            }
            return isPreferredHost(in: bytes, range: spans.host) ? 2 : 1
        }
    }

    private static func withUTF8Bytes<R>(
        of string: String,
        _ body: (UnsafeBufferPointer<UInt8>) -> R
    ) -> R {
        if let fast = string.utf8.withContiguousStorageIfAvailable(body) {
            return fast
        }
        let copy = Array(string.utf8)
        return copy.withUnsafeBufferPointer(body)
    }

    private static func locateURLSpans(in bytes: UnsafeBufferPointer<UInt8>) -> URLByteSpans {
        let count = bytes.count
        guard let schemeEnd = findSchemeDelimiter(in: bytes) else {
            return URLByteSpans(host: 0..<0, path: 0..<findPathEnd(in: bytes, from: 0))
        }
        let authorityStart = schemeEnd + 3
        let authorityEnd = findAuthorityEnd(in: bytes, from: authorityStart)
        let hostRange = extractHostRange(in: bytes, authority: authorityStart..<authorityEnd)
        guard authorityEnd < count, bytes[authorityEnd] == 0x2F else {
            return URLByteSpans(host: hostRange, path: count..<count)
        }
        let pathEnd = findPathEnd(in: bytes, from: authorityEnd)
        return URLByteSpans(host: hostRange, path: authorityEnd..<pathEnd)
    }

    private static func findSchemeDelimiter(in bytes: UnsafeBufferPointer<UInt8>) -> Int? {
        guard bytes.count >= 3 else { return nil }
        let limit = bytes.count - 2
        var index = 0
        while index < limit && !isSchemeTerminator(bytes[index]) {
            index += 1
        }
        guard index < limit,
              bytes[index] == 0x3A,
              bytes[index + 1] == 0x2F,
              bytes[index + 2] == 0x2F
        else {
            return nil
        }
        return index
    }

    @inline(__always)
    private static func isSchemeTerminator(_ byte: UInt8) -> Bool {
        byte == 0x3A || byte == 0x2F || byte == 0x3F || byte == 0x23
    }

    private static func findAuthorityEnd(in bytes: UnsafeBufferPointer<UInt8>, from start: Int) -> Int {
        var index = start
        while index < bytes.count && !isAuthorityTerminator(bytes[index]) {
            index += 1
        }
        return index
    }

    @inline(__always)
    private static func isAuthorityTerminator(_ byte: UInt8) -> Bool {
        byte == 0x2F || byte == 0x3F || byte == 0x23
    }

    private static func extractHostRange(
        in bytes: UnsafeBufferPointer<UInt8>,
        authority: Range<Int>
    ) -> Range<Int> {
        let start = findHostStart(in: bytes, authority: authority)
        var end = start
        while end < authority.upperBound && bytes[end] != 0x3A {
            end += 1
        }
        return start..<end
    }

    private static func findHostStart(
        in bytes: UnsafeBufferPointer<UInt8>,
        authority: Range<Int>
    ) -> Int {
        var index = authority.upperBound
        while index > authority.lowerBound && bytes[index - 1] != 0x40 {
            index -= 1
        }
        return index
    }

    private static func findPathEnd(in bytes: UnsafeBufferPointer<UInt8>, from start: Int) -> Int {
        var index = start
        while index < bytes.count && !isPathTerminator(bytes[index]) {
            index += 1
        }
        return index
    }

    @inline(__always)
    private static func isPathTerminator(_ byte: UInt8) -> Bool {
        byte == 0x3F || byte == 0x23
    }

    private static func isPreferredHost(
        in bytes: UnsafeBufferPointer<UInt8>,
        range: Range<Int>
    ) -> Bool {
        guard range.count == preferredHostBytes.count else { return false }
        return matchesASCIILower(bytes, at: range.lowerBound, end: range.upperBound, target: preferredHostBytes)
    }

    private static func containsInteriorKeyword(
        in bytes: UnsafeBufferPointer<UInt8>,
        range: Range<Int>
    ) -> Bool {
        var index = range.lowerBound
        let end = range.upperBound
        while index < end && !matchesInteriorKeyword(bytes, at: index, end: end, firstByte: lowerASCII(bytes[index])) {
            index += 1
        }
        return index < end
    }

    @inline(__always)
    private static func matchesInteriorKeyword(
        _ bytes: UnsafeBufferPointer<UInt8>,
        at index: Int,
        end: Int,
        firstByte: UInt8
    ) -> Bool {
        switch firstByte {
        case 0x62:
            return matchesASCIILower(bytes, at: index, end: end, target: keywordBathroom)
        case 0x6C:
            return matchesASCIILower(bytes, at: index, end: end, target: keywordLobby)
                || matchesASCIILower(bytes, at: index, end: end, target: keywordLazienka)
        case 0x70:
            return matchesASCIILower(bytes, at: index, end: end, target: keywordPokoj)
        case 0x72:
            return matchesASCIILower(bytes, at: index, end: end, target: keywordRoom)
                || matchesASCIILower(bytes, at: index, end: end, target: keywordRecepcja)
                || matchesASCIILower(bytes, at: index, end: end, target: keywordRestauracja)
        case 0x77:
            return matchesASCIILower(bytes, at: index, end: end, target: keywordWnetrze)
        default:
            return false
        }
    }

    @inline(__always)
    private static func matchesASCIILower(
        _ bytes: UnsafeBufferPointer<UInt8>,
        at start: Int,
        end: Int,
        target: [UInt8]
    ) -> Bool {
        let length = target.count
        guard start + length <= end else { return false }
        var offset = 0
        while offset < length && lowerASCII(bytes[start + offset]) == target[offset] {
            offset += 1
        }
        return offset == length
    }

    @inline(__always)
    private static func lowerASCII(_ byte: UInt8) -> UInt8 {
        (byte >= 0x41 && byte <= 0x5A) ? (byte | 0x20) : byte
    }
}
