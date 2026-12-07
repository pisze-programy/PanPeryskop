import CoreImage
import ImageIO
import UIKit

@MainActor
final class RemoteImageStore {
    static let shared = RemoteImageStore()

    nonisolated static let maxConcurrentDecodes = 8

    private static let countLimit = 240
    private static let totalCostLimit = 64 * 1024 * 1024
    private static let blurCountLimit = 24
    private static let blurTotalCostLimit = 4 * 1024 * 1024
    nonisolated private static let blurMaxDimension: CGFloat = 80
    nonisolated private static let blurRadius: Double = 10
    nonisolated private static let decodeLimiter = DecodeLimiter(limit: maxConcurrentDecodes)
    nonisolated private static let blurContext = CIContext(options: [.cacheIntermediates: false])

    private let cache = NSCache<NSString, UIImage>()
    private let blurredCache = NSCache<NSURL, UIImage>()
    private var running: [String: LoadEntry] = [:]
    private var runningBlurs: [URL: LoadEntry] = [:]

    private init() {
        cache.countLimit = Self.countLimit
        cache.totalCostLimit = Self.totalCostLimit
        blurredCache.countLimit = Self.blurCountLimit
        blurredCache.totalCostLimit = Self.blurTotalCostLimit
    }

    func cached(_ url: URL, maxPixelSize: Int? = nil) -> UIImage? {
        let key = Self.cacheKey(for: url, maxPixelSize: maxPixelSize)
        if let hit = cache.object(forKey: key as NSString) { return hit }
        guard maxPixelSize == nil else { return nil }
        return BundledMediaStore.cached(url)
    }

