import SwiftUI

struct HolidayFeedEntriesView: View {
    let feedPlan: HolidayFeedPlan
    @ObservedObject var loadMoreState: HolidayLoadMoreState
    let onLoadNextPage: () -> Void
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void
    let onSelectCountry: (String) -> Void
    let onSelectInspiration: (HolidayInspirationPreset) -> Void

    var body: some View {
        let visibleCount = loadMoreState.visibleRowCount
        let entries = HolidaysViewModel.sliceVerticalEntries(feedPlan.verticalEntries, maxOfferRows: visibleCount)
        let prefetchIDs = prefetchOfferIDs(visibleCount: visibleCount)
        ForEach(entries) { entry in
            entryView(entry, prefetchIDs: prefetchIDs)
        }
    }

    @ViewBuilder
    private func entryView(_ entry: HolidayFeedEntry, prefetchIDs: Set<String>) -> some View {
        switch entry {
        case .offer(let offer, let presentation, let isHighlighted):
            HolidayOfferRow(
                offer: offer,
                presentation: presentation,
                isHighlighted: isHighlighted,
                onSelect: onSelectOffer,
                onOpenInSafari: onOpenInSafari,
                onShare: onShare
            )
            .equatable()
            .padding(.horizontal, Theme.Spacing.l)
            .onAppear {
                prefetchNextPageIfNeeded(offerID: offer.id, prefetchIDs: prefetchIDs)
            }
        case .module(let module):
            moduleView(module)
                .padding(.top, Theme.Spacing.m)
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
        case .inspirations(let section):
            HolidayInspirationsShelfView(
                section: section,
                layout: .horizontalShelf,
                onSelectPreset: onSelectInspiration
            )
            .equatable()
        case .heroBanner(let banner):
            HolidayHeroBannerView(banner: banner) {
                onSelectOffer(banner.offer)
            }
            .equatable()
        }
    }

    private func prefetchOfferIDs(visibleCount: Int) -> Set<String> {
        guard loadMoreState.hasMore else { return [] }
        let visibleGroups = feedPlan.groupedHotels.prefix(visibleCount)
        return Set(visibleGroups.suffix(HolidaysViewModel.prefetchThreshold).map(\.primaryOffer.id))
    }

    private func prefetchNextPageIfNeeded(offerID: String, prefetchIDs: Set<String>) {
        guard prefetchIDs.contains(offerID) else { return }
        onLoadNextPage()
    }
}
