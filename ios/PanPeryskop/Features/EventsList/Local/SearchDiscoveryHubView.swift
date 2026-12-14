import SwiftUI

struct SearchDiscoveryHubView: View {
    let hub: ResolvedDiscoveryHub
    let bottomContentInset: CGFloat
    let onSelectPost: (Post) -> Void
    let onSelectQuery: (String) -> Void
    var onSelectShelfPost: ((Post, String) -> Void)? = nil

    private static let categorySpacing: CGFloat = 8
    private static let artistSpacing: CGFloat = 12
    private static let venueSpacing: CGFloat = 10
    private static let categoryVerticalChrome: CGFloat = 20
    private static let artistAvatarLabelGap: CGFloat = 6

    @ScaledMetric(relativeTo: .subheadline) private var categoryLabelHeight: CGFloat = 22
    @ScaledMetric(relativeTo: .caption) private var artistLabelHeight: CGFloat = 54

    private var categoryScrollerHeight: CGFloat {
        categoryLabelHeight + Self.categoryVerticalChrome
    }

    private var artistScrollerHeight: CGFloat {
        DiscoveryArtistTileView.avatarSize + Self.artistAvatarLabelGap + artistLabelHeight
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                categoriesSection
                mixSection
                artistsSection
                venuesSection
                newestSection
                categoryShelvesSection
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Theme.Spacing.m)
            .padding(.bottom, bottomContentInset)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private var categoriesSection: some View {
        if !hub.categories.isEmpty {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                sectionHeader("Kategorie")
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: Self.categorySpacing) {
                        ForEach(hub.categories) { category in
                            DiscoveryCategoryTileView(category: category) {
                                ProductAnalytics.filterChanged(
                                    surface: "events_list_local_search",
                                    filter: "hub_category",
                                    value: category.id
                                )
                                onSelectQuery(category.query)
                            }
                        }
                    }
                }
                .frame(height: categoryScrollerHeight)
                .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    @ViewBuilder
    private var mixSection: some View {
        if let mixShelf = hub.mixShelf {
            DiscoveryShelfView(title: mixShelf.title, posts: mixShelf.posts) { post in
                selectShelfPost(post, title: mixShelf.title)
            }
            .equatable()
        }
    }

    @ViewBuilder
    private var artistsSection: some View {
        if hub.artists.count >= DiscoveryHubBuilder.minimumArtists {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                sectionHeader("Artyści")
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: Self.artistSpacing) {
                        ForEach(hub.artists) { entry in
                            DiscoveryArtistTileView(artist: entry.artist, imageURL: entry.imageURL) {
                                ProductAnalytics.filterChanged(
                                    surface: "events_list_local_search",
                                    filter: "hub_artist",
                                    value: entry.artist.name
                                )
                                onSelectQuery(entry.artist.name)
                            }
                            .equatable()
                        }
                    }
                }
                .frame(height: artistScrollerHeight)
                .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    @ViewBuilder
    private var venuesSection: some View {
        if hub.venues.count >= DiscoveryHubBuilder.minimumVenues {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                sectionHeader("Popularne miejsca")
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: Self.venueSpacing) {
                        ForEach(hub.venues) { entry in
                            DiscoveryVenueCardView(venue: entry.venue, imageURL: entry.imageURL) {
                                ProductAnalytics.filterChanged(
                                    surface: "events_list_local_search",
                                    filter: "hub_venue",
                                    value: entry.venue.name
                                )
                                onSelectQuery(entry.venue.name)
                            }
                            .equatable()
                        }
                    }
                    .scrollTargetLayout()
                    .frame(height: DiscoveryVenueCardView.cardHeight)
                }
                .frame(height: DiscoveryVenueCardView.cardHeight)
                .scrollTargetBehavior(.viewAligned)
                .contentMargins(.horizontal, Theme.Spacing.l, for: .scrollContent)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
    }

    @ViewBuilder
    private var newestSection: some View {
        if let newestShelf = hub.newestShelf {
            DiscoveryShelfView(title: newestShelf.title, posts: newestShelf.posts) { post in
                selectShelfPost(post, title: newestShelf.title)
            }
            .equatable()
        }
    }

    private var categoryShelvesSection: some View {
        ForEach(hub.categoryShelves) { shelf in
            DiscoveryShelfView(title: shelf.title, posts: shelf.posts) { post in
                selectShelfPost(post, title: shelf.title)
            }
            .equatable()
        }
    }

    private func selectShelfPost(_ post: Post, title: String) {
        if let onSelectShelfPost {
            onSelectShelfPost(post, title)
            return
        }
        onSelectPost(post)
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(Theme.Typo.sectionTitle)
            .foregroundStyle(.primary)
            .padding(.horizontal, Theme.Spacing.l)
            .accessibilityAddTraits(.isHeader)
    }
}
