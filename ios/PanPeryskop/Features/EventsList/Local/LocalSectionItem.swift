import Foundation

enum LocalSectionItem: Identifiable, Equatable, Sendable {
    case event(Post)
    case module(ResolvedDiscoveryModule)

    var id: String {
        switch self {
        case .event(let post): return "event-\(post.id)"
        case .module(let module): return "module-\(module.id)"
        }
    }
}
