import SwiftUI

struct HolidayHotelTermsSheet: View {
    enum SortOrder: String, CaseIterable, Identifiable {
        case cheapest
        case earliest

        var id: String { rawValue }

        var title: String {
            switch self {
            case .cheapest: return "Najtańsze"
            case .earliest: return "Najbliższe"
            }
        }
    }

    let group: HolidayHotelGroup
    let originCityByCode: [String: String]
    let referenceYear: Int
    let loadAdditionalTerms: (() async -> [HolidayOffer])?
    let onSelectOffer: (HolidayOffer) -> Void
    let onOpenInSafari: (HolidayOffer) -> Void
    let onShare: (HolidayOffer) -> Void

    @Environment(\.region) private var region
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    @State private var sortOrder: SortOrder = .cheapest
    @State private var detent: PresentationDetent = .large
    @State private var loadedTerms: [HolidayOffer]
    @State private var isLoadingTerms = false

    private static let cardBorderOpacity: Double = 0.06

    init(
        group: HolidayHotelGroup,
        originCityByCode: [String: String],
        referenceYear: Int,
        loadAdditionalTerms: (() async -> [HolidayOffer])? = nil,
        onSelectOffer: @escaping (HolidayOffer) -> Void,
        onOpenInSafari: @escaping (HolidayOffer) -> Void,
        onShare: @escaping (HolidayOffer) -> Void
    ) {
        self.group = group
        self.originCityByCode = originCityByCode
        self.referenceYear = referenceYear
        self.loadAdditionalTerms = loadAdditionalTerms
        self.onSelectOffer = onSelectOffer
        self.onOpenInSafari = onOpenInSafari
        self.onShare = onShare
        _loadedTerms = State(initialValue: group.terms)
    }

    private var primaryOffer: HolidayOffer {
        group.primaryOffer
    }

    private var displayedTermsCount: Int {
        isLoadingTerms ? max(loadedTerms.count, group.totalTermsCount) : loadedTerms.count
    }

    private var sortedTerms: [HolidayOffer] {
        Self.sortedTerms(loadedTerms, by: sortOrder)
    }

    static func sortedTerms(_ terms: [HolidayOffer], by order: SortOrder) -> [HolidayOffer] {
        terms.sorted { lhs, rhs in
            compareTerms(lhs, rhs, by: order)
        }
    }

    static func formattedDateRange(for offer: HolidayOffer, referenceYear: Int) -> String {
        let startText = HolidayFormatters.cardDepartureDate(offer.departureDate, referenceYear: referenceYear)
        guard offer.nights > 0,
              let returnIso = HolidayFormatters.isoByAddingDays(offer.nights, to: offer.departureDate)
        else {
            return startText
        }
        let endText = HolidayFormatters.cardDepartureDate(returnIso, referenceYear: referenceYear)
        return "\(startText) – \(endText)"
    }

    static func airportLabel(for originCode: String, originCityByCode: [String: String]) -> String {
        let upper = originCode.uppercased()
        guard let city = originCityByCode[upper], !city.isEmpty else { return upper }
        return "\(city) (\(upper))"
    }

    static func headerMetaDisplayText(
        for offer: HolidayOffer,
        termsCount: Int,
        region: Region
    ) -> String {
        var parts: [String] = []
        if offer.stars > 0 {
            parts.append(HolidayFormatters.starsText(offer.stars))
        }
        if let rating = HolidayScoring.bayesianRating(for: offer) {
            parts.append(region.hotelScoreLabel(rating))
        }
        parts.append(HolidayFormatters.offersCountText(termsCount))
        return parts.joined(separator: " · ")
    }

