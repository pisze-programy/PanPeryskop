import { formatPlMonth, formatPln, formatPlNumber } from '../../domain/polish';
import type { GeneratedPage, SeoLinkCard, SeoStat, SeoTable } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import type { ItemListEntry } from '../../render/schema';
import {
  buildAirportsOverviewTable,
  buildBoardComparisonTableFromSummaries,
  buildCountryAirportsTable,
  buildCuratedCountryCards,
  buildRegionsTable,
  buildWakacjeCta,
  buildWakacjeJsonLd,
  formatRatingText,
  renderOffersSectionHtml,
} from './components';
import {
  buildRegionsForCountry,
  cheapestMonthFromSummaries,
  compareBestOffers,
  selectDiverseOffers,
  type AirportRouteSummary,
  type CountrySummary,
  type RegionSummary,
  type WakacjeDataset,
} from './data';
import { buildAirportCountryFaq, buildCountryFaq, buildRegionFaq } from './faq';
import {
  countryGrammarFor,
  countryHeadingLabel,
  countryInPhrase,
  countryToPhrase,
  formatAirportCountFromPl,
  formatOfferCountPl,
  formatRegionCountPl,
  WAKACJE_AIRPORTS,
} from './grammar';
import { makeWakacjeFeedItem, wakacjeUpdatedLabel } from './hubPages';
import {
  airportCountryBreadcrumbs,
  countryBreadcrumbs,
  regionBreadcrumbs,
  WAKACJE_MD_PATH,
  wakacjeAirportCountryPath,
  wakacjeAirportPath,
  wakacjeCountryPath,
  wakacjeRegionPath,
} from './links';

function buildCountryAnswerBox(country: CountrySummary, dataset: WakacjeDataset): string {
  const inPhrase = countryInPhrase(country.name, country.slug);
  const toPhrase = countryToPhrase(country.name, country.slug);
  const grammar = countryGrammarFor(country.name, country.slug);
  if (country.offerCount > 0 && country.minPrice !== null) {
    const aiPart =
      country.allInclusiveMinPrice !== null
        ? `, w tym All Inclusive od ${formatPln(country.allInclusiveMinPrice)}`
        : ' za osobę z przelotem';
    const airportsPart =
      country.airports.length > 0 ? ` ${formatAirportCountFromPl(country.airports.length)}` : '';
    const regionPart =
      country.regions.length > 0
        ? ` Najpopularniejsze regiony to ${country.regions.slice(0, 3).map((r) => r.name).join(', ')}.`
        : '';
    return `Wakacje ${inPhrase}: aktualnie ${formatOfferCountPl(country.offerCount)}${airportsPart} w cenach od ${formatPln(country.minPrice)}${aiPart}.${regionPart} Sprawdź codzienne porównanie regionów, lotnisk wylotu, standardu hoteli oraz opcji wyżywienia na podstawie ofert z ${dataset.sourcesLabel}.`;
  }
  const regionsText =
    grammar && grammar.popularRegions.length > 0
      ? ` Najchętniej wybierane regiony to ${grammar.popularRegions.join(', ')}.`
      : '';
  const seasonText = grammar ? ` Najlepszy sezon wyjazdowy: ${grammar.bestMonths}.` : '';
  return `Wakacje ${inPhrase}: ${grammar?.evergreenSummary ?? `Wyjazdy zorganizowane ${toPhrase} ${formatAirportCountFromPl(WAKACJE_AIRPORTS.length)} wylotu.`}${regionsText}${seasonText} Porównuj codzienne oferty z ${dataset.sourcesLabel} w aplikacji Pan Peryskop.`;
}

