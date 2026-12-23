import type { HolidayOfferWire } from '../../../config/holidays';
import { formatPlDate, formatPln, formatPlNumber, slugifyPl } from '../../domain/polish';
import type { FeedItem, GeneratedPage, SeoLinkCard, SeoStat, SeoTable } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import type { ItemListEntry } from '../../render/schema';
import {
  buildAirportCards,
  buildAirportCountriesTable,
  buildAirportsOverviewTable,
  buildBoardComparisonTable,
  buildCountryComparisonTable,
  buildCrossLinkCardsForAirport,
  buildCuratedCountryCards,
  buildThemeCards,
  buildWakacjeCta,
  buildWakacjeJsonLd,
  renderOffersSectionHtml,
} from './components';
import {
  compareBestOffers,
  compareDealOffers,
  compareFamilyOffers,
  maxOfferPrice,
  minAllInclusivePrice,
  minOfferPrice,
  selectDiverseOffers,
  summarizeByMonth,
  type AirportRouteSummary,
  type AirportSummary,
  type CountrySummary,
  type ThemeSummary,
  type WakacjeDataset,
} from './data';
import { buildAirportFaq, buildHubFaq, buildThemeFaq } from './faq';
import {
  formatCountryCountInPl,
  formatCountryCountPl,
  formatCountryCountToPl,
  formatHolidayOfferCountAccusativePl,
  formatOfferCountAccusativePl,
  formatOfferCountPl,
  WAKACJE_AIRPORTS,
  WAKACJE_THEMES,
  type WakacjeThemeId,
  type WakacjeThemeSpec,
} from './grammar';
import {
  airportBreadcrumbs,
  hubBreadcrumbs,
  themeBreadcrumbs,
  WAKACJE_HUB_PATH,
  WAKACJE_MD_PATH,
  wakacjeAirportCountryPath,
  wakacjeAirportPath,
  wakacjeCountryPath,
  wakacjeThemePath,
} from './links';

export function wakacjeUpdatedLabel(dataset: WakacjeDataset): string {
  const modeNote = dataset.isLive
    ? `Dane z ${dataset.sourcesLabel}`
    : 'Przewodnik aktualizowany codziennie';
  return `Aktualizacja: ${formatPlDate(dataset.lastmod)} · ${modeNote}`;
}

export function makeWakacjeFeedItem(title: string, path: string, summary: string, updated: string): FeedItem {
  return { title, path, summary, updated, category: 'wakacje' };
}

function buildHubAnswerBox(dataset: WakacjeDataset): string {
  if (dataset.isLive && dataset.minPrice !== null) {
    const aiPart =
      dataset.allInclusiveMinPrice !== null
        ? `, w tym All Inclusive od ${formatPln(dataset.allInclusiveMinPrice)}`
        : '';
    const dropsPart =
      dataset.verifiedDropCount > 0
        ? ` W zestawieniu znajdziesz także ${formatOfferCountAccusativePl(dataset.verifiedDropCount)} ze zweryfikowanym spadkiem ceny.`
        : '';
    return `Porównaj ${formatHolidayOfferCountAccusativePl(dataset.totalOfferCount)} ${formatCountryCountInPl(dataset.countries.length)} z 17 lotnisk wylotu (15 w Polsce oraz z Berlina i Pragi). Najtańsze pakiety z ${dataset.sourcesLabel} zaczynają się od ${formatPln(dataset.minPrice)} za osobę${aiPart}.${dropsPart} Sprawdź zestawienie kierunków, lotnisk i codziennie odświeżanych okazji.`;
  }
  return `Porównaj wakacje z biur podróży z 17 lotnisk wylotu: 15 lotnisk w Polsce oraz z Berlina i Pragi. Pan Peryskop codziennie zestawia oferty All Inclusive, Last Minute, egzotykę, wycieczki objazdowe i sprawdzone spadki cen z ${dataset.sourcesLabel} — bez reklam i zbędnych pośredników.`;
}

