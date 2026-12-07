import SwiftUI

struct DiscoveryBannerView: View, Equatable {
    let post: Post
    let badgeLabel: String
    let badgeSymbol: String
    let badgeKind: EventSignalBadge
    let onTap: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var loadedImage: UIImage?
    @State private var loadedURL: URL?
    @State private var loadedKey: String?
    @State private var failedKey: String?
    @State private var blurredBackdrop: UIImage?
    @State private var blurredBackdropURL: URL?

    static let bannerHeight: CGFloat = 188
    private static let bannerMaxPixelSize = 1200
    private static let fadeDuration: Double = 0.14
    private static let cornerRadius: CGFloat = 14
    private static let wideAspectThreshold: CGFloat = 1.15
    private static let posterCornerRadius: CGFloat = 10
    private static let posterMaxWidth: CGFloat = 126
    private static let posterMaxHeight: CGFloat = 160
    private static let chevronSize: CGFloat = 28
    private static let overlayPadding: CGFloat = 14
    private static let contentSpacing: CGFloat = 5
    private static let posterTextGap: CGFloat = 12

    init(
        post: Post,
        badgeLabel: String,
        badgeSymbol: String,
        badgeKind: EventSignalBadge,
        onTap: @escaping () -> Void
    ) {
        self.post = post
        self.badgeLabel = badgeLabel
        self.badgeSymbol = badgeSymbol
        self.badgeKind = badgeKind
        self.onTap = onTap

        let primary = post.resolvedMediaURL ?? post.resolvedThumbURL
        let fallback = Self.resolveFallbackURL(for: post)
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
        lhs.post == rhs.post
            && lhs.badgeLabel == rhs.badgeLabel
            && lhs.badgeSymbol == rhs.badgeSymbol
            && lhs.badgeKind == rhs.badgeKind
    }

    private var primaryURL: URL? {
        post.resolvedMediaURL ?? post.resolvedThumbURL
    }

    private var fallbackURL: URL? {
        Self.resolveFallbackURL(for: post)
    }

    private var taskKey: String {
        Self.makeTaskKey(primary: primaryURL, fallback: fallbackURL)
    }

    private var shouldHide: Bool {
        (primaryURL == nil && fallbackURL == nil) || failedKey == taskKey
    }

    private var displayedMatch: (url: URL, image: UIImage)? {
        if loadedKey == taskKey, let loadedURL, let loadedImage {
            return (loadedURL, loadedImage)
        }
        return Self.cachedMatch(primary: primaryURL, fallback: fallbackURL)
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
        if !shouldHide {
            bannerButton
                .padding(.horizontal, Theme.Spacing.l)
                .padding(.vertical, Theme.Spacing.s)
                .task(id: taskKey) { await loadImages() }
        }
    }

    private var bannerButton: some View {
        let caption = metadataCaption
        return Button {
            Haptics.selection()
            onTap()
        } label: {
            bannerSurface(caption: caption)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText(caption: caption))
        .accessibilityAddTraits(.isButton)
    }