function buildCountryStats(country: CountrySummary, dataset: WakacjeDataset): SeoStat[] {
  const grammar = countryGrammarFor(country.name, country.slug);
  if (country.offerCount === 0 || country.minPrice === null) {
    return [
      { label: 'Najlepszy sezon', value: grammar?.bestMonths ?? 'Cały rok', hint: 'Klimat i czartery' },
      { label: 'Lotniska wylotu', value: String(WAKACJE_AIRPORTS.length), hint: '15 w Polsce + Berlin i Praga' },
      { label: 'Źródła', value: dataset.sourcesCommaLabel, hint: 'Codzienna aktualizacja' },
    ];
  }
  const airportsCount = country.airports.length > 0 ? country.airports.length : dataset.activeOriginCount;
  return [
    { label: 'Aktualne oferty', value: formatPlNumber(country.offerCount), hint: formatRegionCountPl(country.regions.length) },
    { label: 'Najtaniej od', value: formatPln(country.minPrice), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: country.allInclusiveMinPrice !== null ? formatPln(country.allInclusiveMinPrice) : '—', hint: 'Pełne wyżywienie' },
    { label: 'Lotniska wylotu', value: String(airportsCount), hint: `Najlepsza ocena: ${formatRatingText(country.topRating)}` },
  ];
}

function buildPublishedRegionCards(country: CountrySummary, dataset: WakacjeDataset): SeoLinkCard[] {
  return country.regions
    .filter((region) => dataset.publishedRegionKeys.has(region.key))
    .slice(0, 12)
    .map((region) => ({
      title: region.name,
      href: wakacjeRegionPath(country.slug, region.slug),
      meta: `od ${formatPln(region.minPrice)} · ${formatOfferCountPl(region.offerCount)}`,
      description:
        region.allInclusiveMinPrice !== null
          ? `All Inclusive od ${formatPln(region.allInclusiveMinPrice)} · wyloty ${formatAirportCountFromPl(region.airports.length)}.`
          : `Wyloty ${formatAirportCountFromPl(region.airports.length)}.`,
    }));
}

function buildCountryBodyHtml(country: CountrySummary, h1: string, dataset: WakacjeDataset): string {
  const topOffers = selectDiverseOffers(country.offers, 16, compareBestOffers, 1);
  if (topOffers.length > 0) {
    return renderOffersSectionHtml(
      topOffers,
      dataset,
      `Najlepsze oferty: ${h1}`,
      `Wybrane hotele i pakiety ${countryInPhrase(country.name, country.slug)} z ${dataset.sourcesLabel}`,
    );
  }
  const grammar = countryGrammarFor(country.name, country.slug);
  const summaryText = grammar?.evergreenSummary ?? `Zestawienie ofert wyjazdowych ${countryToPhrase(country.name, country.slug)}.`;
  if (!grammar || grammar.popularRegions.length === 0) return `<p>${esc(summaryText)}</p>`;
  return `<p>${esc(summaryText)} Popularne regiony: ${esc(grammar.popularRegions.join(', '))}.</p>`;
}

function buildCountryTables(country: CountrySummary, dataset: WakacjeDataset): SeoTable[] {
  const tables: SeoTable[] = [];
  if (country.regions.length > 0) tables.push(buildRegionsTable(country.regions, country.name, dataset));
  tables.push(
    country.airports.length > 0
      ? buildCountryAirportsTable(country.airports, country.name, dataset)
      : buildAirportsOverviewTable(dataset.airports),
  );
  const boardTable = buildBoardComparisonTableFromSummaries(
    country.boards,
    `${country.name} — porównanie cen All Inclusive, HB, BB i innych opcji`,
  );
  if (boardTable.rows.length > 0) tables.push(boardTable);
  return tables;
}

function buildCountryCardSections(country: CountrySummary, dataset: WakacjeDataset): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  const regionCards = buildPublishedRegionCards(country, dataset);
  if (regionCards.length > 0) sections.push({ heading: `Przewodniki po regionach: ${country.name}`, cards: regionCards });
  const siblings = buildCuratedCountryCards(
    dataset.publishedCountries.filter((other) => other.slug !== country.slug).slice(0, 6),
    dataset.sourcesLabel,
  );
  sections.push({ heading: 'Inne popularne kierunki wakacyjne', cards: siblings });
  return sections;
}

function resolveCountryItineraryNames(country: CountrySummary): string[] {
  if (country.regions.length > 0) return country.regions.slice(0, 8).map((r) => r.name);
  const grammar = countryGrammarFor(country.name, country.slug);
  if (grammar && grammar.popularRegions.length > 0) return [...grammar.popularRegions];
  return [country.name];
}

