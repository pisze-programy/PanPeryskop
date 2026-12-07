import Foundation

struct LocalDaySection: Identifiable, Equatable {
    let dayOffset: Int
    let isoDay: String
    let title: String
    let posts: [Post]
    let items: [LocalSectionItem]
    let trailingModules: [ResolvedDiscoveryModule]

    var id: String { isoDay }

    init(
        dayOffset: Int,
        isoDay: String,
        title: String,
        posts: [Post],
        items: [LocalSectionItem]? = nil,
        trailingModules: [ResolvedDiscoveryModule] = []
    ) {
        self.dayOffset = dayOffset
        self.isoDay = isoDay
        self.title = title
        self.posts = posts
        self.items = items ?? posts.map(LocalSectionItem.event)
        self.trailingModules = trailingModules
    }
}
