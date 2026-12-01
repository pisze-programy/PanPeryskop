import UIKit

enum BundledMediaStore {
    private static let restaurantMediaKey = "seed/restaurant/media.jpg"
    private static let restaurantThumbKey = "seed/restaurant/thumb.jpg"
    private static let restaurantSubdirectory = "Restaurant"

    @MainActor
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 8
        return cache
    }()

    static func matches(_ url: URL) -> Bool {
        resourceName(for: url) != nil
    }

    static func resourceName(for url: URL) -> String? {
        let path = url.path
        if matchesPath(path, key: restaurantMediaKey) { return "media" }
        if matchesPath(path, key: restaurantThumbKey) { return "thumb" }
        return nil
    }

    static func bundleURL(for url: URL, in bundle: Bundle = .main) -> URL? {
        guard let name = resourceName(for: url) else { return nil }
        return bundle.url(forResource: name, withExtension: "jpg", subdirectory: restaurantSubdirectory)
    }

    @MainActor
    static func cached(_ url: URL) -> UIImage? {
        guard let name = resourceName(for: url) else { return nil }
        return cache.object(forKey: name as NSString)
    }

    @MainActor
    static func store(_ image: UIImage, for url: URL) {
        guard let name = resourceName(for: url) else { return }
        cache.setObject(image, forKey: name as NSString)
    }

    static func decode(_ url: URL, in bundle: Bundle = .main) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        guard let fileURL = bundleURL(for: url, in: bundle) else { return nil }
        guard let raw = UIImage(contentsOfFile: fileURL.path) else { return nil }
        guard !Task.isCancelled else { return nil }
        return await raw.byPreparingForDisplay() ?? raw
    }

    private static func matchesPath(_ path: String, key: String) -> Bool {
        path == key || path.hasSuffix("/\(key)")
    }
}
