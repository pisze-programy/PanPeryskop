import SwiftUI

struct HolidayHeroBannerView: View, Equatable {
    let banner: HolidayHeroBanner
    let onTap: () -> Void

    static let bannerHeight: CGFloat = 188
    private static let maxPixelSize = 900
    private static let fadeDuration: Double = 0.14
    private static let cornerRadius: CGFloat = 14
    private static let wideAspectThreshold: CGFloat = 1.15
    private static let posterCornerRadius: CGFloat = 10
    private static let posterMaxWidth: CGFloat = 126
    private static let posterMaxHeight: CGFloat = 160
    private static let overlayPadding: CGFloat = 14
    private static let posterTextGap: CGFloat = 12
    private static let chevronSize: CGFloat = 28

    @Environment(\.colorScheme) private var colorScheme
    @State private var loadedImage: UIImage?
    @State private var loadedURL: URL?
    @State private var loadedKey: String?
    @State private var blurredBackdrop: UIImage?
    @State private var blurredBackdropURL: URL?
    @State private var shouldAnimateArtwork = false

    init(banner: HolidayHeroBanner, onTap: @escaping () -> Void) {
        self.banner = banner
        self.onTap = onTap

        let primary = banner.heroImageURL
        let fallback = banner.fallbackImageURL == primary ? nil : banner.fallbackImageURL
        let key = Self.makeTaskKey(primary: primary, fallback: fallback)
        let initial = Self.cachedMatch(primary: primary, fallback: fallback)
        let initialBlur = Self.initialBlurredBackdrop(for: initial)

        _loadedImage = State(initialValue: initial?.image)
        _loadedURL = State(initialValue: initial?.url)
        _loadedKey = State(initialValue: initial == nil ? nil : key)
        _blurredBackdrop = State(initialValue: initialBlur)
        _blurredBackdropURL = State(initialValue: initialBlur == nil ? nil : initial?.url)
    }

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.banner == rhs.banner
    }

    private var fallbackURL: URL? {
        banner.fallbackImageURL == banner.heroImageURL ? nil : banner.fallbackImageURL
    }

    private var taskKey: String {
        Self.makeTaskKey(primary: banner.heroImageURL, fallback: fallbackURL)
    }

    private var displayedMatch: (url: URL, image: UIImage)? {
        if loadedKey == taskKey, let loadedURL, let loadedImage {
            return (loadedURL, loadedImage)
        }
        return Self.cachedMatch(primary: banner.heroImageURL, fallback: fallbackURL)
    }

    private var displayedImage: UIImage? {
        displayedMatch?.image
    }

    private var displayedBlurredBackdrop: UIImage? {
        guard let url = displayedMatch?.url else { return nil }
        if blurredBackdropURL == url { return blurredBackdrop }
        return RemoteImageStore.shared.cachedBlurredBackdrop(for: url)
    }

    private var usesPortraitInset: Bool {
        guard let image = displayedImage else { return false }
        return Self.isPortraitAspect(image)
    }

    var body: some View {
        bannerButton
            .padding(.horizontal, Theme.Spacing.l)
            .padding(.vertical, Theme.Spacing.s)
            .task(id: taskKey) { await loadImages() }
    }

    private var bannerButton: some View {
        Button {
            Haptics.selection()
            onTap()
        } label: {
            bannerSurface
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(banner.badgeText), \(banner.title), \(banner.subtitle), \(banner.priceText)")
        .accessibilityAddTraits(.isButton)
    }

    private var bannerSurface: some View {
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            artworkLayer
            bottomOverlay
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.bannerHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.white.opacity(colorScheme == .dark ? 0.22 : 0.14), lineWidth: 0.75))
        .background {
            shape
                .fill(Color.black)
                .shadow(
                    color: Theme.Palette.Highlight.shadow(colorScheme),
                    radius: Theme.Palette.Highlight.shadowRadius,
                    y: Theme.Palette.Highlight.shadowY
                )
        }
        .contentShape(shape)
    }

    @ViewBuilder
    private var artworkLayer: some View {
        if let image = displayedImage {
            framedArtwork(for: image)
                .transition(shouldAnimateArtwork ? .opacity : .identity)
        } else {
            loadingBackdrop
        }
    }

    @ViewBuilder
    private func framedArtwork(for image: UIImage) -> some View {
        if usesPortraitInset {
            portraitInsetArtwork(for: image)
        } else {
            wideArtwork(for: image)
        }
    }

    private func wideArtwork(for image: UIImage) -> some View {
        ZStack {
            Rectangle()
                .fill(.clear)
                .overlay(alignment: .center) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                }
            wideScrim
        }
        .accessibilityHidden(true)
    }

    private var wideScrim: some View {
        LinearGradient(
            stops: [
                .init(color: .black.opacity(0.0), location: 0.0),
                .init(color: .black.opacity(0.18), location: 0.30),
                .init(color: .black.opacity(0.62), location: 0.68),
                .init(color: .black.opacity(0.88), location: 1.0),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
    }

    private func portraitInsetArtwork(for image: UIImage) -> some View {
        ZStack {
            portraitBackdropLayer
            Color.black.opacity(0.46)
            portraitScrim
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                posterInset(for: image)
            }
            .padding(.trailing, Self.overlayPadding)
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var portraitBackdropLayer: some View {
        if let backdrop = displayedBlurredBackdrop {
            Rectangle()
                .fill(.clear)
                .overlay {
                    Image(uiImage: backdrop)
                        .resizable()
                        .scaledToFill()
                }
        } else {
            loadingBackdrop
        }
    }

    private var portraitScrim: some View {
        LinearGradient(
            stops: [
                .init(color: .black.opacity(0.45), location: 0.0),
                .init(color: .black.opacity(0.20), location: 0.58),
                .init(color: .black.opacity(0.08), location: 1.0),
            ],
            startPoint: .leading,
            endPoint: .trailing
        )
        .overlay {
            LinearGradient(
                stops: [
                    .init(color: .black.opacity(0.0), location: 0.0),
                    .init(color: .black.opacity(0.55), location: 0.72),
                    .init(color: .black.opacity(0.82), location: 1.0),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        }
    }

    private func posterInset(for image: UIImage) -> some View {
        let insetShape = RoundedRectangle(cornerRadius: Self.posterCornerRadius, style: .continuous)
        return Image(uiImage: image)
            .resizable()
            .aspectRatio(contentMode: .fit)
            .frame(maxWidth: Self.posterMaxWidth, maxHeight: Self.posterMaxHeight)
            .clipShape(insetShape)
            .overlay(insetShape.stroke(Color.white.opacity(0.22), lineWidth: 0.5))
    }

    private var loadingBackdrop: some View {
        LinearGradient(
            colors: Theme.Palette.Highlight.backgroundColors(colorScheme),
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .accessibilityHidden(true)
    }

    private var bottomOverlay: some View {
        HStack(alignment: .bottom, spacing: Self.posterTextGap) {
            textColumn
            Spacer(minLength: 0)
            wideChevron
        }
        .padding(.leading, Self.overlayPadding)
        .padding(.trailing, trailingOverlayPadding)
        .padding(.bottom, Self.overlayPadding)
        .overlay(alignment: .bottomTrailing) {
            portraitChevronOverlay
        }
    }

    private var trailingOverlayPadding: CGFloat {
        usesPortraitInset ? Self.posterMaxWidth + Self.overlayPadding + Self.posterTextGap : Self.overlayPadding
    }

    @ViewBuilder
    private var wideChevron: some View {
        if !usesPortraitInset {
            chevronBadge
        }
    }

    @ViewBuilder
    private var portraitChevronOverlay: some View {
        if usesPortraitInset {
            chevronBadge
                .padding(Self.overlayPadding)
        }
    }

    private var textColumn: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(banner.badgeText)
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color(red: 1.0, green: 0.76, blue: 0.30))
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Color(red: 1.0, green: 0.66, blue: 0.14).opacity(0.22), in: Capsule())
            Text(banner.title)
                .font(.headline.weight(.bold))
                .foregroundStyle(Theme.Palette.Highlight.title)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            Text("\(banner.subtitle) · od \(banner.priceText)")
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Theme.Palette.Highlight.secondary)
                .lineLimit(1)
        }
    }

    private var chevronBadge: some View {
        Image(systemName: "chevron.right")
            .font(.caption.weight(.bold))
            .foregroundStyle(Color(red: 1.0, green: 0.76, blue: 0.30))
            .frame(width: Self.chevronSize, height: Self.chevronSize)
            .background(Color.black.opacity(0.50), in: Circle())
            .overlay(Circle().stroke(Color(red: 1.0, green: 0.74, blue: 0.28).opacity(0.45), lineWidth: 0.75))
            .accessibilityHidden(true)
    }

    private func loadImages() async {
        let key = taskKey
        if await loadCandidate(banner.heroImageURL, key: key) { return }
        guard !Task.isCancelled else { return }
        if let fallbackURL, await loadCandidate(fallbackURL, key: key) { return }
        guard !Task.isCancelled else { return }
        clearStaleArtwork(for: key)
    }

    private func loadCandidate(_ url: URL, key: String) async -> Bool {
        if loadedKey == key, loadedURL == url, let current = loadedImage {
            await ensureBlurredBackdropIfNeeded(for: current, url: url, key: key)
            return true
        }
        if let hit = RemoteImageStore.shared.cached(url, maxPixelSize: Self.maxPixelSize) {
            let cachedBlur = Self.isPortraitAspect(hit) ? RemoteImageStore.shared.cachedBlurredBackdrop(for: url) : nil
            applyImmediate(hit, url: url, key: key, backdrop: cachedBlur)
            await ensureBlurredBackdropIfNeeded(for: hit, url: url, key: key)
            return true
        }
        guard let result = await RemoteImageStore.shared.loadWithOrigin(url, maxPixelSize: Self.maxPixelSize) else {
            return false
        }
        guard !Task.isCancelled else { return true }
        let blur = await loadBackdropIfPortrait(result.image, url: url)
        guard !Task.isCancelled else { return true }
        if result.origin == .network {
            applyLoaded(result.image, url: url, key: key, backdrop: blur)
        } else {
            applyImmediate(result.image, url: url, key: key, backdrop: blur)
        }
        return true
    }

    private func ensureBlurredBackdropIfNeeded(for image: UIImage, url: URL, key: String) async {
        guard Self.isPortraitAspect(image) else {
            applyBlurredBackdrop(nil, url: nil)
            return
        }
        if blurredBackdropURL == url, blurredBackdrop != nil { return }
        if let hit = RemoteImageStore.shared.cachedBlurredBackdrop(for: url) {
            applyBlurredBackdrop(hit, url: url)
            return
        }
        let rendered = await RemoteImageStore.shared.blurredBackdrop(for: url, sourceImage: image)
        guard !Task.isCancelled, loadedKey == key, loadedURL == url else { return }
        applyBlurredBackdrop(rendered, url: url)
    }

    private func loadBackdropIfPortrait(_ image: UIImage, url: URL) async -> UIImage? {
        guard Self.isPortraitAspect(image) else { return nil }
        return await RemoteImageStore.shared.blurredBackdrop(for: url, sourceImage: image)
    }

    private func applyImmediate(_ image: UIImage, url: URL, key: String, backdrop: UIImage?) {
        if shouldAnimateArtwork {
            shouldAnimateArtwork = false
        }
        let targetBlurURL = backdrop == nil ? nil : url
        guard loadedKey != key || loadedURL != url || loadedImage !== image || blurredBackdropURL != targetBlurURL || blurredBackdrop !== backdrop else {
            return
        }
        loadedKey = key
        loadedURL = url
        loadedImage = image
        blurredBackdropURL = targetBlurURL
        blurredBackdrop = backdrop
    }

    private func applyLoaded(_ image: UIImage, url: URL, key: String, backdrop: UIImage?) {
        shouldAnimateArtwork = true
        withAnimation(.easeInOut(duration: Self.fadeDuration)) {
            loadedKey = key
            loadedURL = url
            loadedImage = image
            blurredBackdropURL = backdrop == nil ? nil : url
            blurredBackdrop = backdrop
        }
    }

    private func applyBlurredBackdrop(_ image: UIImage?, url: URL?) {
        guard blurredBackdropURL != url || blurredBackdrop !== image else { return }
        blurredBackdropURL = url
        blurredBackdrop = image
    }

    private func clearStaleArtwork(for key: String) {
        guard loadedKey != key || loadedImage != nil else { return }
        shouldAnimateArtwork = false
        loadedKey = nil
        loadedURL = nil
        loadedImage = nil
        blurredBackdropURL = nil
        blurredBackdrop = nil
    }

    private static func makeTaskKey(primary: URL, fallback: URL?) -> String {
        "\(primary.absoluteString)|\(fallback?.absoluteString ?? "")"
    }

    private static func cachedMatch(primary: URL, fallback: URL?) -> (url: URL, image: UIImage)? {
        if let hit = RemoteImageStore.shared.cached(primary, maxPixelSize: maxPixelSize) {
            return (primary, hit)
        }
        if let fallback, let hit = RemoteImageStore.shared.cached(fallback, maxPixelSize: maxPixelSize) {
            return (fallback, hit)
        }
        return nil
    }

    private static func initialBlurredBackdrop(for match: (url: URL, image: UIImage)?) -> UIImage? {
        guard let match, isPortraitAspect(match.image) else { return nil }
        return RemoteImageStore.shared.cachedBlurredBackdrop(for: match.url)
    }

    private static func isPortraitAspect(_ image: UIImage) -> Bool {
        guard image.size.height > 0 else { return false }
        return (image.size.width / image.size.height) < wideAspectThreshold
    }
}
