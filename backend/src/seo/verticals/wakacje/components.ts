import { holidayProviderDisplayName, isHolidaySourceHost } from '../../../config/holidayProviders';
import { HOLIDAY_SIGNAL_LOWEST_30D } from '../../../config/holidaySignals';
import type { HolidayOfferWire } from '../../../config/holidays';
import { formatPlDateShort, formatPln, formatPlNumber, pluralPl, slugifyPl } from '../../domain/polish';
import type { SeoCtaConfig, SeoLinkCard, SeoTable, SeoTableCell } from '../../domain/types';
import { esc } from '../../render/escape';
import {
  aggregateOfferSchema,
  collectionPageSchema,
  itemListSchema,
  tripOfferSchema,
  type ItemListEntry,
} from '../../render/schema';
import {
  offerArbitrageSaving,
  safeOfferLaunchUrl,
  summarizeByBoard,
  type AirportRouteSummary,
  type AirportSummary,
  type BoardPriceSummary,
  type CountrySummary,
  type RegionSummary,
  type ThemeSummary,
  type WakacjeDataset,
} from './data';
import {
  boardLabelForGroup,
  boardLabelForOffer,
  countryGrammarFor,
  countryToPhrase,
  formatNightCountPl,
  formatOfferCountPl,
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_THEMES,
  type WakacjeAirportMeta,
} from './grammar';
import { formatHolidaySourcesComma } from '../../domain/holidaySources';
import {
  WAKACJE_CTA_CAMPAIGN,
  WAKACJE_HUB_PATH,
  wakacjeAirportCountryPath,
  wakacjeAirportPath,
  wakacjeCountryPath,
  wakacjeRegionPath,
  wakacjeThemePath,
} from './links';

const OUTBOUND_LINK_REL = 'nofollow sponsored noopener noreferrer';

export interface WakacjeJsonLdOptions {
  path: string;
  name: string;
  description: string;
  lastmod: string;
  offerCount: number;
  lowPrice: number | null;
  highPrice: number | null;
  sourcesLabel?: string;
  touristType?: string;
  itineraryNames?: string[];
  listName?: string;
  listItems?: ItemListEntry[];
}

export function formatRatingText(rating: number | null | undefined, reviews?: number): string {
  if (rating === null || rating === undefined) return '—';
  const formatted = rating.toFixed(1).replace('.', ',');
  if (reviews && reviews > 0) return `${formatted}/5 (${formatPlNumber(reviews)})`;
  return `${formatted}/5`;
}

function formatStarsAndRating(offer: HolidayOfferWire): string {
  const stars = offer.s > 0 ? `${offer.s}★` : '—';
  if (offer.rt === undefined || offer.rt === null || !Number.isFinite(offer.rt) || offer.rt <= 0) {
    return stars;
  }
  const rating = offer.rt.toFixed(1).replace('.', ',');
  return offer.s > 0 ? `${stars} · ${rating}/5` : `${rating}/5`;
}

function renderHotelCell(offer: HolidayOfferWire): string {
  const launchUrl = safeOfferLaunchUrl(offer);
  const nameHtml = launchUrl
    ? `<a href="${esc(launchUrl)}" rel="${OUTBOUND_LINK_REL}" target="_blank">${esc(offer.h)}</a>`
    : `<span>${esc(offer.h)}</span>`;
  const sourceLabel = isHolidaySourceHost(offer.sh)
    ? holidayProviderDisplayName(offer.sh)
    : String(offer.sh);
  const meta = offer.o ? `${offer.o} · ${sourceLabel}` : sourceLabel;
  return `${nameHtml}<br /><span class="muted">${esc(meta)}</span>`;
}

function renderDestinationCell(offer: HolidayOfferWire, dataset: WakacjeDataset): string {
  const countrySlug = slugifyPl(offer.c);
  const regionSlug = slugifyPl(offer.r);
  const regionKey = `${countrySlug}/${regionSlug}`;
  const countryHtml = dataset.publishedCountrySlugs.has(countrySlug)
    ? `<a href="${esc(wakacjeCountryPath(countrySlug))}">${esc(offer.c)}</a>`
    : esc(offer.c);
  const regionHtml = dataset.publishedRegionKeys.has(regionKey)
    ? `<a href="${esc(wakacjeRegionPath(countrySlug, regionSlug))}">${esc(offer.r)}</a>`
    : esc(offer.r);
  return `${countryHtml}<br /><span class="muted">${regionHtml}</span>`;
}

