import SwiftUI

struct RemoteImage<Placeholder: View>: View {
    let url: URL?
    let fadesIn: Bool
    let alignment: Alignment
    let maxPixelSize: Int?
    let clipsToBounds: Bool
    let onFailure: (() -> Void)?
    let onSuccess: (() -> Void)?
    let placeholder: Placeholder

    private static var fadeDuration: Double { 0.14 }

    @State private var image: UIImage?
    @State private var loadedURL: URL?
    @State private var loadedMaxPixelSize: Int?
    @State private var shouldAnimateInsertion = false

    init(
        url: URL?,
        fadesIn: Bool = true,
        alignment: Alignment = .center,
        maxPixelSize: Int? = nil,
        clipsToBounds: Bool = true,
        onFailure: (() -> Void)? = nil,
        onSuccess: (() -> Void)? = nil,
        @ViewBuilder placeholder: () -> Placeholder
    ) {
        self.url = url
        self.fadesIn = fadesIn
        self.alignment = alignment
        self.maxPixelSize = maxPixelSize
        self.clipsToBounds = clipsToBounds
        self.onFailure = onFailure
        self.onSuccess = onSuccess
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
        shouldAnimateInsertion ? .asymmetric(insertion: .opacity, removal: .identity) : .identity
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
            onSuccess?()
            return
        }
        if let ramHit = RemoteImageStore.shared.cached(url, maxPixelSize: maxPixelSize) {
            applyImmediate(ramHit, for: url)
            return
        }
        if let diskHit = await RemoteImageStore.shared.cachedOnDisk(url, maxPixelSize: maxPixelSize) {
            guard !Task.isCancelled else { return }
            applyImmediate(diskHit, for: url)
            return
        }
        guard !Task.isCancelled else { return }
        resetState()
        let result = await RemoteImageStore.shared.loadWithOrigin(url, maxPixelSize: maxPixelSize)
        guard !Task.isCancelled else { return }
        guard let result else {
            markFailed(for: url)
            return
        }
        applyResult(result, for: url)
    }

    private func markFailed(for url: URL) {
        applyImmediate(nil, for: url)
        onFailure?()
    }

    private func resetState() {
        guard loadedURL != nil || loadedMaxPixelSize != nil || image != nil || shouldAnimateInsertion else { return }
        shouldAnimateInsertion = false
        loadedURL = nil
        loadedMaxPixelSize = nil
        image = nil
    }

    private func applyImmediate(_ hit: UIImage?, for url: URL) {
        if shouldAnimateInsertion {
            shouldAnimateInsertion = false
        }
        if loadedURL != url || loadedMaxPixelSize != maxPixelSize || image !== hit {
            loadedURL = url
            loadedMaxPixelSize = maxPixelSize
            image = hit
        }
        if hit != nil {
            onSuccess?()
        }
    }

    private func applyResult(_ result: RemoteImageStore.LoadResult, for url: URL) {
        guard fadesIn, result.origin == .network else {
            applyImmediate(result.image, for: url)
            return
        }
        shouldAnimateInsertion = true
        withAnimation(.easeInOut(duration: Self.fadeDuration)) {
            loadedURL = url
            loadedMaxPixelSize = maxPixelSize
            image = result.image
        }
        onSuccess?()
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
        onFailure: (() -> Void)? = nil,
        onSuccess: (() -> Void)? = nil
    ) {
        self.init(
            url: url,
            fadesIn: fadesIn,
            alignment: alignment,
            maxPixelSize: maxPixelSize,
            clipsToBounds: clipsToBounds,
            onFailure: onFailure,
            onSuccess: onSuccess
        ) {
            EmptyView()
        }
    }
}
