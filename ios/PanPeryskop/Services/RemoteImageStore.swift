import CoreImage
import CryptoKit
import ImageIO
import UIKit

@MainActor
final class RemoteImageStore {
    enum LoadOrigin: Equatable, Sendable {
        case memory
        case disk
        case network
    }

    struct LoadResult: Sendable {
        let image: UIImage
        let origin: LoadOrigin
    }

    static let shared = RemoteImageStore()

    nonisolated static let maxConcurrentDecodes = 8

    private static let thumbnailPixelThreshold = 450
    private static let thumbnailCountLimit = 400
    private static let thumbnailTotalCostLimit = 48 * 1024 * 1024
    private static let largeCountLimit = 48
    private static let largeTotalCostLimit = 48 * 1024 * 1024
    private static let blurCountLimit = 24
    private static let blurTotalCostLimit = 4 * 1024 * 1024
    private static let maxDetachedFetches = 10
    nonisolated private static let blurMaxDimension: CGFloat = 80
    nonisolated private static let blurRadius: Double = 10
    nonisolated private static let rawDiskThresholdBytes = 48 * 1024
    nonisolated private static let diskJPEGQuality: CGFloat = 0.85
    nonisolated private static let decodeLimiter = DecodeLimiter(limit: maxConcurrentDecodes)
    nonisolated private static let diskCache = DiskImageCache()
    nonisolated private static let blurContext = CIContext(options: [.cacheIntermediates: false])
    nonisolated private static let imageSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpMaximumConnectionsPerHost = 12
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    private let thumbnailCache = NSCache<NSString, UIImage>()
    private let largeCache = NSCache<NSString, UIImage>()
    private let blurredCache = NSCache<NSURL, UIImage>()
    private var running: [String: LoadEntry] = [:]
    private var detachedOrder: [String] = []
    private var runningBlurs: [URL: BlurEntry] = [:]

    private init() {
        thumbnailCache.countLimit = Self.thumbnailCountLimit
        thumbnailCache.totalCostLimit = Self.thumbnailTotalCostLimit
        largeCache.countLimit = Self.largeCountLimit
        largeCache.totalCostLimit = Self.largeTotalCostLimit
        blurredCache.countLimit = Self.blurCountLimit
        blurredCache.totalCostLimit = Self.blurTotalCostLimit
    }

    func cached(_ url: URL, maxPixelSize: Int? = nil) -> UIImage? {
        let key = Self.cacheKey(for: url, maxPixelSize: maxPixelSize)
        if let hit = memoryCache(for: maxPixelSize).object(forKey: key as NSString) {
            return hit
        }
        guard maxPixelSize == nil else { return nil }
        return BundledMediaStore.cached(url)
    }

    func load(_ url: URL, maxPixelSize: Int? = nil) async -> UIImage? {
        await loadWithOrigin(url, maxPixelSize: maxPixelSize)?.image
    }