function renderAirportCell(offer: HolidayOfferWire): string {
  const airport = WAKACJE_AIRPORT_BY_CODE.get(offer.or);
  if (!airport) return esc(offer.or);
  return `<a href="${esc(wakacjeAirportPath(airport.slug))}">${esc(airport.shortName)}</a>`;
}

export function formatArbitrageBadgeHtml(saving: number, operatorCount: number): string {
  const agencyWord = pluralPl(operatorCount, 'biuro', 'biura', 'biur');
  return `<span class="seo-pill">-${esc(formatPln(saving))} (${esc(String(operatorCount))} ${esc(agencyWord)})</span>`;
}

function renderDealSignalCell(offer: HolidayOfferWire): string {
  if (offer.dp !== undefined && offer.dp >= 10) {
    const prev = offer.pp ? `<br /><span class="muted">było ${esc(formatPln(offer.pp))}</span>` : '';
    return `<span class="seo-pill">-${esc(String(offer.dp))}%</span>${prev}`;
  }
  const saving = offerArbitrageSaving(offer);
  if (saving > 0 && offer.oc) return formatArbitrageBadgeHtml(saving, offer.oc);
  if (((offer.fl ?? 0) & HOLIDAY_SIGNAL_LOWEST_30D) !== 0) return '<span class="seo-pill">Najniżej od 30 dni</span>';
  if (offer.bg === 'hot') return '<span class="seo-pill">Hit</span>';
  return '<span class="muted">—</span>';
}

function renderOfferRow(offer: HolidayOfferWire, dataset: WakacjeDataset): string {
  const cells = [
    `<td>${renderHotelCell(offer)}</td>`,
    `<td>${renderDestinationCell(offer, dataset)}</td>`,
    `<td>${renderAirportCell(offer)}</td>`,
    `<td>${esc(formatPlDateShort(offer.d))}</td>`,
    `<td class="is-right">${esc(formatNightCountPl(offer.n))}</td>`,
    `<td>${esc(boardLabelForOffer(offer))}</td>`,
    `<td class="is-center">${esc(formatStarsAndRating(offer))}</td>`,
    `<td class="is-right"><strong>${esc(formatPln(offer.z))}</strong></td>`,
    `<td>${renderDealSignalCell(offer)}</td>`,
  ];
  return `<tr>${cells.join('')}</tr>`;
}