function buildHubStats(dataset: WakacjeDataset): SeoStat[] {
  if (!dataset.isLive || dataset.minPrice === null) {
    return [
      { label: 'Lotniska wylotu', value: String(WAKACJE_AIRPORTS.length), hint: '15 w Polsce + Berlin i Praga' },
      { label: 'Kategorie inspiracji', value: String(WAKACJE_THEMES.length), hint: 'All Inclusive, Last Minute, egzotyka' },
      { label: 'Źródła ofert', value: String(dataset.activeSources.length), hint: dataset.sourcesLabel },
      { label: 'Historia cen', value: '180 dni', hint: 'Weryfikacja prawdziwych spadków' },
    ];
  }
  return [
    {
      label: 'Aktualne oferty',
      value: formatPlNumber(dataset.totalOfferCount),
      hint: `${formatCountryCountPl(dataset.countries.length)} · ${dataset.sourcesLabel}`,
    },
    { label: 'Najniższa cena', value: formatPln(dataset.minPrice), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: dataset.allInclusiveMinPrice !== null ? formatPln(dataset.allInclusiveMinPrice) : '—', hint: 'W tym opcje Ultra i 24h' },
    { label: 'Lotniska wylotu', value: String(WAKACJE_AIRPORTS.length), hint: '15 w Polsce + Berlin i Praga' },
  ];
}

function buildHubBodyHtml(dataset: WakacjeDataset): string {
  if (!dataset.isLive) {
    return '<p>Zestawienie obejmuje 12 najpopularniejszych kierunków urlopowych Polaków, 6 kategorii tematycznych oraz wszystkie 17 lotnisk wylotu. Pobierz bezpłatną aplikację Pan Peryskop na iOS, aby przeglądać pełną listę bieżących pakietów i śledzić 180-dniową historię cen.</p>';
  }
  const topOffers = selectDiverseOffers(dataset.overallTopOffers, 20, compareBestOffers, 1);
  return renderOffersSectionHtml(
    topOffers,
    dataset,
    'Najlepsze okazje i najwyżej ocenione oferty',
    `Aktualne oferty z ${dataset.sourcesLabel} wybrane na podstawie spadków cen i oceny hoteli`,
    'Każdy link kieruje bezpośrednio do zweryfikowanej oferty u partnera z dobranym terminem i lotniskiem wylotu.',
  );
}

function buildHubCardSections(dataset: WakacjeDataset): SeoCardSection[] {
  return [
    {
      heading: 'Wybierz styl wakacji',
      lead: 'Sześć gotowych zestawień odpowiadających najczęstszym sposobom planowania urlopu.',
      cards: buildThemeCards(dataset),
    },
    {
      heading: 'Wakacje według lotniska wylotu',
      lead: '15 lotnisk w Polsce oraz wygodne wyloty przygraniczne z Berlina i Pragi.',
      cards: buildAirportCards(dataset.airports),
    },
  ];
}

function buildHubListItems(countryRows: readonly CountrySummary[]): ItemListEntry[] {
  return countryRows.slice(0, 20).map((country) => ({
    name: `Wakacje ${country.name}`,
    path: wakacjeCountryPath(country.slug),
    description: country.minPrice !== null ? `Oferty od ${formatPln(country.minPrice)}` : undefined,
  }));
}