    private func bannerSurface(caption: String) -> some View {
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        return ZStack(alignment: .bottomLeading) {
            artworkLayer
            bottomOverlay(caption: caption)
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.bannerHeight)
        .clipShape(shape)
        .overlay(shape.stroke(
            Theme.Palette.Highlight.stroke(colorScheme, badge: badgeKind),
            lineWidth: Theme.Palette.Highlight.strokeWidth(colorScheme)
        ))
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
                .transition(.opacity)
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
                .overlay(alignment: .top) {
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

    private func bottomOverlay(caption: String) -> some View {
        HStack(alignment: .bottom, spacing: Self.posterTextGap) {
            textColumn(caption: caption)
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

    private func textColumn(caption: String) -> some View {
        VStack(alignment: .leading, spacing: Self.contentSpacing) {
            EventSignalBadgeView(
                badge: badgeKind,
                onInvertedSurface: true,
                labelOverride: badgeLabel,
                symbolOverride: badgeSymbol
            )
            Text(post.eventInfo.title)
                .font(.headline.weight(.bold))
                .foregroundStyle(Theme.Palette.Highlight.title)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            Text(caption)
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Theme.Palette.Highlight.secondary)
                .lineLimit(1)
        }
    }

    private var chevronBadge: some View {
        let style = Theme.Palette.signalBadge(badgeKind, scheme: colorScheme, onInvertedSurface: true)
        return Image(systemName: "chevron.right")
            .font(.caption.weight(.bold))
            .foregroundStyle(style.foreground)
            .frame(width: Self.chevronSize, height: Self.chevronSize)
            .background(style.fill, in: Circle())
            .background(Color.black.opacity(0.48), in: Circle())
            .overlay(Circle().stroke(style.stroke, lineWidth: 0.75))
            .accessibilityHidden(true)
    }

    private var metadataCaption: String {
        let dateText = DiscoveryDateLabel.format(post: post)
        guard let venue = resolvedVenue else { return dateText }
        return "\(dateText) · \(venue)"
    }

    private var resolvedVenue: String? {
        let raw = post.clubNight?.venue ?? (post.isRun ? post.runCity : post.eventInfo.venue)
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    private func accessibilityText(caption: String) -> String {
        [badgeLabel, post.eventInfo.title, caption].joined(separator: ", ")
    }

    private func loadImages() async {
        let key = taskKey
        if let primaryURL, await loadCandidate(primaryURL, key: key) { return }
        guard !Task.isCancelled else { return }
        if let fallbackURL, await loadCandidate(fallbackURL, key: key) { return }
        guard !Task.isCancelled else { return }
        markFailed(key: key)
    }

    private func loadCandidate(_ url: URL, key: String) async -> Bool {
        if loadedKey == key, loadedURL == url, let current = loadedImage {
            await ensureBlurredBackdropIfNeeded(for: current, url: url, key: key)
            return true
        }
        if let hit = RemoteImageStore.shared.cached(url, maxPixelSize: Self.bannerMaxPixelSize) {
            applyImmediate(hit, url: url, key: key)
            await ensureBlurredBackdropIfNeeded(for: hit, url: url, key: key)
            return true
        }
        guard let fetched = await RemoteImageStore.shared.load(url, maxPixelSize: Self.bannerMaxPixelSize) else {
            return false
        }
        guard !Task.isCancelled else { return true }
        let blur = await loadBackdropIfPortrait(fetched, url: url)
        guard !Task.isCancelled else { return true }
        applyLoaded(fetched, url: url, key: key, backdrop: blur)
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

    private func applyImmediate(_ image: UIImage, url: URL, key: String) {
        guard failedKey != nil || loadedKey != key || loadedURL != url || loadedImage !== image else {
            return
        }
        failedKey = nil
        loadedKey = key
        loadedURL = url
        loadedImage = image
    }

    private func applyLoaded(_ image: UIImage, url: URL, key: String, backdrop: UIImage?) {
        withAnimation(.easeInOut(duration: Self.fadeDuration)) {
            failedKey = nil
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

    private func markFailed(key: String) {
        guard failedKey != key || loadedKey != nil || loadedURL != nil || loadedImage != nil else {
            return
        }
        loadedKey = nil
        loadedURL = nil
        loadedImage = nil
        blurredBackdropURL = nil
        blurredBackdrop = nil
        failedKey = key
    }

    private static func resolveFallbackURL(for post: Post) -> URL? {
        guard let media = post.resolvedMediaURL, let thumb = post.resolvedThumbURL, media != thumb else {
            return nil
        }
        return thumb
    }

    private static func makeTaskKey(primary: URL?, fallback: URL?) -> String {
        "\(primary?.absoluteString ?? "")|\(fallback?.absoluteString ?? "")"
    }

    private static func cachedMatch(primary: URL?, fallback: URL?) -> (url: URL, image: UIImage)? {
        if let primary, let hit = RemoteImageStore.shared.cached(primary, maxPixelSize: bannerMaxPixelSize) {
            return (primary, hit)
        }
        if let fallback, let hit = RemoteImageStore.shared.cached(fallback, maxPixelSize: bannerMaxPixelSize) {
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