    var body: some View {
        SheetShell(detent: $detent) {
            NavigationStack {
                ScrollView(.vertical, showsIndicators: true) {
                    LazyVStack(alignment: .leading, spacing: Theme.Spacing.m) {
                        hotelHeaderCard
                        sortPicker
                        loadingIndicatorRow
                        termsList
                    }
                    .padding(.horizontal, Theme.Spacing.l)
                    .padding(.vertical, Theme.Spacing.m)
                }
                .background(Color(.systemGroupedBackground))
                .navigationTitle("Wszystkie terminy")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Zamknij") { dismiss() }
                    }
                }
                .task(id: group.id) {
                    await fetchAdditionalTermsIfNeeded()
                }
            }
        }
    }

    @ViewBuilder
    private var loadingIndicatorRow: some View {
        if isLoadingTerms {
            HStack(spacing: Theme.Spacing.s) {
                ProgressView()
                Text("Wczytywanie pozostałych terminów…")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, Theme.Spacing.xs)
        }
    }

    private func fetchAdditionalTermsIfNeeded() async {
        guard let loadAdditionalTerms else { return }
        isLoadingTerms = true
        defer { isLoadingTerms = false }
        let fetched = await loadAdditionalTerms()
        guard !Task.isCancelled, !fetched.isEmpty else { return }
        loadedTerms = Self.mergeUniqueTerms(primary: fetched, fallback: group.terms)
    }

    static func mergeUniqueTerms(primary: [HolidayOffer], fallback: [HolidayOffer]) -> [HolidayOffer] {
        var seen: Set<String> = []
        var merged: [HolidayOffer] = []
        merged.reserveCapacity(primary.count + fallback.count)
        for offer in primary where seen.insert(offer.id).inserted {
            merged.append(offer)
        }
        guard merged.isEmpty else { return merged }
        return fallback
    }

    private var hotelHeaderCard: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            HolidayOfferThumbnail(url: primaryOffer.imageURL, size: 56)
                .equatable()
            hotelHeaderDetails
        }
        .padding(Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemGroupedBackground), in: cardShape)
        .overlay(cardShape.stroke(Color.primary.opacity(Self.cardBorderOpacity), lineWidth: 0.5))
    }

    private var hotelHeaderDetails: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            hotelLocationLine
            Text(primaryOffer.hotelName)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.primary)
                .lineLimit(2)
            hotelMetaLine
        }
    }

    private var hotelLocationLine: some View {
        HStack(spacing: 6) {
            HolidayCountryFlagView(country: primaryOffer.country, style: .roundedRect)
                .equatable()
            Text(locationSubtitle)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private var hotelMetaLine: some View {
        let starsText = primaryOffer.stars > 0 ? HolidayFormatters.starsText(primaryOffer.stars) : nil
        let ratingText = HolidayScoring.bayesianRating(for: primaryOffer).map { region.hotelScoreLabel($0) }
        return HStack(spacing: 5) {
            starsTextView(starsText)
            metaSeparator(visible: starsText != nil && ratingText != nil)
            ratingTextView(ratingText)
            metaSeparator(visible: starsText != nil || ratingText != nil)
            Text(HolidayFormatters.offersCountText(displayedTermsCount))
                .font(.caption.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(Color.accentColor)
        }
        .lineLimit(1)
    }

    @ViewBuilder
    private func starsTextView(_ text: String?) -> some View {
        if let text {
            Text(text)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(starColor)
        }
    }

    @ViewBuilder
    private func ratingTextView(_ text: String?) -> some View {
        if let text {
            Text(text)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func metaSeparator(visible: Bool) -> some View {
        if visible {
            Text("·")
                .font(.caption)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
    }

    private var sortPicker: some View {
        Picker("Sortuj terminy", selection: $sortOrder) {
            ForEach(SortOrder.allCases) { order in
                Text(order.title).tag(order)
            }
        }
        .pickerStyle(.segmented)
    }

    private var termsList: some View {
        LazyVStack(spacing: Theme.Spacing.s) {
            ForEach(sortedTerms) { term in
                termRow(term)
            }
        }
    }

    private func termRow(_ term: HolidayOffer) -> some View {
        Button {
            selectTerm(term)
        } label: {
            termRowContent(term)
                .padding(Theme.Spacing.m)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(.secondarySystemGroupedBackground), in: cardShape)
                .overlay(cardShape.stroke(Color.primary.opacity(Self.cardBorderOpacity), lineWidth: 0.5))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(termAccessibilityLabel(for: term))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Otwórz w Safari") {
            onOpenInSafari(term)
        }
        .accessibilityAction(named: "Udostępnij link") {
            shareTerm(term)
        }
    }

    private func termRowContent(_ term: HolidayOffer) -> some View {
        HStack(alignment: .center, spacing: Theme.Spacing.m) {
            termDetailsColumn(term)
            Spacer(minLength: 4)
            termPriceColumn(term)
        }
    }

    private func termDetailsColumn(_ term: HolidayOffer) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            termDateAndDurationLine(term)
            termBoardAndOriginLine(term)
            termOperatorLine(term)
        }
    }

    private func termDateAndDurationLine(_ term: HolidayOffer) -> some View {
        HStack(spacing: 6) {
            Text(Self.formattedDateRange(for: term, referenceYear: referenceYear))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.primary)
            Text("· \(HolidayFormatters.nightsLabel(term.nights))")
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
        .lineLimit(1)
    }

    private func termBoardAndOriginLine(_ term: HolidayOffer) -> some View {
        HStack(spacing: 8) {
            Text(HolidayFormatters.boardLabel(for: term, languageCode: region.languageCode))
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            HStack(spacing: 3) {
                Image(systemName: "airplane")
                    .font(.caption2)
                Text(Self.airportLabel(for: term.originCode, originCityByCode: originCityByCode))
                    .font(.caption.weight(.medium))
            }
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
    }

    private func termOperatorLine(_ term: HolidayOffer) -> some View {
        HStack(spacing: 6) {
            Text(term.operatorName)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            operatorSavingsBadge(term)
        }
    }

    @ViewBuilder
    private func operatorSavingsBadge(_ term: HolidayOffer) -> some View {
        if let savings = HolidayFormatters.operatorSavingsText(for: term, region: region) {
            Text("· \(savings)")
                .font(.caption2.weight(.medium))
                .foregroundStyle(Theme.Palette.priceLow(colorScheme))
                .lineLimit(1)
        }
    }

    private func termPriceColumn(_ term: HolidayOffer) -> some View {
        VStack(alignment: .trailing, spacing: 2) {
            referencePriceLabel(term)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(region.localPrice(term.pricePerPerson))
                    .font(.subheadline.weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(priceColor(for: term))
                Text("/ os.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder
    private func referencePriceLabel(_ term: HolidayOffer) -> some View {
        if term.hasVerifiedDiscount, let reference = term.referencePricePLN {
            Text(region.localPrice(reference))
                .font(.caption2)
                .monospacedDigit()
                .strikethrough()
                .foregroundStyle(.secondary)
        }
    }

    private var locationSubtitle: String {
        [primaryOffer.country, primaryOffer.region]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
    }

    private var starColor: Color {
        colorScheme == .dark
            ? Color(red: 0.85, green: 0.71, blue: 0.36)
            : Color(red: 0.72, green: 0.53, blue: 0.04)
    }

    private func priceColor(for term: HolidayOffer) -> Color {
        term.hasVerifiedDiscount ? Theme.Palette.priceLow(colorScheme) : .primary
    }

    private func selectTerm(_ term: HolidayOffer) {
        Haptics.selection()
        onSelectOffer(term)
        dismiss()
    }

    private func shareTerm(_ term: HolidayOffer) {
        Haptics.selection()
        onShare(term)
        dismiss()
    }

    private func termAccessibilityLabel(for term: HolidayOffer) -> String {
        let dates = Self.formattedDateRange(for: term, referenceYear: referenceYear)
        let nights = HolidayFormatters.nightsLabel(term.nights)
        let board = HolidayFormatters.boardLabel(for: term, languageCode: region.languageCode)
        let airport = Self.airportLabel(for: term.originCode, originCityByCode: originCityByCode)
        let price = region.localPrice(term.pricePerPerson)
        return "\(dates), \(nights), \(board), wylot \(airport), \(term.operatorName), \(price) za osobę"
    }

    private static func compareTerms(
        _ lhs: HolidayOffer,
        _ rhs: HolidayOffer,
        by order: SortOrder
    ) -> Bool {
        switch order {
        case .cheapest:
            return compareCheapest(lhs, rhs)
        case .earliest:
            return compareEarliest(lhs, rhs)
        }
    }

    private static func compareCheapest(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        if lhs.departureDate != rhs.departureDate { return lhs.departureDate < rhs.departureDate }
        return lhs.id < rhs.id
    }

    private static func compareEarliest(_ lhs: HolidayOffer, _ rhs: HolidayOffer) -> Bool {
        if lhs.departureDate != rhs.departureDate { return lhs.departureDate < rhs.departureDate }
        if lhs.pricePerPerson != rhs.pricePerPerson { return lhs.pricePerPerson < rhs.pricePerPerson }
        return lhs.id < rhs.id
    }
}