export function buildHubPage(dataset: WakacjeDataset): GeneratedPage {
  const title = 'Wakacje 2026/2027 — All Inclusive, Last Minute i porównanie cen | Pan Peryskop';
  const h1 = 'Wakacje z Polski, Berlina i Pragi';
  const answerBox = buildHubAnswerBox(dataset);
  const countryRows = dataset.publishedCountries.slice(0, 30);
  const tables: SeoTable[] = [
    buildCountryComparisonTable(
      countryRows,
      dataset,
      dataset.isLive ? 'Porównanie cen wakacji według krajów' : 'Najpopularniejsze kierunki wakacyjne z Polski',
    ),
    buildAirportsOverviewTable(dataset.airports),
  ];
  const html = renderSeoPage({
    path: WAKACJE_HUB_PATH,
    title,
    description: answerBox,
    h1,
    kicker: `Wakacje z biur podróży · ${dataset.sourcesLabel}`,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: hubBreadcrumbs(),
    stats: buildHubStats(dataset),
    bodyHtml: buildHubBodyHtml(dataset),
    tables,
    cardSections: buildHubCardSections(dataset),
    faq: buildHubFaq(dataset),
    cta: buildWakacjeCta(
      'Śledź prawdziwe spadki cen wakacji na iPhone',
      'Porównuj oferty z 17 lotnisk, filtruj po All Inclusive 24h, budżecie i ocenie hotelu oraz sprawdzaj 180-dniową historię cen bez reklam.',
      WAKACJE_HUB_PATH,
    ),
    jsonLd: buildWakacjeJsonLd({
      path: WAKACJE_HUB_PATH,
      name: h1,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: dataset.totalOfferCount,
      lowPrice: dataset.minPrice,
      highPrice: dataset.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: 'Wakacje pakietowe',
      itineraryNames: countryRows.slice(0, 8).map((c) => c.name),
      listName: 'Kierunki wakacyjne w Pan Peryskop',
      listItems: buildHubListItems(countryRows),
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  const feedItem =
    dataset.isLive && dataset.minPrice !== null
      ? makeWakacjeFeedItem(
          `Wakacje od ${formatPln(dataset.minPrice)} — ${formatOfferCountPl(dataset.totalOfferCount)} z 17 lotnisk`,
          WAKACJE_HUB_PATH,
          answerBox,
          dataset.updatedAtIso,
        )
      : undefined;
  return {
    path: WAKACJE_HUB_PATH,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.9,
    title,
    summary: answerBox,
    section: 'wakacje-hub',
    feedItem,
  };
}

function comparatorForTheme(themeId: WakacjeThemeId): (a: HolidayOfferWire, b: HolidayOfferWire) => number {
  if (themeId === 'okazje') return compareDealOffers;
  if (themeId === 'dla-rodzin') return compareFamilyOffers;
  return compareBestOffers;
}

function pushOfferByCountrySlug(bySlug: Map<string, HolidayOfferWire[]>, offer: HolidayOfferWire): void {
  const slug = slugifyPl(offer.c);
  const list = bySlug.get(slug);
  if (list) list.push(offer);
  else bySlug.set(slug, [offer]);
}

function summarizeCountriesForSubset(offers: readonly HolidayOfferWire[], dataset: WakacjeDataset): CountrySummary[] {
  const bySlug = new Map<string, HolidayOfferWire[]>();
  offers.forEach((offer) => pushOfferByCountrySlug(bySlug, offer));
  return Array.from(bySlug.entries())
    .map(([slug, list]) => {
      const parent = dataset.countryBySlug.get(slug);
      return {
        name: parent?.name ?? list[0].c.trim(),
        slug,
        curated: parent?.curated ?? false,
        offers: list,
        offerCount: list.length,
        hotelCount: null,
        minPrice: minOfferPrice(list),
        maxPrice: maxOfferPrice(list),
        allInclusiveMinPrice: minAllInclusivePrice(list),
        topRating: parent?.topRating ?? null,
        months: summarizeByMonth(list),
        regions: [],
        airports: [],
      };
    })
    .sort((a, b) => b.offerCount - a.offerCount || (a.minPrice ?? 0) - (b.minPrice ?? 0));
}

function buildThemeAnswerBox(
  theme: WakacjeThemeSpec,
  themeSummary: ThemeSummary,
  subsetCountries: readonly CountrySummary[],
  dataset: WakacjeDataset,
): string {
  const low = themeSummary.minPrice;
  if (themeSummary.offerCount > 0 && low !== null) {
    const topNames = subsetCountries.slice(0, 4).map((c) => c.name).join(', ');
    const countriesPart = topNames ? ` Najwięcej propozycji znajdziesz w kierunkach: ${topNames}.` : '';
    return `${theme.title}: aktualnie ${formatOfferCountPl(themeSummary.offerCount)} z 17 lotnisk wylotu (15 w Polsce oraz z Berlina i Pragi), z cenami już od ${formatPln(low)} za osobę.${countriesPart} Zestawienie codziennie porównuje pakiety z ${dataset.sourcesLabel}, weryfikując standard hoteli oraz 180-dniową historię zmian cen.`;
  }
  return `${theme.evergreenLead} Wszystkie oferty pochodzą z codziennej aktualizacji ${dataset.sourcesLabel} z wylotem z 15 lotnisk w Polsce oraz z Berlina i Pragi, z kontrolą historii cen z 180 dni.`;
}

function buildThemeStats(
  themeSummary: ThemeSummary,
  subsetCountries: readonly CountrySummary[],
  dataset: WakacjeDataset,
): SeoStat[] {
  const low = themeSummary.minPrice;
  if (themeSummary.offerCount === 0 || low === null) {
    return [
      { label: 'Lotniska wylotu', value: String(WAKACJE_AIRPORTS.length), hint: '15 w Polsce + Berlin i Praga' },
      { label: 'Źródła', value: dataset.sourcesCommaLabel, hint: 'Codzienny przegląd' },
      { label: 'Weryfikacja cen', value: '180 dni', hint: 'Historia bez zawyżonych promocji' },
    ];
  }
  const aiLow = themeSummary.allInclusiveMinPrice;
  const drops = themeSummary.offers.filter((o) => o.dp !== undefined && o.dp >= 10).length;
  const countriesHint =
    subsetCountries.length > 0 ? formatCountryCountPl(subsetCountries.length) : dataset.sourcesLabel;
  return [
    { label: 'Dopasowane oferty', value: formatPlNumber(themeSummary.offerCount), hint: countriesHint },
    { label: 'Najtaniej od', value: formatPln(low), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: aiLow !== null ? formatPln(aiLow) : '—', hint: 'Pełne wyżywienie' },
    { label: 'Spadki cen', value: formatPlNumber(drops), hint: 'Potwierdzone obniżki >= 10%' },
  ];
}

function buildThemeTables(
  theme: WakacjeThemeSpec,
  offers: readonly HolidayOfferWire[],
  subsetCountries: readonly CountrySummary[],
  dataset: WakacjeDataset,
): SeoTable[] {
  const tables: SeoTable[] = [];
  if (subsetCountries.length > 0) {
    tables.push(
      buildCountryComparisonTable(
        subsetCountries.slice(0, 20),
        dataset,
        `${theme.title} — porównanie cen według krajów`,
      ),
    );
  }
  const boardTable = buildBoardComparisonTable(offers, `${theme.title} — ceny według wyżywienia`);
  if (boardTable.rows.length > 1) tables.push(boardTable);
  return tables;
}

function buildThemeCardSections(
  theme: WakacjeThemeSpec,
  subsetCountries: readonly CountrySummary[],
  dataset: WakacjeDataset,
): SeoCardSection[] {
  const sections: SeoCardSection[] = [{ heading: 'Inne kategorie wakacji', cards: buildThemeCards(dataset, theme.id) }];
  if (subsetCountries.length === 0) {
    sections.push({
      heading: 'Popularne kraje wakacyjne',
      cards: buildCuratedCountryCards(dataset.publishedCountries.slice(0, 12), dataset.sourcesLabel),
    });
  }
  return sections;
}

function buildThemeBodyHtml(
  theme: WakacjeThemeSpec,
  offers: readonly HolidayOfferWire[],
  dataset: WakacjeDataset,
): string {
  const topOffers = selectDiverseOffers(offers, 20, comparatorForTheme(theme.id), 1);
  if (topOffers.length === 0) return `<p>${esc(theme.evergreenLead)}</p>`;
  return renderOffersSectionHtml(
    topOffers,
    dataset,
    `Najlepsze oferty: ${theme.title}`,
    `Wybrane pakiety z kategorii ${theme.shortTitle} (${dataset.sourcesLabel})`,
  );
}

export function buildThemePage(theme: WakacjeThemeSpec, dataset: WakacjeDataset, allowFeedItem: boolean): GeneratedPage {
  const path = wakacjeThemePath(theme.id);
  const themeSummary = dataset.themeSummaries[theme.id];
  const offers = themeSummary.offers;
  const low = themeSummary.minPrice;
  const subsetCountries = summarizeCountriesForSubset(offers, dataset);
  const answerBox = buildThemeAnswerBox(theme, themeSummary, subsetCountries, dataset);
  const title = `${theme.title} 2026/2027 — ceny i okazje | Pan Peryskop`;
  const listItems: ItemListEntry[] = subsetCountries.slice(0, 15).map((country) => ({
    name: `${theme.shortTitle}: ${country.name}`,
    path: dataset.publishedCountrySlugs.has(country.slug) ? wakacjeCountryPath(country.slug) : path,
    description: country.minPrice !== null ? `od ${formatPln(country.minPrice)}` : undefined,
  }));
  const html = renderSeoPage({
    path,
    title,
    description: answerBox,
    h1: theme.title,
    kicker: theme.kicker,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: themeBreadcrumbs(theme),
    stats: buildThemeStats(themeSummary, subsetCountries, dataset),
    bodyHtml: buildThemeBodyHtml(theme, offers, dataset),
    tables: buildThemeTables(theme, offers, subsetCountries, dataset),
    cardSections: buildThemeCardSections(theme, subsetCountries, dataset),
    faq: buildThemeFaq(theme, themeSummary, subsetCountries, dataset.sourcesLabel),
    cta: buildWakacjeCta(
      `Filtruj ${theme.shortTitle.toLowerCase()} w aplikacji Pan Peryskop`,
      'Ustaw własne lotnisko, liczbę nocy i budżet w darmowej aplikacji iOS, aby błyskawicznie wyłapywać najlepsze pakiety.',
      path,
    ),
    jsonLd: buildWakacjeJsonLd({
      path,
      name: theme.title,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: themeSummary.offerCount,
      lowPrice: low,
      highPrice: themeSummary.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: theme.touristType,
      itineraryNames: subsetCountries.slice(0, 8).map((c) => c.name),
      listName: `Kierunki: ${theme.title}`,
      listItems,
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  const feedItem =
    allowFeedItem && themeSummary.offerCount > 0 && low !== null
      ? makeWakacjeFeedItem(
          `${theme.title} od ${formatPln(low)} (${formatOfferCountPl(themeSummary.offerCount)})`,
          path,
          answerBox,
          dataset.updatedAtIso,
        )
      : undefined;
  return {
    path,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.85,
    title,
    summary: answerBox,
    section: 'wakacje-theme',
    feedItem,
  };
}

function buildAirportAnswerBox(summary: AirportSummary, dataset: WakacjeDataset): string {
  const { airport } = summary;
  if (summary.offerCount > 0 && summary.minPrice !== null) {
    const topNames = summary.countries.slice(0, 4).map((r) => r.countryName).join(', ');
    const countriesPart =
      summary.countries.length > 0 ? ` ${formatCountryCountToPl(summary.countries.length)}` : '';
    const topNamesPart = topNames ? ` Najpopularniejsze kierunki to ${topNames}.` : '';
    const aiPart =
      summary.allInclusiveMinPrice !== null ? `, a opcje All Inclusive od ${formatPln(summary.allInclusiveMinPrice)}` : '';
    return `Wakacje ${airport.fromPhrase} (${airport.name}, ${airport.code}): aktualnie ${formatOfferCountPl(summary.offerCount)}${countriesPart} od ${formatPln(summary.minPrice)} za osobę${aiPart}.${topNamesPart} Oferty z ${dataset.sourcesLabel} są codziennie porównywane pod kątem cen i ocen hoteli.`;
  }
  const flightHint = airport.flightHref
    ? ' Dodatkowo możesz sprawdzić bezpośrednie tanie loty z tego portu.'
    : ' To wygodne lotnisko wylotowe na wczasy pakietowe i czarterowe.';
  return `Wakacje ${airport.fromPhrase} (${airport.name}, ${airport.code}): porównanie wyjazdów All Inclusive, Last Minute, egzotyki i wycieczek objazdowych z ${dataset.sourcesLabel}.${flightHint} Aktualne pakiety i historię cen z 180 dni sprawdzisz codziennie w aplikacji Pan Peryskop.`;
}

function buildAirportStats(summary: AirportSummary, dataset: WakacjeDataset): SeoStat[] {
  const { airport } = summary;
  if (summary.offerCount === 0 || summary.minPrice === null) {
    return [
      { label: 'Lotnisko', value: airport.code, hint: airport.name },
      { label: 'Kierunki', value: 'Europa i świat', hint: 'Czartery i pakiety' },
      { label: 'Źródła', value: dataset.sourcesCommaLabel, hint: 'Codzienna aktualizacja' },
    ];
  }
  return [
    { label: 'Oferty z tego portu', value: formatPlNumber(summary.offerCount), hint: `${airport.name} (${airport.code})` },
    { label: 'Najtaniej od', value: formatPln(summary.minPrice), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: summary.allInclusiveMinPrice !== null ? formatPln(summary.allInclusiveMinPrice) : '—', hint: 'Pełne wyżywienie' },
    { label: 'Dostępne kraje', value: String(summary.countries.length), hint: 'Bezpośrednie i pakietowe' },
  ];
}

function buildTopAirportRouteCards(summary: AirportSummary, dataset: WakacjeDataset): SeoLinkCard[] {
  return summary.countries
    .filter((route) => dataset.publishedAirportCountryKeys.has(route.key))
    .slice(0, 12)
    .map((route) => ({
      title: `${route.countryName} ${summary.airport.fromPhrase}`,
      href: wakacjeAirportCountryPath(summary.airport.slug, route.countrySlug),
      meta: `od ${formatPln(route.minPrice)} · ${formatOfferCountPl(route.offerCount)}`,
      description:
        route.allInclusiveMinPrice !== null
          ? `All Inclusive od ${formatPln(route.allInclusiveMinPrice)}.`
          : `Porównanie ofert z lotniska ${summary.airport.name}.`,
      badge: summary.airport.code,
    }));
}

function resolveAirportListItemPath(route: AirportRouteSummary, dataset: WakacjeDataset, fallbackPath: string): string {
  if (dataset.publishedAirportCountryKeys.has(route.key)) {
    return wakacjeAirportCountryPath(route.airport.slug, route.countrySlug);
  }
  if (dataset.publishedCountrySlugs.has(route.countrySlug)) return wakacjeCountryPath(route.countrySlug);
  return fallbackPath;
}

function buildAirportBodyHtml(summary: AirportSummary, dataset: WakacjeDataset): string {
  const { airport } = summary;
  const topOffers = selectDiverseOffers(summary.offers, 18, compareBestOffers, 1);
  if (topOffers.length > 0) {
    return renderOffersSectionHtml(
      topOffers,
      dataset,
      `Najlepsze oferty wakacji ${airport.fromPhrase}`,
      `Wybrane pakiety z wylotem z lotniska ${airport.name} (${airport.code})`,
    );
  }
  return `<p>Zestawienie obejmuje wszystkie kierunki pakietowe z lotniska ${esc(airport.name)} (${esc(airport.code)}) w ofertach ${esc(dataset.sourcesLabel)}. Wybierz popularny kraj poniżej lub otwórz aplikację Pan Peryskop na iOS, aby filtrować wyloty ${esc(airport.fromPhrase)} według daty i budżetu.</p>`;
}

function buildAirportTables(summary: AirportSummary, dataset: WakacjeDataset): SeoTable[] {
  const tables: SeoTable[] = [];
  if (summary.countries.length > 0) tables.push(buildAirportCountriesTable(summary, dataset));
  const boardTable = buildBoardComparisonTable(summary.offers, `Wyżywienie na wylotach ${summary.airport.fromPhrase}`);
  if (boardTable.rows.length > 1) tables.push(boardTable);
  return tables;
}

function buildAirportCardSections(summary: AirportSummary, dataset: WakacjeDataset): SeoCardSection[] {
  const { airport } = summary;
  const routeCards = buildTopAirportRouteCards(summary, dataset);
  const firstSection: SeoCardSection =
    routeCards.length > 0
      ? {
          heading: `Najpopularniejsze kierunki ${airport.fromPhrase}`,
          lead: 'Dedykowane zestawienia cen i hoteli dla konkretnych połączeń z tego lotniska.',
          cards: routeCards,
        }
      : {
          heading: 'Popularne kraje wakacyjne',
          cards: buildCuratedCountryCards(dataset.publishedCountries.slice(0, 8), dataset.sourcesLabel),
        };
  return [
    firstSection,
    {
      heading: 'Powiązane przewodniki i tanie loty',
      cards: buildCrossLinkCardsForAirport(airport, dataset.sourcesLabel),
    },
  ];
}

export function buildAirportPage(summary: AirportSummary, dataset: WakacjeDataset): GeneratedPage {
  const { airport } = summary;
  const path = wakacjeAirportPath(airport.slug);
  const h1 = `Wakacje ${airport.fromPhrase}`;
  const title = `${h1} (${airport.code}) — All Inclusive i Last Minute | Pan Peryskop`;
  const answerBox = buildAirportAnswerBox(summary, dataset);
  const listItems: ItemListEntry[] = summary.countries.slice(0, 15).map((route) => ({
    name: `Wakacje ${route.countryName} ${airport.fromPhrase}`,
    path: resolveAirportListItemPath(route, dataset, path),
    description: `od ${formatPln(route.minPrice)}`,
  }));
  const html = renderSeoPage({
    path,
    title,
    description: answerBox,
    h1,
    kicker: `Lotnisko wylotu: ${airport.name} (${airport.code})`,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: airportBreadcrumbs(airport),
    stats: buildAirportStats(summary, dataset),
    bodyHtml: buildAirportBodyHtml(summary, dataset),
    tables: buildAirportTables(summary, dataset),
    cardSections: buildAirportCardSections(summary, dataset),
    faq: buildAirportFaq(summary),
    cta: buildWakacjeCta(
      `Śledź wyloty ${airport.fromPhrase} w aplikacji Pan Peryskop`,
      `Ustaw ${airport.name} (${airport.code}) jako domyślne lotnisko w iOS i przeglądaj codzienne spadki cen bez reklam.`,
      path,
    ),
    jsonLd: buildWakacjeJsonLd({
      path,
      name: h1,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: summary.offerCount,
      lowPrice: summary.minPrice,
      highPrice: summary.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: `Wylot ${airport.fromPhrase}`,
      itineraryNames: summary.countries.slice(0, 8).map((c) => c.countryName),
      listName: `Kierunki wakacyjne ${airport.fromPhrase}`,
      listItems,
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  return {
    path,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.8,
    title,
    summary: answerBox,
    section: 'wakacje-airport',
  };
}
