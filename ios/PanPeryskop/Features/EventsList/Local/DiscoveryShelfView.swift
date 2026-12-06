import SwiftUI

struct DiscoveryShelfView: View {
    let title: String
    let posts: [Post]
    let onSelect: (Post) -> Void

    static let minimumCards = 3
    static let maximumCards = 12
    private static let cardSpacing: CGFloat = 10

    private var visiblePosts: [Post] {
        Array(posts.prefix(Self.maximumCards))
    }

    var body: some View {
        if visiblePosts.count >= Self.minimumCards {
            shelfContent
        }
    }

    private var shelfContent: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            headerView
            cardsScroller
        }
        .padding(.bottom, Theme.Spacing.l)
    }

    private var headerView: some View {
        Text(title)
            .font(Theme.Typo.sectionTitle)
            .foregroundStyle(.primary)
            .padding(.horizontal, Theme.Spacing.l)
            .accessibilityAddTraits(.isHeader)
    }

    private var cardsScroller: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: Self.cardSpacing) {
                ForEach(visiblePosts) { post in
                    DiscoveryShelfCardView(post: post) {
                        onSelect(post)
                    }
                }
            }
            .scrollTargetLayout()
            .frame(height: DiscoveryShelfCardView.cardHeight)
        }
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
    }
}
