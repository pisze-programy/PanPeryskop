import UIKit
import XCTest
@testable import PanPeryskop

@MainActor
final class TeamCrestStoreTests: XCTestCase {
    func testLoadsBundledCrestsForKnownClubs() async {
        let urls = Bundle.main.urls(forResourcesWithExtension: "webp", subdirectory: "Crests") ?? []
        XCTAssertGreaterThanOrEqual(urls.count, 900)
        for id in ["359", "83", "86"] {
            await assertBundledCrestLoads(id)
        }
    }

    func testRejectsInvalidAndUnknownTeamIDs() async {
        for invalid in ["", "../etc", "359/../83", "bad id"] {
            await assertInvalidIDRejected(invalid)
        }
        let missing = await TeamCrestStore.load("99999999")
        XCTAssertNil(missing)
        XCTAssertNil(TeamCrestStore.cached("99999999"))
        XCTAssertTrue(TeamCrestStore.isMissing("99999999"))
    }

    func testConcurrentLoadAndCancel() async {
        let urls = Bundle.main.urls(forResourcesWithExtension: "webp", subdirectory: "Crests") ?? []
        XCTAssertGreaterThanOrEqual(urls.count, 48)
        let ids = Array(urls.prefix(48)).map { $0.deletingPathExtension().lastPathComponent }
        let tasks = ids.map { id in
            Task { await TeamCrestStore.load(id) }
        }
        cancelOddTasks(tasks)
        let loaded = await collectOptionalImages(tasks)
        XCTAssertEqual(loaded.count, ids.count)
        let recovered = await TeamCrestStore.load(ids[1])
        XCTAssertNotNil(recovered)
    }

    private func assertBundledCrestLoads(_ id: String) async {
        let image = await TeamCrestStore.load(id)
        XCTAssertNotNil(image)
        XCTAssertGreaterThan(image?.size.width ?? 0, 0)
        XCTAssertGreaterThan(image?.size.height ?? 0, 0)
        XCTAssertNotNil(TeamCrestStore.cached(id))
        XCTAssertFalse(TeamCrestStore.isMissing(id))
    }

    private func assertInvalidIDRejected(_ id: String) async {
        XCTAssertFalse(TeamCrestStore.isValidID(id))
        let image = await TeamCrestStore.load(id)
        XCTAssertNil(image)
        XCTAssertNil(TeamCrestStore.cached(id))
    }

    private func cancelOddTasks<T>(_ tasks: [Task<T, Never>]) {
        for (index, task) in tasks.enumerated() {
            cancelIfOdd(index: index, task: task)
        }
    }

    private func cancelIfOdd<T>(index: Int, task: Task<T, Never>) {
        guard index % 2 == 1 else { return }
        task.cancel()
    }

    private func collectOptionalImages(_ tasks: [Task<UIImage?, Never>]) async -> [UIImage?] {
        var result: [UIImage?] = []
        for task in tasks {
            result.append(await task.value)
        }
        return result
    }
}