    func load(_ url: URL, maxPixelSize: Int? = nil) async -> UIImage? {
        if let hit = cached(url, maxPixelSize: maxPixelSize) { return hit }
        if Task.isCancelled { return nil }
        let key = Self.cacheKey(for: url, maxPixelSize: maxPixelSize)
        let waiterID = UUID()
        return await withTaskCancellationHandler {
            await registerAndWait(waiterID: waiterID, key: key, url: url, maxPixelSize: maxPixelSize)
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.cancelWaiter(waiterID, forKey: key)
            }
        }
    }

    func cachedBlurredBackdrop(for url: URL) -> UIImage? {
        blurredCache.object(forKey: url as NSURL)
    }

    func blurredBackdrop(for url: URL, sourceImage: UIImage) async -> UIImage? {
        if let hit = cachedBlurredBackdrop(for: url) { return hit }
        if Task.isCancelled { return nil }
        let waiterID = UUID()
        return await withTaskCancellationHandler {
            await registerBlurWaiter(waiterID: waiterID, for: url, sourceImage: sourceImage)
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.cancelBlurWaiter(waiterID, for: url)
            }
        }
    }

    private static func cacheKey(for url: URL, maxPixelSize: Int?) -> String {
        let bucket = maxPixelSize.map(String.init) ?? "full"
        return "\(url.absoluteString)|\(bucket)"
    }

    private func registerAndWait(
        waiterID: UUID,
        key: String,
        url: URL,
        maxPixelSize: Int?
    ) async -> UIImage? {
        await withCheckedContinuation { continuation in
            guard !Task.isCancelled else {
                continuation.resume(returning: nil)
                return
            }
            var entry = running[key] ?? startEntry(for: url, key: key, maxPixelSize: maxPixelSize)
            entry.waiters[waiterID] = continuation
            running[key] = entry
        }
    }

    private func startEntry(for url: URL, key: String, maxPixelSize: Int?) -> LoadEntry {
        var entry = LoadEntry()
        let token = entry.token
        entry.task = Task.detached(priority: .utility) { [weak self] in
            let image = await Self.fetchAndDecode(url, maxPixelSize: maxPixelSize)
            await self?.finish(token, key: key, url: url, maxPixelSize: maxPixelSize, image: image)
        }
        return entry
    }

    private func cancelWaiter(_ waiterID: UUID, forKey key: String) {
        guard var entry = running[key],
              let continuation = entry.waiters.removeValue(forKey: waiterID) else {
            return
        }
        running[key] = entry
        continuation.resume(returning: nil)
        guard entry.waiters.isEmpty else { return }
        entry.task?.cancel()
        running[key] = nil
    }

    private func finish(
        _ token: UUID,
        key: String,
        url: URL,
        maxPixelSize: Int?,
        image: UIImage?
    ) {
        guard let entry = running[key], entry.token == token else { return }
        running[key] = nil
        if let image { store(image, for: url, key: key, maxPixelSize: maxPixelSize) }
        resumeWaiters(of: entry, with: image)
    }

    private func store(_ image: UIImage, for url: URL, key: String, maxPixelSize: Int?) {
        if maxPixelSize == nil {
            BundledMediaStore.store(image, for: url)
        }
        cache.setObject(image, forKey: key as NSString, cost: Self.imageCost(image))
    }

    private func registerBlurWaiter(
        waiterID: UUID,
        for url: URL,
        sourceImage: UIImage
    ) async -> UIImage? {
        await withCheckedContinuation { continuation in
            guard !Task.isCancelled else {
                continuation.resume(returning: nil)
                return
            }
            var entry = runningBlurs[url] ?? startBlurEntry(for: url, sourceImage: sourceImage)
            entry.waiters[waiterID] = continuation
            runningBlurs[url] = entry
        }
    }

    private func startBlurEntry(for url: URL, sourceImage: UIImage) -> LoadEntry {
        var entry = LoadEntry()
        let token = entry.token
        entry.task = Task.detached(priority: .utility) { [weak self] in
            let image = await Self.withDecodeSlot {
                Self.renderBlurredBackdrop(sourceImage)
            }
            await self?.finishBlur(token, url: url, image: image)
        }
        return entry
    }

    private func cancelBlurWaiter(_ waiterID: UUID, for url: URL) {
        guard var entry = runningBlurs[url],
              let continuation = entry.waiters.removeValue(forKey: waiterID) else {
            return
        }
        runningBlurs[url] = entry
        continuation.resume(returning: nil)
        guard entry.waiters.isEmpty else { return }
        entry.task?.cancel()
        runningBlurs[url] = nil
    }

    private func finishBlur(_ token: UUID, url: URL, image: UIImage?) {
        guard let entry = runningBlurs[url], entry.token == token else { return }
        runningBlurs[url] = nil
        if let image {
            blurredCache.setObject(image, forKey: url as NSURL, cost: Self.imageCost(image))
        }
        resumeWaiters(of: entry, with: image)
    }

    private func resumeWaiters(of entry: LoadEntry, with image: UIImage?) {
        for continuation in entry.waiters.values {
            continuation.resume(returning: image)
        }
    }

    nonisolated private static func fetchAndDecode(_ url: URL, maxPixelSize: Int?) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        if BundledMediaStore.matches(url) {
            return await withDecodeSlot {
                await decodeBundled(url, maxPixelSize: maxPixelSize)
            }
        }
        return await fetchRemoteAndDecode(url, maxPixelSize: maxPixelSize)
    }

    nonisolated private static func decodeBundled(_ url: URL, maxPixelSize: Int?) async -> UIImage? {
        guard let maxPixelSize, maxPixelSize > 0, let fileURL = BundledMediaStore.bundleURL(for: url) else {
            return await BundledMediaStore.decode(url)
        }
        guard let data = try? Data(contentsOf: fileURL), !Task.isCancelled else { return nil }
        return await decodeImageData(data, maxPixelSize: maxPixelSize)
    }

    nonisolated private static func fetchRemoteAndDecode(_ url: URL, maxPixelSize: Int?) async -> UIImage? {
        guard let (data, response) = try? await URLSession.shared.data(from: url) else { return nil }
        guard isValidResponse(response), !Task.isCancelled else { return nil }
        return await withDecodeSlot {
            await decodeImageData(data, maxPixelSize: maxPixelSize)
        }
    }

    nonisolated private static func decodeImageData(_ data: Data, maxPixelSize: Int?) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        if let maxPixelSize, maxPixelSize > 0, let downsampled = downsample(data, maxPixelSize: maxPixelSize) {
            return downsampled
        }
        return await decodeFullResolution(data)
    }

    nonisolated private static func downsample(_ data: Data, maxPixelSize: Int) -> UIImage? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
            return nil
        }
        guard !Task.isCancelled else { return nil }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            return nil
        }
        guard !Task.isCancelled else { return nil }
        return UIImage(cgImage: cgImage)
    }

    nonisolated private static func decodeFullResolution(_ data: Data) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        guard let raw = UIImage(data: data) else { return nil }
        guard !Task.isCancelled else { return nil }
        return await raw.byPreparingForDisplay() ?? raw
    }

    nonisolated private static func renderBlurredBackdrop(_ sourceImage: UIImage) -> UIImage? {
        guard !Task.isCancelled else { return nil }
        guard let scaled = downscaleForBlur(sourceImage), let cgInput = scaled.cgImage else {
            return nil
        }
        guard !Task.isCancelled else { return nil }
        let input = CIImage(cgImage: cgInput)
        let extent = input.extent
        let blurred = input
            .clampedToExtent()
            .applyingGaussianBlur(sigma: blurRadius)
            .cropped(to: extent)
        guard let output = blurContext.createCGImage(blurred, from: extent) else {
            return nil
        }
        guard !Task.isCancelled else { return nil }
        return UIImage(cgImage: output)
    }

    nonisolated private static func downscaleForBlur(_ image: UIImage) -> UIImage? {
        let size = image.size
        let maxSide = max(size.width, size.height)
        guard maxSide > 0 else { return nil }
        let scale = min(1, blurMaxDimension / maxSide)
        let targetSize = CGSize(
            width: max(1, (size.width * scale).rounded()),
            height: max(1, (size.height * scale).rounded())
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: targetSize, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: targetSize))
        }
    }

    nonisolated private static func withDecodeSlot<T: Sendable>(
        _ work: () async -> T?
    ) async -> T? {
        guard await decodeLimiter.acquire() else { return nil }
        let result = Task.isCancelled ? nil : await work()
        await decodeLimiter.release()
        return result
    }

    nonisolated private static func isValidResponse(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse else { return true }
        return (200..<300).contains(http.statusCode)
    }

    nonisolated private static func imageCost(_ image: UIImage) -> Int {
        let bytes = image.cgImage.map { $0.bytesPerRow * $0.height }
            ?? Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        return max(1, bytes)
    }

    private struct LoadEntry {
        let token = UUID()
        var waiters: [UUID: CheckedContinuation<UIImage?, Never>] = [:]
        var task: Task<Void, Never>?
    }

    private actor DecodeLimiter {
        private let limit: Int
        private var active = 0
        private var waiters: [(id: UUID, continuation: CheckedContinuation<Bool, Never>)] = []

        init(limit: Int) {
            self.limit = limit
        }

        func acquire() async -> Bool {
            if Task.isCancelled { return false }
            if active < limit {
                active += 1
                return true
            }
            let id = UUID()
            return await withTaskCancellationHandler {
                await enqueue(id: id)
            } onCancel: {
                Task { await self.cancel(id: id) }
            }
        }

        func release() {
            guard let next = popNextWaiter() else {
                active = max(0, active - 1)
                return
            }
            next.continuation.resume(returning: true)
        }

        private func enqueue(id: UUID) async -> Bool {
            await withCheckedContinuation { continuation in
                if Task.isCancelled {
                    continuation.resume(returning: false)
                    return
                }
                if active < limit {
                    active += 1
                    continuation.resume(returning: true)
                    return
                }
                waiters.append((id: id, continuation: continuation))
            }
        }

        private func cancel(id: UUID) {
            guard let index = waiters.firstIndex(where: { $0.id == id }) else { return }
            let entry = waiters.remove(at: index)
            entry.continuation.resume(returning: false)
        }

        private func popNextWaiter() -> (id: UUID, continuation: CheckedContinuation<Bool, Never>)? {
            guard !waiters.isEmpty else { return nil }
            return waiters.removeFirst()
        }
    }
}
