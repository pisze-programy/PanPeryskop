import UIKit
import XCTest
@testable import PanPeryskop

@MainActor
final class BundledMediaStoreTests: XCTestCase {
    func testMatchesRestaurantMediaAndThumbURLs() {
        let mediaCases = [
            "https://api.panperyskop.app/media/seed/restaurant/media.jpg",
            "https://preview.workers.dev/media/seed/restaurant/media.jpg?v=2",
            "seed/restaurant/media.jpg",
            "/seed/restaurant/media.jpg",
        ]
        for raw in mediaCases {
            assertMatches(raw, expected: "media")
        }

        let thumbCases = [
            "https://api.panperyskop.app/media/seed/restaurant/thumb.jpg",
            "https://preview.workers.dev/media/seed/restaurant/thumb.jpg?v=2",
            "seed/restaurant/thumb.jpg",
            "/seed/restaurant/thumb.jpg",
        ]
        for raw in thumbCases {
            assertMatches(raw, expected: "thumb")
        }
    }

    func testRejectsUnbundledURLs() {
        let nonMatching = [
            "https://api.panperyskop.app/media/posts/abc/media.jpg",
            "https://api.panperyskop.app/media/seed/restaurant/other.jpg",
            "https://api.panperyskop.app/media/notseed/restaurant/media.jpg",
            "https://api.panperyskop.app/media/seed/restaurant/media.jpg/extra",
            "https://cdn.example.com/photo.jpg",
        ]
        for raw in nonMatching {
            assertRejected(raw)
        }
    }

    func testLoadsBundledRestaurantImagesOffline() async {
        let mediaURL = URL(string: "http://127.0.0.1:1/media/seed/restaurant/media.jpg")!
        let thumbURL = URL(string: "http://127.0.0.1:1/media/seed/restaurant/thumb.jpg")!

        XCTAssertNotNil(BundledMediaStore.bundleURL(for: mediaURL))
        XCTAssertNotNil(BundledMediaStore.bundleURL(for: thumbURL))

        let media = await RemoteImageStore.shared.load(mediaURL)
        let thumb = await RemoteImageStore.shared.load(thumbURL)

        XCTAssertNotNil(media)
        XCTAssertNotNil(thumb)
        XCTAssertGreaterThan(media?.size.width ?? 0, 0)
        XCTAssertGreaterThan(thumb?.size.width ?? 0, 0)

        let prodMediaURL = URL(string: "https://api.panperyskop.app/media/seed/restaurant/media.jpg")!
        let prodThumbURL = URL(string: "https://api.panperyskop.app/media/seed/restaurant/thumb.jpg")!
        XCTAssertNotNil(RemoteImageStore.shared.cached(prodMediaURL))
        XCTAssertNotNil(RemoteImageStore.shared.cached(prodThumbURL))
    }

    func testLoadsBundledDefaultPostersOffline() async {
        let urls = [
            "http://127.0.0.1:1/media/posts/defaults/maratony-poster.jpg",
            "http://127.0.0.1:1/media/posts/defaults/maratony-poster-thumb.jpg",
            "http://127.0.0.1:1/media/posts/defaults/techno-party-club.jpg",
            "http://127.0.0.1:1/media/posts/defaults/techno-party-club-thumb.jpg",
        ]
        for raw in urls {
            let url = URL(string: raw)!
            XCTAssertTrue(BundledMediaStore.matches(url), raw)
            XCTAssertNotNil(BundledMediaStore.bundleURL(for: url), raw)
            let image = await RemoteImageStore.shared.load(url)
            XCTAssertNotNil(image, raw)
        }
    }

    private func assertMatches(_ raw: String, expected: String) {
        let url = URL(string: raw)!
        XCTAssertTrue(BundledMediaStore.matches(url), raw)
        XCTAssertEqual(BundledMediaStore.resourceName(for: url), expected, raw)
    }

    private func assertRejected(_ raw: String) {
        let url = URL(string: raw)!
        XCTAssertFalse(BundledMediaStore.matches(url), raw)
        XCTAssertNil(BundledMediaStore.resourceName(for: url), raw)
    }
}
