import SwiftUI

struct HolidayFeedEntriesView: View {
    @ObservedObject var loadMoreState: HolidayLoadMoreState
    let onLoadNextPage: () -> Void
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void
    let onShowAllTerms: (HolidayHotelGroup) -> Void
    let onSelectCountry: (String) -> Void

    private static let offerRowInsets = EdgeInsets(
        top: Theme.Spacing.xs,
        leading: Theme.Spacing.l,
        bottom: Theme.Spacing.xs,
        trailing: Theme.Spacing.l
    )
    private static let moduleRowInsets = EdgeInsets(
        top: Theme.Spacing.m + Theme.Spacing.xs,
        leading: 0,
        bottom: Theme.Spacing.xs,
        trailing: 0
    )

    var body: some View {
        ForEach(loadMoreState.entries) { entry in
            entryRow(entry)
        }
    }

    @ViewBuilder
    private func entryRow(_ entry: HolidayFeedEntry) -> some View {
        switch entry {
        case .offer(let offer, let presentation, let isHighlighted):
            HolidayOfferRow(
                offer: offer,
                presentation: presentation,
                isHighlighted: isHighlighted,
                onSelect: onSelectOffer,
                onOpenInSafari: onOpenInSafari,
                onShare: onShare,
                onShowAllTerms: onShowAllTerms
            )
            .equatable()
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(Self.offerRowInsets)
            .onAppear {
                prefetchNextPageIfNeeded(offerID: offer.id)
            }
        case .module(let module):
            moduleView(module)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(Self.moduleRowInsets)
        }
    }

    @ViewBuilder
    private func moduleView(_ module: HolidayDiscoveryModule) -> some View {
        switch module {
        case .offerShelf(let shelf):
            HolidayShelfView(shelf: shelf, onSelect: onSelectOffer)
                .equatable()
        case .countryTiles(_, let title, let countries):
            HolidayCountryTilesShelf(title: title, countries: countries, onSelectCountry: onSelectCountry)
                .equatable()
        case .heroBanner(let banner):
            HolidayHeroBannerView(banner: banner) {
                onSelectOffer(banner.offer)
            }
            .equatable()
        }
    }

    private func prefetchNextPageIfNeeded(offerID: String) {
        guard loadMoreState.prefetchIDs.contains(offerID) else { return }
        onLoadNextPage()
    }
}
