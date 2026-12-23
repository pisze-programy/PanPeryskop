import { canonicalUrl } from '../../domain/paths';
import { formatPlDateShort, formatPln, formatPlNumber } from '../../domain/polish';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import { compareBestOffers, selectDiverseOffers, type WakacjeDataset } from './data';
import {
  boardLabelForOffer,
  formatCountryCountInPl,
  formatHolidayOfferCountGenitivePl,
  formatNightCountPl,
  formatOfferCountPl,
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_THEMES,
} from './grammar';
import {
  WAKACJE_CTA_CAMPAIGN,
  WAKACJE_HUB_PATH,
  WAKACJE_MD_FILE_PATH,
  WAKACJE_MD_PATH,
  wakacjeAirportPath,
  wakacjeCountryPath,
  wakacjeThemePath,
} from './links';

function buildThemesMdSection(dataset: WakacjeDataset): MarkdownSection {
  const bullets = WAKACJE_THEMES.map((theme) => {
    const summary = dataset.themeSummaries[theme.id];
    const stats =
      summary.minPrice !== null && summary.offerCount > 0
        ? `od ${formatPln(summary.minPrice)}, ${formatOfferCountPl(summary.offerCount)}`
        : 'codzienna aktualizacja';
    return `[${theme.title}](${canonicalUrl(wakacjeThemePath(theme.id))}) — ${stats}. ${theme.cardDescription}`;
  });
  return { heading: 'Kategorie wakacji', bullets };
}

function buildCountriesMdSection(dataset: WakacjeDataset): MarkdownSection {
  const rows = dataset.publishedCountries.slice(0, 25).map((country) => [
    country.name,
    country.minPrice !== null ? formatPln(country.minPrice) : '—',
    country.allInclusiveMinPrice !== null ? formatPln(country.allInclusiveMinPrice) : '—',
    country.offerCount > 0 ? formatPlNumber(country.offerCount) : '—',
    canonicalUrl(wakacjeCountryPath(country.slug)),
  ]);
  return {
    heading: dataset.isLive ? 'Najpopularniejsze kierunki (dane bieżące)' : 'Najpopularniejsze kierunki wakacyjne',
    table: { headers: ['Kraj', 'Najtaniej', 'All Inclusive od', 'Oferty', 'URL'], rows },
  };
}

function buildAirportsMdSection(dataset: WakacjeDataset): MarkdownSection {
  const rows = dataset.airports.map((summary) => [
    `${summary.airport.name} (${summary.airport.code})`,
    summary.offerCount > 0 ? formatPlNumber(summary.offerCount) : '—',
    summary.minPrice !== null ? formatPln(summary.minPrice) : '—',
    canonicalUrl(wakacjeAirportPath(summary.airport.slug)),
  ]);
  return {
    heading: '17 lotnisk wylotu (15 w Polsce + Berlin i Praga)',
    table: { headers: ['Lotnisko', 'Oferty', 'Najtaniej', 'URL'], rows },
  };
}

function buildTopOffersMdSection(dataset: WakacjeDataset): MarkdownSection | null {
  if (!dataset.isLive) return null;
  const top = selectDiverseOffers(dataset.overallTopOffers, 15, compareBestOffers, 1);
  if (top.length === 0) return null;
  const rows = top.map((offer) => [
    offer.h,
    `${offer.c} / ${offer.r}`,
    WAKACJE_AIRPORT_BY_CODE.get(offer.or)?.shortName ?? offer.or,
    formatPlDateShort(offer.d),
    formatNightCountPl(offer.n),
    boardLabelForOffer(offer),
    formatPln(offer.z),
    offer.dp ? `-${offer.dp}%` : '—',
  ]);
  return {
    heading: 'Najlepsze aktualne oferty',
    table: { headers: ['Hotel', 'Kierunek', 'Wylot', 'Termin', 'Długość', 'Wyżywienie', 'Cena', 'Spadek'], rows },
  };
}

export function buildWakacjeMarkdownPage(dataset: WakacjeDataset): GeneratedPage {
  const summary =
    dataset.isLive && dataset.minPrice !== null
      ? `Przegląd ${formatHolidayOfferCountGenitivePl(dataset.totalOfferCount)} ${formatCountryCountInPl(dataset.countries.length)} z 17 lotnisk wylotu (15 w Polsce + Berlin i Praga). Ceny od ${formatPln(dataset.minPrice)}, źródła: ${dataset.sourcesLabel}.`
      : `Przewodnik po ofertach wakacyjnych z 17 lotnisk wylotu (15 w Polsce + Berlin i Praga): All Inclusive, Last Minute, egzotyka, wycieczki objazdowe, wyjazdy dla rodzin i okazje cenowe z ${dataset.sourcesLabel}.`;
  const sections: MarkdownSection[] = [
    buildThemesMdSection(dataset),
    buildCountriesMdSection(dataset),
    buildAirportsMdSection(dataset),
  ];
  const topSection = buildTopOffersMdSection(dataset);
  if (topSection) sections.push(topSection);
  const text = renderMarkdownDoc({
    title: 'Wakacje z Polski, Berlina i Pragi — Pan Peryskop',
    canonicalPath: WAKACJE_HUB_PATH,
    updatedAt: dataset.updatedAtIso,
    summary,
    sections,
    campaign: WAKACJE_CTA_CAMPAIGN,
  });
  return {
    path: WAKACJE_MD_PATH,
    filePath: WAKACJE_MD_FILE_PATH,
    text,
    sitemapGroup: 'wakacje',
    lastmod: dataset.lastmod,
    changefreq: 'daily',
    priority: 0.6,
    title: 'Wakacje — zestawienie Markdown (Pan Peryskop)',
    summary,
    section: 'wakacje-md',
  };
}