export function buildCountryPage(
  country: CountrySummary,
  dataset: WakacjeDataset,
  allowFeedItem: boolean,
): GeneratedPage {
  const path = wakacjeCountryPath(country.slug);
  const h1 = countryHeadingLabel(country.name, country.slug);
  const title = `${h1} 2026/2027 — ceny, regiony i oferty | Pan Peryskop`;
  const answerBox = buildCountryAnswerBox(country, dataset);
  const listItems: ItemListEntry[] = country.regions.slice(0, 15).map((region) => ({
    name: `${region.name} (${country.name})`,
    path: dataset.publishedRegionKeys.has(region.key) ? wakacjeRegionPath(country.slug, region.slug) : path,
    description: `od ${formatPln(region.minPrice)}`,
  }));
  const html = renderSeoPage({
    path,
    title,
    description: answerBox,
    h1,
    kicker: `Kierunek wakacyjny · ${country.name}`,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: countryBreadcrumbs(country.name),
    stats: buildCountryStats(country, dataset),
    bodyHtml: buildCountryBodyHtml(country, h1, dataset),
    tables: buildCountryTables(country, dataset),
    cardSections: buildCountryCardSections(country, dataset),
    faq: buildCountryFaq(country, dataset.sourcesLabel),
    cta: buildWakacjeCta(
      `Monitoruj ceny wyjazdów ${countryToPhrase(country.name, country.slug)}`,
      'W darmowej aplikacji Pan Peryskop na iOS porównasz hotele, sprawdzisz oceny i zobaczysz prawdziwe obniżki z ostatnich 30 dni.',
      path,
    ),
    jsonLd: buildWakacjeJsonLd({
      path,
      name: h1,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: country.offerCount,
      lowPrice: country.minPrice,
      highPrice: country.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: `Wakacje ${country.name}`,
      itineraryNames: resolveCountryItineraryNames(country),
      listName: `Regiony wakacyjne: ${country.name}`,
      listItems,
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  const feedItem =
    allowFeedItem && country.offerCount > 0 && country.minPrice !== null
      ? makeWakacjeFeedItem(`${h1} od ${formatPln(country.minPrice)} (${formatOfferCountPl(country.offerCount)})`, path, answerBox, dataset.updatedAtIso)
      : undefined;
  return {
    path,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.8,
    title,
    summary: answerBox,
    section: 'wakacje-country',
    feedItem,
  };
}

function buildRegionAnswerBox(region: RegionSummary, dataset: WakacjeDataset): string {
  const aiPart =
    region.allInclusiveMinPrice !== null ? `, w tym All Inclusive od ${formatPln(region.allInclusiveMinPrice)}` : '';
  const bestMonth = cheapestMonthFromSummaries(region.months);
  const monthPart = bestMonth ? ` Najniższe stawki widać obecnie w terminie ${formatPlMonth(bestMonth.yearMonth)}.` : '';
  return `Wakacje w regionie ${region.name} (${region.countryName}): aktualnie ${formatOfferCountPl(region.offerCount)} ${formatAirportCountFromPl(region.airports.length)} w cenach od ${formatPln(region.minPrice)} za osobę${aiPart}.${monthPart} Porównaj sprawdzone hotele, standard wyżywienia i bezpośrednie linki do ofert z ${dataset.sourcesLabel}.`;
}

function buildRegionTables(region: RegionSummary, dataset: WakacjeDataset): SeoTable[] {
  const tables: SeoTable[] = [];
  const boardTable = buildBoardComparisonTableFromSummaries(region.boards, `${region.name} — ceny według wyżywienia`);
  if (boardTable.rows.length > 0) tables.push(boardTable);
  const parentCountry = dataset.countryBySlug.get(region.countrySlug);
  const regionAirports = parentCountry
    ? parentCountry.airports.filter((route) => region.airports.includes(route.airport.code))
    : [];
  if (regionAirports.length > 0) tables.push(buildCountryAirportsTable(regionAirports, region.countryName, dataset));
  return tables;
}

function buildRegionCardSections(region: RegionSummary, dataset: WakacjeDataset): SeoCardSection[] {
  const parentCountry = dataset.countryBySlug.get(region.countrySlug);
  const siblingCards: SeoLinkCard[] = (parentCountry?.regions ?? [])
    .filter((other) => other.slug !== region.slug && dataset.publishedRegionKeys.has(other.key))
    .slice(0, 8)
    .map((other) => ({
      title: other.name,
      href: wakacjeRegionPath(other.countrySlug, other.slug),
      meta: `od ${formatPln(other.minPrice)} · ${formatOfferCountPl(other.offerCount)}`,
      description: `Region w kraju ${other.countryName}.`,
    }));
  if (siblingCards.length === 0) return [];
  return [{ heading: `Inne regiony: ${region.countryName}`, cards: siblingCards }];
}

function buildRegionStats(region: RegionSummary): SeoStat[] {
  return [
    { label: 'Oferty w regionie', value: formatPlNumber(region.offerCount), hint: region.countryName },
    { label: 'Najtaniej od', value: formatPln(region.minPrice), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: region.allInclusiveMinPrice !== null ? formatPln(region.allInclusiveMinPrice) : '—', hint: 'Pełne wyżywienie' },
    { label: 'Lotniska wylotu', value: String(region.airports.length), hint: `Ocena do ${formatRatingText(region.topRating)}` },
  ];
}

export function buildRegionPage(region: RegionSummary, dataset: WakacjeDataset): GeneratedPage {
  const path = wakacjeRegionPath(region.countrySlug, region.slug);
  const hasCountryPage = dataset.publishedCountrySlugs.has(region.countrySlug);
  const h1 = `Wakacje: ${region.name} (${region.countryName})`;
  const title = `Wakacje ${region.name}, ${region.countryName} — ceny i oferty | Pan Peryskop`;
  const answerBox = buildRegionAnswerBox(region, dataset);
  const topOffers = selectDiverseOffers(region.offers, 16, compareBestOffers, 1);
  const html = renderSeoPage({
    path,
    title,
    description: answerBox,
    h1,
    kicker: `Region wakacyjny · ${region.countryName}`,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: regionBreadcrumbs(region.countryName, region.countrySlug, region.name, hasCountryPage),
    stats: buildRegionStats(region),
    bodyHtml: renderOffersSectionHtml(
      topOffers,
      dataset,
      `Najlepsze oferty w regionie ${region.name}`,
      `Aktualne hotele i pakiety: ${region.name} (${region.countryName})`,
    ),
    tables: buildRegionTables(region, dataset),
    cardSections: buildRegionCardSections(region, dataset),
    faq: buildRegionFaq(region, dataset.sourcesLabel),
    cta: buildWakacjeCta(
      `Śledź ceny hoteli w regionie ${region.name}`,
      `Porównuj oferty z ${dataset.sourcesLabel}, filtruj po wyżywieniu i ocenie gości w bezpłatnej aplikacji Pan Peryskop na iOS.`,
      path,
    ),
    jsonLd: buildWakacjeJsonLd({
      path,
      name: h1,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: region.offerCount,
      lowPrice: region.minPrice,
      highPrice: region.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: `Wakacje ${region.name}`,
      itineraryNames: [region.name, region.countryName],
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  return {
    path,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.7,
    title,
    summary: answerBox,
    section: 'wakacje-region',
  };
}

function buildAirportCountryAnswerBox(
  route: AirportRouteSummary,
  routeRegions: readonly RegionSummary[],
  dataset: WakacjeDataset,
): string {
  const { airport, countryName, countrySlug } = route;
  const toPhrase = countryToPhrase(countryName, countrySlug);
  const aiPart =
    route.allInclusiveMinPrice !== null ? `, a pakiety All Inclusive od ${formatPln(route.allInclusiveMinPrice)}` : '';
  const regionsPart =
    routeRegions.length > 0 ? ` Dostępne regiony: ${routeRegions.slice(0, 3).map((r) => r.name).join(', ')}.` : '';
  return `Wakacje ${toPhrase} ${airport.fromPhrase} (${airport.name}, ${airport.code}): aktualnie ${formatOfferCountPl(route.offerCount)} w cenach od ${formatPln(route.minPrice)} za osobę${aiPart}.${regionsPart} Zestawienie obejmuje zweryfikowane oferty z ${dataset.sourcesLabel} z codzienną kontrolą zmian cen i standardu hoteli.`;
}

function buildAirportCountryNavCards(route: AirportRouteSummary, dataset: WakacjeDataset): SeoLinkCard[] {
  const { airport, countryName, countrySlug } = route;
  const cards: SeoLinkCard[] = [
    {
      title: `Wszystkie wakacje ${airport.fromPhrase}`,
      href: wakacjeAirportPath(airport.slug),
      meta: `${airport.name} (${airport.code})`,
      description: `Porównaj wszystkie kierunki z lotniska ${airport.name}.`,
    },
  ];
  if (dataset.publishedCountrySlugs.has(countrySlug)) {
    cards.push({
      title: countryHeadingLabel(countryName, countrySlug),
      href: wakacjeCountryPath(countrySlug),
      meta: 'Wszystkie lotniska wylotu',
      description: `Sprawdź ceny wyjazdów ${countryToPhrase(countryName, countrySlug)} z pozostałych portów.`,
    });
  }
  if (airport.flightHref) {
    cards.push({
      title: `Tanie loty ${airport.fromPhrase}`,
      href: airport.flightHref,
      meta: 'Ryanair i Wizz Air',
      description: `Zobacz bezpośrednie połączenia lotnicze z lotniska ${airport.name}.`,
    });
  }
  return cards;
}

function findSummaryRouteRegions(
  route: AirportRouteSummary,
  dataset: WakacjeDataset,
): RegionSummary[] {
  if (!dataset.holidaySummary?.byRegion) return [];
  const parentCountry = dataset.countryBySlug.get(route.countrySlug);
  return (parentCountry?.regions ?? []).filter((region) =>
    region.airports.includes(route.airport.code),
  );
}

function resolveAirportCountryRegions(
  route: AirportRouteSummary,
  dataset: WakacjeDataset,
): RegionSummary[] {
  const fromSummary = findSummaryRouteRegions(route, dataset);
  if (fromSummary.length > 0) return fromSummary;
  return buildRegionsForCountry(route.countryName, route.countrySlug, route.offers);
}

function buildAirportCountryTables(
  route: AirportRouteSummary,
  routeRegions: readonly RegionSummary[],
  dataset: WakacjeDataset,
): SeoTable[] {
  const tables: SeoTable[] = [];
  if (routeRegions.length > 0 && route.offers.length >= route.offerCount) {
    tables.push(buildRegionsTable(routeRegions, `${route.countryName} (wylot ${route.airport.fromPhrase})`, dataset));
  }
  const boardTable = buildBoardComparisonTableFromSummaries(
    route.boards,
    `${route.countryName} ${route.airport.fromPhrase} — ceny według wyżywienia`,
  );
  if (boardTable.rows.length > 0) tables.push(boardTable);
  return tables;
}

function buildRouteRegionCards(
  routeRegions: readonly RegionSummary[],
  dataset: WakacjeDataset,
): SeoLinkCard[] {
  return routeRegions
    .filter((region) => dataset.publishedRegionKeys.has(region.key))
    .slice(0, 8)
    .map((region) => ({
      title: region.name,
      href: wakacjeRegionPath(region.countrySlug, region.slug),
      meta: `od ${formatPln(region.minPrice)} · ${formatOfferCountPl(region.offerCount)}`,
      description: `Region w kraju ${region.countryName}.`,
    }));
}

function buildRouteRegionSection(
  route: AirportRouteSummary,
  routeRegions: readonly RegionSummary[],
  dataset: WakacjeDataset,
): SeoCardSection | null {
  if (!dataset.holidaySummary?.byRegion) return null;
  const regionCards = buildRouteRegionCards(routeRegions, dataset);
  if (regionCards.length === 0) return null;
  return { heading: `Popularne regiony: ${route.countryName}`, cards: regionCards };
}

function buildAirportCountryCardSections(
  route: AirportRouteSummary,
  routeRegions: readonly RegionSummary[],
  dataset: WakacjeDataset,
): SeoCardSection[] {
  const { airport, countrySlug } = route;
  const airportSummary = dataset.airportByCode.get(airport.code);
  const siblingRoutes = (airportSummary?.countries ?? [])
    .filter((other) => other.countrySlug !== countrySlug && dataset.publishedAirportCountryKeys.has(other.key))
    .slice(0, 6)
    .map((other): SeoLinkCard => ({
      title: `${other.countryName} ${airport.fromPhrase}`,
      href: wakacjeAirportCountryPath(airport.slug, other.countrySlug),
      meta: `od ${formatPln(other.minPrice)} · ${formatOfferCountPl(other.offerCount)}`,
      badge: airport.code,
    }));
  const sections: SeoCardSection[] = [{ heading: 'Powiązane zestawienia', cards: buildAirportCountryNavCards(route, dataset) }];
  const regionSection = buildRouteRegionSection(route, routeRegions, dataset);
  if (regionSection) sections.push(regionSection);
  if (siblingRoutes.length > 0) sections.push({ heading: `Inne kierunki ${airport.fromPhrase}`, cards: siblingRoutes });
  return sections;
}

function buildAirportCountryStats(route: AirportRouteSummary, routeRegions: readonly RegionSummary[]): SeoStat[] {
  return [
    { label: 'Oferty na trasie', value: formatPlNumber(route.offerCount), hint: `${route.airport.shortName} → ${route.countryName}` },
    { label: 'Najtaniej od', value: formatPln(route.minPrice), hint: 'Za osobę z przelotem' },
    { label: 'All Inclusive od', value: route.allInclusiveMinPrice !== null ? formatPln(route.allInclusiveMinPrice) : '—', hint: 'Pełne wyżywienie' },
    { label: 'Regiony', value: String(routeRegions.length), hint: `Ocena do ${formatRatingText(route.topRating)}` },
  ];
}

export function buildAirportCountryPage(route: AirportRouteSummary, dataset: WakacjeDataset): GeneratedPage {
  const { airport, countryName, countrySlug } = route;
  const path = wakacjeAirportCountryPath(airport.slug, countrySlug);
  const h1 = `Wakacje ${countryName} ${airport.fromPhrase}`;
  const title = `${h1} (${airport.code}) — ceny i All Inclusive | Pan Peryskop`;
  const routeRegions = resolveAirportCountryRegions(route, dataset);
  const answerBox = buildAirportCountryAnswerBox(route, routeRegions, dataset);
  const topOffers = selectDiverseOffers(route.offers, 16, compareBestOffers, 1);
  const html = renderSeoPage({
    path,
    title,
    description: answerBox,
    h1,
    kicker: `Wylot ${airport.fromPhrase} (${airport.code}) · ${countryName}`,
    answerBox,
    updatedLabel: wakacjeUpdatedLabel(dataset),
    breadcrumbs: airportCountryBreadcrumbs(airport, countryName),
    stats: buildAirportCountryStats(route, routeRegions),
    bodyHtml: renderOffersSectionHtml(
      topOffers,
      dataset,
      `Najlepsze oferty: ${countryName} ${airport.fromPhrase}`,
      `Aktualne pakiety z lotniska ${airport.name} (${airport.code}) ${countryToPhrase(countryName, countrySlug)}`,
    ),
    tables: buildAirportCountryTables(route, routeRegions, dataset),
    cardSections: buildAirportCountryCardSections(route, routeRegions, dataset),
    faq: buildAirportCountryFaq(route, dataset.sourcesLabel),
    cta: buildWakacjeCta(
      `Śledź ceny ${countryToPhrase(countryName, countrySlug)} ${airport.fromPhrase}`,
      'Zapisz ulubione lotnisko i kierunek w darmowej aplikacji Pan Peryskop na iOS, aby nie przegapić obniżek cen.',
      path,
    ),
    jsonLd: buildWakacjeJsonLd({
      path,
      name: h1,
      description: answerBox,
      lastmod: dataset.lastmod,
      offerCount: route.offerCount,
      lowPrice: route.minPrice,
      highPrice: route.maxPrice,
      sourcesLabel: dataset.sourcesCommaLabel,
      touristType: `${countryName} ${airport.fromPhrase}`,
      itineraryNames: routeRegions.slice(0, 6).map((r) => r.name),
    }),
    mdHref: WAKACJE_MD_PATH,
  });
  return {
    path,
    html,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.7,
    title,
    summary: answerBox,
    section: 'wakacje-route',
  };
}
