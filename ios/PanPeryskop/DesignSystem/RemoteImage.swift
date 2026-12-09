import SwiftUI

struct RemoteImage<Placeholder: View>: View {
    let url: URL?
    let fadesIn: Bool
    let alignment: Alignment
    let maxPixelSize: Int?
    let clipsToBounds: Bool
    let onFailure: (() -> Void)?
    let placeholder: Placeholder

    private static var fadeDuration: Double { 0.14 }

    @State private var image: UIImage?
    @State private var loadedURL: URL?
    @State private var loadedMaxPixelSize: Int?

    init(
        url: URL?,
        fadesIn: Bool = true,
        alignment: Alignment = .center,
        maxPixelSize: Int? = nil,
        clipsToBounds: Bool = true,
        onFailure: (() -> Void)? = nil,
        @ViewBuilder placeholder: () -> Placeholder
    ) {
        self.url = url
        self.fadesIn = fadesIn
        self.alignment = alignment
        self.maxPixelSize = maxPixelSize
        self.clipsToBounds = clipsToBounds
        self.onFailure = onFailure
        self.placeholder = placeholder()

        let initialHit = url.flatMap { RemoteImageStore.shared.cached($0, maxPixelSize: maxPixelSize) }
        _image = State(initialValue: initialHit)
        _loadedURL = State(initialValue: initialHit == nil ? nil : url)
        _loadedMaxPixelSize = State(initialValue: initialHit == nil ? nil : maxPixelSize)
    }

    var body: some View {
        baseFrame
            .task(id: LoadKey(url: url, maxPixelSize: maxPixelSize)) { await loadImage() }
    }

    @ViewBuilder
    private var baseFrame: some View {
        let frame = Rectangle()
            .fill(.clear)
            .overlay(alignment: alignment) { content }
        if clipsToBounds {
            frame.clipped()
        } else {
            frame
        }
    }

    @ViewBuilder
    private var content: some View {
        if let displayedImage {
            Image(uiImage: displayedImage)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .transition(insertionTransition)
        } else {
            placeholder
                .transition(.identity)
        }
    }

    private var insertionTransition: AnyTransition {
        fadesIn ? .asymmetric(insertion: .opacity, removal: .identity) : .identity
    }

    private var displayedImage: UIImage? {
        guard let url else { return nil }
        if loadedURL == url && loadedMaxPixelSize == maxPixelSize { return image }
        return RemoteImageStore.shared.cached(url, maxPixelSize: maxPixelSize)
    }

    static func shouldMarkFailed(for loaded: UIImage?) -> Bool {
        loaded == nil
    }

    private func loadImage() async {
        guard let url else {
            resetState()
            return
        }
        if loadedURL == url && loadedMaxPixelSize == maxPixelSize, image != nil {
            return
        }
        if let hit = RemoteImageStore.shared.cached(url, maxPixelSize: maxPixelSize) {
            applyImmediate(hit, for: url)
            return
        }
        resetState()
        let loaded = await RemoteImageStore.shared.load(url, maxPixelSize: maxPixelSize)
        guard !Task.isCancelled else { return }
        if Self.shouldMarkFailed(for: loaded) {
            markFailed(for: url)
            return
        }
        applyLoaded(loaded, for: url)
    }

    private func markFailed(for url: URL) {
        applyImmediate(nil, for: url)
        onFailure?()
    }

    private func resetState() {
        guard loadedURL != nil || loadedMaxPixelSize != nil || image != nil else { return }
        loadedURL = nil
        loadedMaxPixelSize = nil
        image = nil
    }

    private func applyImmediate(_ hit: UIImage?, for url: URL) {
        guard loadedURL != url || loadedMaxPixelSize != maxPixelSize || image !== hit else { return }
        loadedURL = url
        loadedMaxPixelSize = maxPixelSize
        image = hit
    }

    private func applyLoaded(_ loaded: UIImage?, for url: URL) {
        guard fadesIn, loaded != nil else {
            applyImmediate(loaded, for: url)
            return
        }
        withAnimation(.easeInOut(duration: Self.fadeDuration)) {
            loadedURL = url
            loadedMaxPixelSize = maxPixelSize
            image = loaded
        }
    }

    private struct LoadKey: Equatable {
        let url: URL?
        let maxPixelSize: Int?
    }
}

extension RemoteImage where Placeholder == EmptyView {
    init(
        url: URL?,
        fadesIn: Bool = true,
        alignment: Alignment = .center,
        maxPixelSize: Int? = nil,
        clipsToBounds: Bool = true,
        onFailure: (() -> Void)? = nil
    ) {
        self.init(
            url: url,
            fadesIn: fadesIn,
            alignment: alignment,
            maxPixelSize: maxPixelSize,
            clipsToBounds: clipsToBounds,
            onFailure: onFailure
        ) {
            EmptyView()
        }
    }
}
