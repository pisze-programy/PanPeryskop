import Foundation

enum HighlightDistributor: Sendable {
    private static let minimumStandardGap = 3
    private static let minimumIndexDistance = minimumStandardGap + 1
    private static let largeSectionThreshold = 10
    private static let smallSectionCap = 1
    private static let largeSectionCap = 2
    private static let viewportRowCount = 4
    private static let viewportCap = 1
    private static let minimumRowsForAnyHighlight = 3
    private static let maxShareDivisor = 5
    private static let midFeedTargetCumulativeRows = 8
    private static let midFeedFallbackMinimumRows = 6
    private static let midFeedFallbackIndex = 1

    private struct Candidate: Sendable {
        let id: String
        let sectionIndex: Int
        let globalIndex: Int
        let tier: Int
        let rankScore: Double
        let sourcesCount: Int
    }

    private struct SelectionState {
        var selectedIDs: Set<String> = []
        var selectedGlobalIndices: [Int] = []
        var sectionCounts: [Int: Int] = [:]
        var viewportCount = 0
    }

    static func highlightedIDs(
        for sections: [(day: String, posts: [Post])],
        preserving existingIDs: Set<String> = [],
        frozenPostIDs: Set<String> = []
    ) -> Set<String> {
        let sectionSizes = sections.map(\.posts.count)
        let totalRows = sectionSizes.reduce(0, +)
        let maxTotal = totalHighlightCap(for: totalRows)
        var state = seededState(from: sections, preserving: existingIDs, frozenPostIDs: frozenPostIDs)
        guard maxTotal > state.selectedIDs.count else { return state.selectedIDs }

        let candidates = collectCandidates(from: sections, skipping: frozenPostIDs).sorted(by: compareCandidates)
        for candidate in candidates {
            tryAccept(candidate, sectionSizes: sectionSizes, maxTotal: maxTotal, state: &state)
        }
        return state.selectedIDs
    }

    static func midFeedShelfInsertionDayIndex(for sections: [(day: String, count: Int)]) -> Int? {
        guard !sections.isEmpty else { return nil }
        var cumulative = 0
        let hitIndex = sections.indices.first { index in
            cumulative += max(0, sections[index].count)
            return cumulative >= midFeedTargetCumulativeRows
        }
        if let hitIndex { return hitIndex }
        if cumulative >= midFeedFallbackMinimumRows && sections.count >= 2 {
            return midFeedFallbackIndex
        }
        return nil
    }

    private static func totalHighlightCap(for totalRows: Int) -> Int {
        guard totalRows >= minimumRowsForAnyHighlight else { return 0 }
        return max(1, totalRows / maxShareDivisor)
    }

    private static func sectionCap(for size: Int) -> Int {
        size >= largeSectionThreshold ? largeSectionCap : smallSectionCap
    }

    private static func seededState(
        from sections: [(day: String, posts: [Post])],
        preserving existingIDs: Set<String>,
        frozenPostIDs: Set<String>
    ) -> SelectionState {
        guard !existingIDs.isEmpty, !frozenPostIDs.isEmpty else { return SelectionState() }
        var state = SelectionState()
        var globalOffset = 0
        for (sectionIndex, section) in sections.enumerated() {
            seedSection(
                posts: section.posts,
                sectionIndex: sectionIndex,
                globalOffset: globalOffset,
                existingIDs: existingIDs,
                frozenPostIDs: frozenPostIDs,
                state: &state
            )
            globalOffset += section.posts.count
        }
        return state
    }

    private static func seedSection(
        posts: [Post],
        sectionIndex: Int,
        globalOffset: Int,
        existingIDs: Set<String>,
        frozenPostIDs: Set<String>,
        state: inout SelectionState
    ) {
        for (localIndex, post) in posts.enumerated() {
            recordPreservedHighlight(
                postId: post.id,
                sectionIndex: sectionIndex,
                globalIndex: globalOffset + localIndex,
                existingIDs: existingIDs,
                frozenPostIDs: frozenPostIDs,
                state: &state
            )
        }
    }

    private static func recordPreservedHighlight(
        postId: String,
        sectionIndex: Int,
        globalIndex: Int,
        existingIDs: Set<String>,
        frozenPostIDs: Set<String>,
        state: inout SelectionState
    ) {
        guard frozenPostIDs.contains(postId), existingIDs.contains(postId) else { return }
        guard state.selectedIDs.insert(postId).inserted else { return }
        state.selectedGlobalIndices.append(globalIndex)
        state.sectionCounts[sectionIndex, default: 0] += 1
        if globalIndex < viewportRowCount {
            state.viewportCount += 1
        }
    }

