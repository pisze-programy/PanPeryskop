import SwiftUI

struct DiscoveryBannerView: View {
    let post: Post
    let badgeLabel: String
    let badgeSymbol: String
    let badgeKind: EventSignalBadge
    let onTap: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var loadedImage: UIImage?
    @State private var loadedKey: String?
    @State private var failedKey: String?

    static let bannerHeight: CGFloat = 188
    private static let cornerRadius: CGFloat = 14
    private static let wideAspectThreshold: CGFloat = 1.15
    private static let posterCornerRadius: CGFloat = 10
    private static let posterMaxWidth: CGFloat = 126
    private static let posterMaxHeight: CGFloat = 160
    private static let posterBlurRadius: CGFloat = 20
    private static let posterBlurScale: CGFloat = 1.14
    private static let chevronSize: CGFloat = 28
    private static let overlayPadding: CGFloat = 14
    private static let contentSpacing: CGFloat = 5
    private static let posterTextGap: CGFloat = 12

    private var primaryURL: URL? {
        post.resolvedMediaURL ?? post.resolvedThumbURL
    }

    private var fallbackURL: URL? {
        guard let media = post.resolvedMediaURL, let thumb = post.resolvedThumbURL, media != thumb else {
            return nil
        }
        return thumb
    }

    private var taskKey: String {
        "\(primaryURL?.absoluteString ?? "")|\(fallbackURL?.absoluteString ?? "")"
    }

    private var shouldHide: Bool {
        (primaryURL == nil && fallbackURL == nil) || failedKey == taskKey
    }

    private var displayedImage: UIImage? {
        if loadedKey == taskKey { return loadedImage }
        if let primaryURL, let hit = RemoteImageStore.shared.cached(primaryURL) { return hit }
        if let fallbackURL, let hit = RemoteImageStore.shared.cached(fallbackURL) { return hit }
        return nil
    }

    private var usesPortraitInset: Bool {
        guard let image = displayedImage, image.size.height > 0 else { return false }
        return (image.size.width / image.size.height) < Self.wideAspectThreshold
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
        .shadow(
            color: Theme.Palette.Highlight.shadow(colorScheme),
            radius: Theme.Palette.Highlight.shadowRadius,
            y: Theme.Palette.Highlight.shadowY
        )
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
                .clipped()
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
            Rectangle()
                .fill(.clear)
                .overlay {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .scaleEffect(Self.posterBlurScale)
                        .blur(radius: Self.posterBlurRadius)
                }
                .clipped()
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
            .shadow(color: .black.opacity(0.35), radius: 8, y: 3)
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
        if let primaryURL, let hit = RemoteImageStore.shared.cached(primaryURL) {
            applyImmediate(hit, key: key)
            return
        }
        if let primaryURL, let fetched = await RemoteImageStore.shared.load(primaryURL) {
            guard !Task.isCancelled else { return }
            applyLoaded(fetched, key: key)
            return
        }
        guard !Task.isCancelled else { return }
        await loadFallbackIfAvailable(key: key)
    }

    private func loadFallbackIfAvailable(key: String) async {
        guard let fallbackURL else {
            markFailed(key: key)
            return
        }
        if let hit = RemoteImageStore.shared.cached(fallbackURL) {
            applyImmediate(hit, key: key)
            return
        }
        let fetched = await RemoteImageStore.shared.load(fallbackURL)
        guard !Task.isCancelled else { return }
        guard let fetched else {
            markFailed(key: key)
            return
        }
        applyLoaded(fetched, key: key)
    }

    private func applyImmediate(_ image: UIImage, key: String) {
        failedKey = nil
        loadedKey = key
        loadedImage = image
    }

    private func applyLoaded(_ image: UIImage, key: String) {
        withAnimation(.easeInOut(duration: 0.25)) {
            failedKey = nil
            loadedKey = key
            loadedImage = image
        }
    }

    private func markFailed(key: String) {
        loadedKey = nil
        loadedImage = nil
        failedKey = key
    }
}
