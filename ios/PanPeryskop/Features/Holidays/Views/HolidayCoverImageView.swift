import SwiftUI

struct HolidayCoverImageView: View, Equatable {
    let candidates: [URL]
    var bundledAssetName: String? = nil
    var maxPixelSize: Int = 450
    var cornerRadius: CGFloat = 0

    @State private var candidateIndex = 0
    @State private var allFailed = false
    @State private var preparedBundledImage: UIImage?
    @State private var preparedAssetName: String?
    @State private var bundledLoadFinished: Bool

    init(
        candidates: [URL],
        bundledAssetName: String? = nil,
        maxPixelSize: Int = 450,
        cornerRadius: CGFloat = 0
    ) {
        self.candidates = candidates
        self.bundledAssetName = bundledAssetName
        self.maxPixelSize = maxPixelSize
        self.cornerRadius = cornerRadius

        let cachedImage = BundledCountryArtworkCache.cached(named: bundledAssetName)
        let hasPendingBundled = bundledAssetName.map { !$0.isEmpty && cachedImage == nil && !BundledCountryArtworkCache.isKnownMissing($0) } ?? false
        _preparedBundledImage = State(initialValue: cachedImage)
        _preparedAssetName = State(initialValue: cachedImage == nil ? nil : bundledAssetName)
        _bundledLoadFinished = State(initialValue: !hasPendingBundled)
    }

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.candidates == rhs.candidates
            && lhs.bundledAssetName == rhs.bundledAssetName
            && lhs.maxPixelSize == rhs.maxPixelSize
            && lhs.cornerRadius == rhs.cornerRadius
    }

    private var resolvedBundledImage: UIImage? {
        if let hit = BundledCountryArtworkCache.cached(named: bundledAssetName) {
            return hit
        }
        guard preparedAssetName == bundledAssetName else { return nil }
        return preparedBundledImage
    }

    private var hasPendingBundledLoad: Bool {
        guard let name = bundledAssetName, !name.isEmpty else { return false }
        if resolvedBundledImage != nil { return false }
        if BundledCountryArtworkCache.isKnownMissing(name) { return false }
        return !bundledLoadFinished || preparedAssetName != name
    }

    private var currentURL: URL? {
        guard !allFailed, candidateIndex < candidates.count else { return nil }
        return candidates[candidateIndex]
    }

    var body: some View {
        clippedContent
            .task(id: bundledAssetName) { await loadBundledArtworkIfNeeded() }
            .onChange(of: candidates) { _, _ in
                candidateIndex = 0
                allFailed = false
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var clippedContent: some View {
        if cornerRadius > 0 {
            imageLayer
                .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        } else {
            imageLayer
        }
    }

    @ViewBuilder
    private var imageLayer: some View {
        if let bundledImage = resolvedBundledImage {
            bundledImageLayer(bundledImage)
        } else if hasPendingBundledLoad {
            Color(.tertiarySystemFill)
        } else {
            remoteImageLayer
        }
    }

    private func bundledImageLayer(_ image: UIImage) -> some View {
        Rectangle()
            .fill(.clear)
            .overlay(alignment: .center) {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            }
    }

    private var remoteImageLayer: some View {
        RemoteImage(
            url: currentURL,
            alignment: .center,
            maxPixelSize: maxPixelSize,
            clipsToBounds: false,
            onFailure: advanceCandidate
        ) {
            placeholderView
        }
    }

    @ViewBuilder
    private var placeholderView: some View {
        if allFailed || currentURL == nil {
            fallbackGradient
        } else {
            Color(.tertiarySystemFill)
        }
    }

    private var fallbackGradient: some View {
        LinearGradient(
            colors: [
                Color(red: 0.16, green: 0.24, blue: 0.34),
                Color(red: 0.10, green: 0.14, blue: 0.22),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    private func loadBundledArtworkIfNeeded() async {
        guard let name = bundledAssetName, !name.isEmpty else {
            preparedBundledImage = nil
            preparedAssetName = nil
            bundledLoadFinished = true
            return
        }
        if let hit = BundledCountryArtworkCache.cached(named: name) {
            preparedBundledImage = hit
            preparedAssetName = name
            bundledLoadFinished = true
            return
        }
        if BundledCountryArtworkCache.isKnownMissing(name) {
            preparedBundledImage = nil
            preparedAssetName = name
            bundledLoadFinished = true
            return
        }
        let decoded = await BundledCountryArtworkCache.load(named: name)
        guard !Task.isCancelled else { return }
        preparedBundledImage = decoded
        preparedAssetName = name
        bundledLoadFinished = true
    }

    private func advanceCandidate() {
        let nextIndex = candidateIndex + 1
        if nextIndex < candidates.count {
            candidateIndex = nextIndex
        } else {
            allFailed = true
        }
    }
}

@MainActor
private enum BundledCountryArtworkCache {
    private static var decoded: [String: UIImage] = [:]
    private static var missing: Set<String> = []
    private static var inFlight: [String: Task<UIImage?, Never>] = [:]

    static func cached(named name: String?) -> UIImage? {
        guard let name, !name.isEmpty else { return nil }
        return decoded[name]
    }

    static func isKnownMissing(_ name: String) -> Bool {
        missing.contains(name)
    }

    static func load(named name: String) async -> UIImage? {
        if let hit = decoded[name] { return hit }
        if missing.contains(name) { return nil }
        let task = existingOrNewTask(for: name)
        let result = await task.value
        inFlight[name] = nil
        if let result {
            decoded[name] = result
        } else {
            missing.insert(name)
        }
        return result
    }

    private static func existingOrNewTask(for name: String) -> Task<UIImage?, Never> {
        if let existing = inFlight[name] { return existing }
        let task = Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let raw = HolidayArtworkCatalog.bundledImage(forAssetName: name) else { return nil }
            return await raw.byPreparingForDisplay() ?? raw
        }
        inFlight[name] = task
        return task
    }
}
