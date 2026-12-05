import UIKit

enum BundledMediaStore {
    private struct Entry {
        let key: String
        let subdirectory: String
        let name: String
    }

    private static let entries: [Entry] = [
        Entry(key: "seed/restaurant/media.jpg", subdirectory: "Restaurant", name: "media"),
        Entry(key: "seed/restaurant/thumb.jpg", subdirectory: "Restaurant", name: "thumb"),
        Entry(key: "posts/defaults/maratony-poster.jpg", subdirectory: "Maratony", name: "media"),
        Entry(key: "posts/defaults/maratony-poster-thumb.jpg", subdirectory: "Maratony", name: "thumb"),
        Entry(key: "posts/defaults/techno-party-club.jpg", subdirectory: "Club", name: "media"),
        Entry(key: "posts/defaults/techno-party-club-thumb.jpg", subdirectory: "Club", name: "thumb"),
    ]

    @MainActor
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 12
        return cache
    }()

    static func matches(_ url: URL) -> Bool {
        entry(for: url) != nil
    }

    static func resourceName(for url: URL) -> String? {
        entry(for: url)?.name
    }

    static func bundleURL(for url: URL, in bundle: Bundle = .main) -> URL? {
        guard let item = entry(for: url) else { return nil }
        return bundle.url(forResource: item.name, withExtension: "jpg", subdirectory: item.subdirectory)
    }

    @MainActor
    static func cached(_ url: URL) -> UIImage? {
        guard let item = entry(for: url) else { return nil }
        return cache.object(forKey: cacheKey(for: item) as NSString)
    }

    @MainActor
    static func store(_ image: UIImage, for url: URL) {
        guard let item = entry(for: url) else { return }
        cache.setObject(image, forKey: cacheKey(for: item) as NSString)
    }

    static func decode(_ url: URL, in bundle: Bundle = .main) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        guard let fileURL = bundleURL(for: url, in: bundle) else { return nil }
        guard let raw = UIImage(contentsOfFile: fileURL.path) else { return nil }
        guard !Task.isCancelled else { return nil }
        return await raw.byPreparingForDisplay() ?? raw
    }

    private static func entry(for url: URL) -> Entry? {
        let path = url.path
        return entries.first { matchesPath(path, key: $0.key) }
    }

    private static func cacheKey(for item: Entry) -> String {
        "\(item.subdirectory)/\(item.name)"
    }

    private static func matchesPath(_ path: String, key: String) -> Bool {
        path == key || path.hasSuffix("/\(key)")
    }
}