export function renderOffersSectionHtml(
  offers: readonly HolidayOfferWire[],
  dataset: WakacjeDataset,
  heading: string,
  caption: string,
  lead?: string,
): string {
  if (offers.length === 0) return '';
  const leadHtml = lead ? `<p class="seo-section-lead">${esc(lead)}</p>` : '';
  const rowsHtml = offers.map((offer) => renderOfferRow(offer, dataset)).join('');
  return `<h2>${esc(heading)}</h2>${leadHtml}<div class="seo-table-wrap"><table class="seo-table"><caption>${esc(caption)}</caption><thead><tr><th scope="col">Hotel i organizator</th><th scope="col">Kraj i region</th><th scope="col">Wylot</th><th scope="col">Termin</th><th scope="col" class="is-right">Noce</th><th scope="col">Wyżywienie</th><th scope="col" class="is-center">Standard</th><th scope="col" class="is-right">Cena / os.</th><th scope="col">Okazja</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function countryRowLinkCell(country: CountrySummary, dataset: WakacjeDataset): SeoTableCell {
  if (!dataset.publishedCountrySlugs.has(country.slug)) return { text: '—', muted: true };
  return { text: `Oferty ${country.name}`, href: wakacjeCountryPath(country.slug) };
}

function buildCountryTableRow(country: CountrySummary, dataset: WakacjeDataset): SeoTableCell[] {
  const nameCell: SeoTableCell = dataset.publishedCountrySlugs.has(country.slug)
    ? { text: country.name, href: wakacjeCountryPath(country.slug) }
    : country.name;
  return [
    nameCell,
    country.minPrice !== null ? formatPln(country.minPrice) : 'Sprawdź w aplikacji',
    country.allInclusiveMinPrice !== null ? formatPln(country.allInclusiveMinPrice) : '—',
    country.offerCount > 0 ? formatPlNumber(country.offerCount) : '—',
    formatRatingText(country.topRating),
    countryRowLinkCell(country, dataset),
  ];
}

export function buildCountryComparisonTable(
  countries: readonly CountrySummary[],
  dataset: WakacjeDataset,
  caption: string,
): SeoTable {
  return {
    caption,
    columns: [
      'Kraj',
      { label: 'Najtaniej', align: 'right' },
      { label: 'All Inclusive od', align: 'right' },
      { label: 'Oferty', align: 'right' },
      { label: 'Najlepsza ocena', align: 'center' },
      'Przewodnik',
    ],
    rows: countries.map((country) => buildCountryTableRow(country, dataset)),
  };
}

function topCountriesPreview(summary: AirportSummary): string {
  const names = summary.countries.slice(0, 3).map((route) => route.countryName);
  return names.length > 0 ? names.join(', ') : 'Egipt, Turcja, Grecja';
}

function buildAirportTableRow(summary: AirportSummary): SeoTableCell[] {
  const href = wakacjeAirportPath(summary.airport.slug);
  return [
    { text: summary.airport.name, href },
    summary.airport.code,
    summary.offerCount > 0 ? formatPlNumber(summary.offerCount) : '—',
    summary.minPrice !== null ? formatPln(summary.minPrice) : 'Sprawdź na żywo',
    topCountriesPreview(summary),
    { text: `Wakacje ${summary.airport.fromPhrase}`, href },
  ];
}

export function buildAirportsOverviewTable(airports: readonly AirportSummary[]): SeoTable {
  return {
    caption: 'Wszystkie 17 lotnisk wylotu na wakacje (15 w Polsce + Berlin i Praga)',
    columns: [
      'Lotnisko',
      { label: 'IATA', align: 'center' },
      { label: 'Oferty', align: 'right' },
      { label: 'Najtaniej', align: 'right' },
      'Popularne kierunki',
      'Strona lotniska',
    ],
    rows: airports.map(buildAirportTableRow),
  };
}

function resolveRouteCountryHref(route: AirportRouteSummary, dataset: WakacjeDataset): string | undefined {
  if (dataset.publishedAirportCountryKeys.has(route.key)) {
    return wakacjeAirportCountryPath(route.airport.slug, route.countrySlug);
  }
  if (dataset.publishedCountrySlugs.has(route.countrySlug)) return wakacjeCountryPath(route.countrySlug);
  return undefined;
}

function resolveRouteActionCell(route: AirportRouteSummary, dataset: WakacjeDataset): SeoTableCell {
  if (dataset.publishedAirportCountryKeys.has(route.key)) {
    return {
      text: `${route.countryName} ${route.airport.fromPhrase}`,
      href: wakacjeAirportCountryPath(route.airport.slug, route.countrySlug),
    };
  }
  if (dataset.publishedCountrySlugs.has(route.countrySlug)) {
    return { text: `Wakacje ${route.countryName}`, href: wakacjeCountryPath(route.countrySlug) };
  }
  return { text: '—', muted: true };
}

function buildAirportCountryRouteRow(route: AirportRouteSummary, dataset: WakacjeDataset): SeoTableCell[] {
  const countryHref = resolveRouteCountryHref(route, dataset);
  return [
    countryHref ? { text: route.countryName, href: countryHref } : route.countryName,
    formatPln(route.minPrice),
    route.allInclusiveMinPrice !== null ? formatPln(route.allInclusiveMinPrice) : '—',
    formatPlNumber(route.offerCount),
    formatRatingText(route.topRating),
    resolveRouteActionCell(route, dataset),
  ];
}

export function buildAirportCountriesTable(airportSummary: AirportSummary, dataset: WakacjeDataset): SeoTable {
  return {
    caption: `Kierunki wakacyjne z wylotem ${airportSummary.airport.fromPhrase} (${airportSummary.airport.code})`,
    columns: [
      'Kraj',
      { label: 'Najtaniej', align: 'right' },
      { label: 'All Inclusive od', align: 'right' },
      { label: 'Oferty', align: 'right' },
      { label: 'Najlepsza ocena', align: 'center' },
      'Szczegóły',
    ],
    rows: airportSummary.countries.slice(0, 30).map((route) => buildAirportCountryRouteRow(route, dataset)),
  };
}

function buildRegionTableRow(region: RegionSummary, dataset: WakacjeDataset): SeoTableCell[] {
  const hasPage = dataset.publishedRegionKeys.has(region.key);
  const href = hasPage ? wakacjeRegionPath(region.countrySlug, region.slug) : undefined;
  return [
    href ? { text: region.name, href } : region.name,
    formatPln(region.minPrice),
    region.allInclusiveMinPrice !== null ? formatPln(region.allInclusiveMinPrice) : '—',
    formatPlNumber(region.offerCount),
    formatRatingText(region.topRating),
    href ? { text: `Region ${region.name}`, href } : { text: '—', muted: true },
  ];
}

export function buildRegionsTable(
  regions: readonly RegionSummary[],
  countryName: string,
  dataset: WakacjeDataset,
): SeoTable {
  return {
    caption: `Regiony wakacyjne: ${countryName}`,
    columns: [
      'Region',
      { label: 'Najtaniej', align: 'right' },
      { label: 'All Inclusive od', align: 'right' },
      { label: 'Oferty', align: 'right' },
      { label: 'Najlepsza ocena', align: 'center' },
      'Przewodnik',
    ],
    rows: regions.slice(0, 25).map((region) => buildRegionTableRow(region, dataset)),
  };
}

function buildCountryAirportRow(route: AirportRouteSummary, dataset: WakacjeDataset): SeoTableCell[] {
  const hasRoutePage = dataset.publishedAirportCountryKeys.has(route.key);
  const airportHref = wakacjeAirportPath(route.airport.slug);
  const routeCell: SeoTableCell = hasRoutePage
    ? { text: `Oferty ${route.airport.fromPhrase}`, href: wakacjeAirportCountryPath(route.airport.slug, route.countrySlug) }
    : { text: `Wszystkie ${route.airport.fromPhrase}`, href: airportHref };
  return [
    { text: route.airport.name, href: airportHref },
    route.airport.code,
    formatPln(route.minPrice),
    route.allInclusiveMinPrice !== null ? formatPln(route.allInclusiveMinPrice) : '—',
    formatPlNumber(route.offerCount),
    routeCell,
  ];
}

export function buildCountryAirportsTable(
  routes: readonly AirportRouteSummary[],
  countryName: string,
  dataset: WakacjeDataset,
): SeoTable {
  return {
    caption: `Lotniska wylotu ${countryToPhrase(countryName)}`,
    columns: [
      'Lotnisko',
      { label: 'IATA', align: 'center' },
      { label: 'Najtaniej', align: 'right' },
      { label: 'All Inclusive od', align: 'right' },
      { label: 'Oferty', align: 'right' },
      'Połączenie',
    ],
    rows: routes.map((route) => buildCountryAirportRow(route, dataset)),
  };
}

export function buildBoardComparisonTableFromSummaries(
  boards: readonly BoardPriceSummary[],
  caption: string,
): SeoTable {
  const rows = boards.map((entry): SeoTableCell[] => [
    boardLabelForGroup(entry.group),
    formatPln(entry.minPrice),
    formatPlNumber(entry.count),
  ]);
  return {
    caption,
    columns: ['Wyżywienie', { label: 'Cena od', align: 'right' }, { label: 'Liczba ofert', align: 'right' }],
    rows,
  };
}

export function buildBoardComparisonTable(offers: readonly HolidayOfferWire[], caption: string): SeoTable {
  return buildBoardComparisonTableFromSummaries(summarizeByBoard(offers), caption);
}

function buildThemeCardMeta(summary: ThemeSummary): string {
  if (summary.offerCount === 0 || summary.minPrice === null) return 'Codzienna aktualizacja';
  return `od ${formatPln(summary.minPrice)} · ${formatOfferCountPl(summary.offerCount)}`;
}

export function buildThemeCards(dataset: WakacjeDataset, excludeThemeId?: string): SeoLinkCard[] {
  return WAKACJE_THEMES.filter((theme) => theme.id !== excludeThemeId).map((theme) => ({
    title: theme.title,
    href: wakacjeThemePath(theme.id),
    meta: buildThemeCardMeta(dataset.themeSummaries[theme.id]),
    description: theme.cardDescription,
    badge: theme.shortTitle,
  }));
}

export function buildAirportCards(airports: readonly AirportSummary[]): SeoLinkCard[] {
  return airports.map((summary) => ({
    title: `Wakacje ${summary.airport.fromPhrase}`,
    href: wakacjeAirportPath(summary.airport.slug),
    meta:
      summary.minPrice !== null
        ? `od ${formatPln(summary.minPrice)} · ${formatOfferCountPl(summary.offerCount)}`
        : `${summary.airport.name} (${summary.airport.code})`,
    description: `Najpopularniejsze kierunki: ${topCountriesPreview(summary)}.`,
    badge: summary.airport.code,
  }));
}

export function buildCuratedCountryCards(
  countries: readonly CountrySummary[],
  sourcesLabel: string,
): SeoLinkCard[] {
  return countries.map((country) => {
    const grammar = countryGrammarFor(country.name, country.slug);
    const regionsHint =
      grammar && grammar.popularRegions.length > 0
        ? `Popularne regiony: ${grammar.popularRegions.slice(0, 3).join(', ')}.`
        : `Porównanie ofert z ${sourcesLabel}.`;
    return {
      title: country.name,
      href: wakacjeCountryPath(country.slug),
      meta:
        country.minPrice !== null
          ? `od ${formatPln(country.minPrice)} · ${formatOfferCountPl(country.offerCount)}`
          : grammar?.bestMonths ?? 'Całoroczny przegląd',
      description: regionsHint,
    };
  });
}

export function buildWakacjeCta(heading: string, body: string, deepLinkPath?: string): SeoCtaConfig {
  return {
    campaign: WAKACJE_CTA_CAMPAIGN,
    heading,
    body,
    buttonLabel: 'Pobierz Pan Peryskop w App Store',
    qrLabel: 'Zeskanuj iPhone’em, aby śledzić spadki cen',
    deepLinkPath,
  };
}

function buildOfferSchemaNodes(opts: WakacjeJsonLdOptions): unknown[] {
  if (opts.lowPrice === null || opts.offerCount <= 0) return [];
  return [
    tripOfferSchema({
      name: opts.name,
      description: opts.description,
      path: opts.path,
      lowPrice: opts.lowPrice,
      highPrice: opts.highPrice ?? undefined,
      offerCount: opts.offerCount,
      priceCurrency: 'PLN',
      providerName: `Pan Peryskop (${opts.sourcesLabel ?? formatHolidaySourcesComma()})`,
      touristType: opts.touristType,
      itineraryNames: opts.itineraryNames,
    }),
    aggregateOfferSchema({
      path: opts.path,
      lowPrice: opts.lowPrice,
      highPrice: opts.highPrice ?? undefined,
      offerCount: opts.offerCount,
      priceCurrency: 'PLN',
    }),
  ];
}

export function buildWakacjeJsonLd(opts: WakacjeJsonLdOptions): unknown[] {
  const nodes: unknown[] = [
    collectionPageSchema({
      path: opts.path,
      name: opts.name,
      description: opts.description,
      dateModified: opts.lastmod,
    }),
  ];
  if (opts.listName && opts.listItems && opts.listItems.length > 0) {
    nodes.push(itemListSchema({ name: opts.listName, path: opts.path, items: opts.listItems }));
  }
  return [...nodes, ...buildOfferSchemaNodes(opts)];
}

export function buildCrossLinkCardsForAirport(
  airport: WakacjeAirportMeta,
  sourcesLabel: string,
): SeoLinkCard[] {
  const cards: SeoLinkCard[] = [];
  if (airport.flightHref) {
    cards.push({
      title: `Tanie loty ${airport.fromPhrase}`,
      href: airport.flightHref,
      meta: `Bezpośrednie loty Ryanair i Wizz Air (${airport.code})`,
      description: `Sprawdź listę tanich połączeń weekendowych z lotniska ${airport.name}.`,
      badge: 'Tanie loty',
    });
  }
  cards.push(
    {
      title: 'Wszystkie kierunki wakacyjne',
      href: WAKACJE_HUB_PATH,
      meta: `17 lotnisk wylotu · ${sourcesLabel}`,
      description: 'Porównaj ceny wczasów ze wszystkich polskich lotnisk oraz Berlina i Pragi.',
      badge: 'Hub Wakacje',
    },
    {
      title: 'Przewodniki city-break',
      href: '/city-break',
      meta: '322 miasta z pogodą sezonową',
      description: 'Planuj krótsze wyjazdy miejskie z danymi o temperaturze i obłożeniu turystycznym.',
      badge: 'City-break',
    },
  );
  return cards;
}