    func loadWithOrigin(_ url: URL, maxPixelSize: Int? = nil) async -> LoadResult? {
        if let hit = cached(url, maxPixelSize: maxPixelSize) {
            return LoadResult(image: hit, origin: .memory)
        }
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

    func prefetch(_ urls: [URL], maxPixelSize: Int) {
        for url in urls.prefix(Self.maxDetachedFetches) {
            enqueuePrefetch(url, maxPixelSize: maxPixelSize)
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

    private func enqueuePrefetch(_ url: URL, maxPixelSize: Int) {
        guard cached(url, maxPixelSize: maxPixelSize) == nil else { return }
        let key = Self.cacheKey(for: url, maxPixelSize: maxPixelSize)
        guard running[key] == nil else { return }
        running[key] = startEntry(for: url, key: key, maxPixelSize: maxPixelSize, priority: .background)
        markDetached(key)
    }

    private func memoryCache(for maxPixelSize: Int?) -> NSCache<NSString, UIImage> {
        if let maxPixelSize, maxPixelSize <= Self.thumbnailPixelThreshold {
            return thumbnailCache
        }
        return largeCache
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
    ) async -> LoadResult? {
        await withCheckedContinuation { continuation in
            guard !Task.isCancelled else {
                continuation.resume(returning: nil)
                return
            }
            removeDetached(key)
            var entry = running[key] ?? startEntry(for: url, key: key, maxPixelSize: maxPixelSize, priority: .utility)
            entry.waiters[waiterID] = continuation
            running[key] = entry
        }
    }

    private func startEntry(
        for url: URL,
        key: String,
        maxPixelSize: Int?,
        priority: TaskPriority
    ) -> LoadEntry {
        var entry = LoadEntry()
        let token = entry.token
        entry.task = Task.detached(priority: priority) { [weak self] in
            let result = await Self.fetchAndDecode(url, key: key, maxPixelSize: maxPixelSize)
            await self?.finish(token, key: key, url: url, maxPixelSize: maxPixelSize, result: result)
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
        markDetached(key)
    }

    private func markDetached(_ key: String) {
        removeDetached(key)
        detachedOrder.append(key)
        evictExcessDetachedFetches()
    }

    private func removeDetached(_ key: String) {
        guard let index = detachedOrder.firstIndex(of: key) else { return }
        detachedOrder.remove(at: index)
    }

    private func evictExcessDetachedFetches() {
        while detachedOrder.count > Self.maxDetachedFetches {
            let oldestKey = detachedOrder.removeFirst()
            cancelIfDetached(forKey: oldestKey)
        }
    }

    private func cancelIfDetached(forKey key: String) {
        guard let entry = running[key], entry.waiters.isEmpty else { return }
        entry.task?.cancel()
        running[key] = nil
    }

    private func finish(
        _ token: UUID,
        key: String,
        url: URL,
        maxPixelSize: Int?,
        result: LoadResult?
    ) {
        guard let entry = running[key], entry.token == token else { return }
        running[key] = nil
        removeDetached(key)
        if let result {
            store(result.image, for: url, key: key, maxPixelSize: maxPixelSize)
        }
        resumeWaiters(of: entry, with: result)
    }

    private func store(_ image: UIImage, for url: URL, key: String, maxPixelSize: Int?) {
        if maxPixelSize == nil {
            BundledMediaStore.store(image, for: url)
        }
        memoryCache(for: maxPixelSize).setObject(image, forKey: key as NSString, cost: Self.imageCost(image))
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

    private func startBlurEntry(for url: URL, sourceImage: UIImage) -> BlurEntry {
        var entry = BlurEntry()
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
        resumeBlurWaiters(of: entry, with: image)
    }

    private func resumeWaiters(of entry: LoadEntry, with result: LoadResult?) {
        for continuation in entry.waiters.values {
            continuation.resume(returning: result)
        }
    }

    private func resumeBlurWaiters(of entry: BlurEntry, with image: UIImage?) {
        for continuation in entry.waiters.values {
            continuation.resume(returning: image)
        }
    }

    nonisolated private static func loadFromLocalStorage(
        _ url: URL,
        key: String,
        maxPixelSize: Int?
    ) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        if BundledMediaStore.matches(url) {
            return await withDecodeSlot {
                await decodeBundled(url, maxPixelSize: maxPixelSize)
            }
        }
        guard let diskData = diskCache.readData(forKey: key), !Task.isCancelled else {
            return nil
        }
        return await withDecodeSlot {
            await decodeImageData(diskData, maxPixelSize: maxPixelSize)
        }
    }

    nonisolated private static func fetchAndDecode(
        _ url: URL,
        key: String,
        maxPixelSize: Int?
    ) async -> LoadResult? {
        guard !Task.isCancelled else { return nil }
        if let local = await loadFromLocalStorage(url, key: key, maxPixelSize: maxPixelSize) {
            return LoadResult(image: local, origin: .disk)
        }
        guard let remote = await fetchRemoteAndDecode(url, key: key, maxPixelSize: maxPixelSize) else {
            return nil
        }
        return LoadResult(image: remote, origin: .network)
    }

    nonisolated private static func decodeBundled(_ url: URL, maxPixelSize: Int?) async -> UIImage? {
        guard let maxPixelSize, maxPixelSize > 0, let fileURL = BundledMediaStore.bundleURL(for: url) else {
            return await BundledMediaStore.decode(url)
        }
        guard let data = try? Data(contentsOf: fileURL), !Task.isCancelled else { return nil }
        return await decodeImageData(data, maxPixelSize: maxPixelSize)
    }

    nonisolated private static func fetchRemoteAndDecode(
        _ url: URL,
        key: String,
        maxPixelSize: Int?
    ) async -> UIImage? {
        guard let (data, response) = try? await imageSession.data(from: url) else { return nil }
        guard isValidResponse(response), !Task.isCancelled else { return nil }
        guard let decoded = await withDecodeSlot({
            await decodeImageData(data, maxPixelSize: maxPixelSize)
        }) else {
            return nil
        }
        let diskBytes = encodeForDisk(image: decoded, originalData: data, maxPixelSize: maxPixelSize)
        await diskCache.writeData(diskBytes, forKey: key)
        return decoded
    }

    nonisolated private static func encodeForDisk(
        image: UIImage,
        originalData: Data,
        maxPixelSize: Int?
    ) -> Data {
        guard maxPixelSize != nil, originalData.count > rawDiskThresholdBytes else {
            return originalData
        }
        guard !hasAlphaChannel(image),
              let jpeg = image.jpegData(compressionQuality: diskJPEGQuality),
              jpeg.count < originalData.count else {
            return originalData
        }
        return jpeg
    }

    nonisolated private static func hasAlphaChannel(_ image: UIImage) -> Bool {
        guard let alphaInfo = image.cgImage?.alphaInfo else { return true }
        return alphaInfo != .none && alphaInfo != .noneSkipFirst && alphaInfo != .noneSkipLast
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
        var waiters: [UUID: CheckedContinuation<LoadResult?, Never>] = [:]
        var task: Task<Void, Never>?
    }

    private struct BlurEntry {
        let token = UUID()
        var waiters: [UUID: CheckedContinuation<UIImage?, Never>] = [:]
        var task: Task<Void, Never>?
    }

    private actor DiskImageCache {
        private static let ttlSeconds: TimeInterval = 7 * 24 * 60 * 60
        private static let touchIntervalSeconds: TimeInterval = 24 * 60 * 60
        private static let maxDiskBytes: Int64 = 150 * 1024 * 1024
        private static let trimTargetBytes: Int64 = 110 * 1024 * 1024
        private static let pruneWriteInterval = 32

        private let directoryURL: URL
        private var didCreateDirectory = false
        private var didInitialPrune = false
        private var writesSincePrune = 0
        private var isPruning = false

        init() {
            let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            self.directoryURL = base.appendingPathComponent("RemoteImages", isDirectory: true)
        }

        nonisolated func readData(forKey key: String) -> Data? {
            let fileURL = fileURL(forKey: key)
            guard let values = try? fileURL.resourceValues(forKeys: [.contentModificationDateKey]),
                  let modifiedAt = values.contentModificationDate else {
                return nil
            }
            let age = Date().timeIntervalSince(modifiedAt)
            if age > Self.ttlSeconds {
                scheduleRemoveExpired(at: fileURL)
                return nil
            }
            guard let data = try? Data(contentsOf: fileURL), !data.isEmpty else {
                return nil
            }
            if age > Self.touchIntervalSeconds {
                scheduleTouch(at: fileURL)
            }
            return data
        }

        private func removeExpired(at fileURL: URL) {
            guard let values = try? fileURL.resourceValues(forKeys: [.contentModificationDateKey]),
                  let modifiedAt = values.contentModificationDate,
                  Date().timeIntervalSince(modifiedAt) > Self.ttlSeconds else {
                return
            }
            try? FileManager.default.removeItem(at: fileURL)
        }

        private func touch(at fileURL: URL) {
            guard let values = try? fileURL.resourceValues(forKeys: [.contentModificationDateKey]),
                  let modifiedAt = values.contentModificationDate,
                  Date().timeIntervalSince(modifiedAt) > Self.touchIntervalSeconds else {
                return
            }
            try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: fileURL.path)
        }

        nonisolated private func scheduleRemoveExpired(at fileURL: URL) {
            Task.detached(priority: .utility) {
                await self.removeExpired(at: fileURL)
            }
        }

        nonisolated private func scheduleTouch(at fileURL: URL) {
            Task.detached(priority: .utility) {
                await self.touch(at: fileURL)
            }
        }

        func writeData(_ data: Data, forKey key: String) {
            guard !data.isEmpty else { return }
            ensureDirectory()
            let fileURL = fileURL(forKey: key)
            try? data.write(to: fileURL, options: .atomic)
            writesSincePrune += 1
            schedulePruneIfNeeded()
        }

        private var shouldSchedulePrune: Bool {
            !isPruning && (!didInitialPrune || writesSincePrune >= Self.pruneWriteInterval)
        }

        private func schedulePruneIfNeeded() {
            guard shouldSchedulePrune else { return }
            didInitialPrune = true
            writesSincePrune = 0
            isPruning = true
            let directory = directoryURL
            Task.detached(priority: .utility) { [weak self] in
                Self.pruneDirectory(directory)
                await self?.finishPruning()
            }
        }

        private func finishPruning() {
            isPruning = false
        }

        private func ensureDirectory() {
            guard !didCreateDirectory else { return }
            try? FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
            didCreateDirectory = true
        }

        nonisolated private func fileURL(forKey key: String) -> URL {
            directoryURL.appendingPathComponent("\(Self.sha256Hex(key)).img", isDirectory: false)
        }

        nonisolated private static func pruneDirectory(_ directoryURL: URL) {
            let fileManager = FileManager()
            let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
            guard let urls = try? fileManager.contentsOfDirectory(
                at: directoryURL,
                includingPropertiesForKeys: Array(keys),
                options: [.skipsHiddenFiles]
            ) else {
                return
            }
            let now = Date()
            var liveEntries: [DiskEntry] = []
            var totalBytes: Int64 = 0
            for url in urls {
                appendOrEvictExpired(
                    url,
                    keys: keys,
                    now: now,
                    fileManager: fileManager,
                    live: &liveEntries,
                    totalBytes: &totalBytes
                )
            }
            guard totalBytes > maxDiskBytes else { return }
            evictOldestEntries(&liveEntries, totalBytes: totalBytes, fileManager: fileManager)
        }

        nonisolated private static func appendOrEvictExpired(
            _ url: URL,
            keys: Set<URLResourceKey>,
            now: Date,
            fileManager: FileManager,
            live: inout [DiskEntry],
            totalBytes: inout Int64
        ) {
            guard let values = try? url.resourceValues(forKeys: keys) else { return }
            let modifiedAt = values.contentModificationDate ?? .distantPast
            if now.timeIntervalSince(modifiedAt) > ttlSeconds {
                try? fileManager.removeItem(at: url)
                return
            }
            let size = Int64(values.fileSize ?? 0)
            live.append(DiskEntry(url: url, modifiedAt: modifiedAt, size: size))
            totalBytes += size
        }

        nonisolated private static func evictOldestEntries(
            _ entries: inout [DiskEntry],
            totalBytes: Int64,
            fileManager: FileManager
        ) {
            entries.sort { $0.modifiedAt < $1.modifiedAt }
            var remainingBytes = totalBytes
            var index = 0
            while index < entries.count && remainingBytes > trimTargetBytes {
                let entry = entries[index]
                try? fileManager.removeItem(at: entry.url)
                remainingBytes -= entry.size
                index += 1
            }
        }

        private static func sha256Hex(_ input: String) -> String {
            let digest = SHA256.hash(data: Data(input.utf8))
            return digest.map { String(format: "%02x", $0) }.joined()
        }

        private struct DiskEntry {
            let url: URL
            let modifiedAt: Date
            let size: Int64
        }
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