    private static func collectCandidates(
        from sections: [(day: String, posts: [Post])],
        skipping frozenPostIDs: Set<String>
    ) -> [Candidate] {
        var candidates: [Candidate] = []
        var globalOffset = 0
        for (sectionIndex, section) in sections.enumerated() {
            appendCandidates(
                from: section.posts,
                sectionIndex: sectionIndex,
                globalOffset: globalOffset,
                skipping: frozenPostIDs,
                into: &candidates
            )
            globalOffset += section.posts.count
        }
        return candidates
    }

    private static func appendCandidates(
        from posts: [Post],
        sectionIndex: Int,
        globalOffset: Int,
        skipping frozenPostIDs: Set<String>,
        into candidates: inout [Candidate]
    ) {
        for (localIndex, post) in posts.enumerated() {
            appendIfEligible(
                post,
                sectionIndex: sectionIndex,
                globalIndex: globalOffset + localIndex,
                skipping: frozenPostIDs,
                into: &candidates
            )
        }
    }

    private static func appendIfEligible(
        _ post: Post,
        sectionIndex: Int,
        globalIndex: Int,
        skipping frozenPostIDs: Set<String>,
        into candidates: inout [Candidate]
    ) {
        guard !frozenPostIDs.contains(post.id) else { return }
        guard let candidate = makeCandidate(post, sectionIndex: sectionIndex, globalIndex: globalIndex) else { return }
        candidates.append(candidate)
    }

    private static func makeCandidate(_ post: Post, sectionIndex: Int, globalIndex: Int) -> Candidate? {
        guard post.is_sold_out != true, !EventSignalBadge.isCinemaSource(post.source) else { return nil }
        let badge = post.primarySignalBadge
        let score = finiteRankScore(post.rankScore)
        guard let tier = eligibilityTier(badge: badge, rankScore: score) else { return nil }
        return Candidate(
            id: post.id,
            sectionIndex: sectionIndex,
            globalIndex: globalIndex,
            tier: tier,
            rankScore: score,
            sourcesCount: max(1, post.sourcesCount ?? 1)
        )
    }

    private static func eligibilityTier(badge: EventSignalBadge?, rankScore: Double) -> Int? {
        if badge == .popular { return 2 }
        if badge == .featured { return 1 }
        if rankScore >= EventSignalBadge.featuredRankThreshold { return 0 }
        return nil
    }

    private static func finiteRankScore(_ value: Double?) -> Double {
        guard let value, value.isFinite else { return 0 }
        return value
    }

    private static func compareCandidates(_ lhs: Candidate, _ rhs: Candidate) -> Bool {
        if lhs.tier != rhs.tier { return lhs.tier > rhs.tier }
        if lhs.rankScore != rhs.rankScore { return lhs.rankScore > rhs.rankScore }
        if lhs.sourcesCount != rhs.sourcesCount { return lhs.sourcesCount > rhs.sourcesCount }
        return lhs.globalIndex < rhs.globalIndex
    }

    private static func tryAccept(
        _ candidate: Candidate,
        sectionSizes: [Int],
        maxTotal: Int,
        state: inout SelectionState
    ) {
        guard state.selectedIDs.count < maxTotal else { return }
        guard !state.selectedIDs.contains(candidate.id) else { return }
        let usedInSection = state.sectionCounts[candidate.sectionIndex, default: 0]
        guard usedInSection < sectionCap(for: sectionSizes[candidate.sectionIndex]) else { return }
        guard fitsViewport(candidate.globalIndex, usedViewport: state.viewportCount) else { return }
        guard respectsGlobalGap(candidate.globalIndex, existing: state.selectedGlobalIndices) else { return }

        state.selectedIDs.insert(candidate.id)
        state.selectedGlobalIndices.append(candidate.globalIndex)
        state.sectionCounts[candidate.sectionIndex] = usedInSection + 1
        if candidate.globalIndex < viewportRowCount {
            state.viewportCount += 1
        }
    }

    private static func fitsViewport(_ globalIndex: Int, usedViewport: Int) -> Bool {
        globalIndex >= viewportRowCount || usedViewport < viewportCap
    }

    private static func respectsGlobalGap(_ globalIndex: Int, existing: [Int]) -> Bool {
        existing.allSatisfy { abs($0 - globalIndex) >= minimumIndexDistance }
    }
}
