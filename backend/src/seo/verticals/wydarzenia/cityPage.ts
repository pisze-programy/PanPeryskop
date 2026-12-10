import { CANONICAL_TAGS } from '../../../seed/core/tags';
import {
  formatPlDate,
  formatPlNumber,
  fromAirportPhrase,
  holidayPathForAirport,
  pluralPl,
} from '../../domain/polish';
import type { FeedItem, GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema } from '../../render/schema';
import {
  buildCategoryCard,
  buildCityCard,
  buildCityEventRow,
  buildEventSchemas,
  formatEventDateCell,
  WYDARZENIA_CTA_CAMPAIGN,
} from './components';
import {
  AGGREGATED_SOURCES,
  WYDARZENIA_CATEGORIES,
  type CityEventSummary,
  type WydarzeniaDataset,
} from './data';

const MAX_CITY_TABLE_ROWS = 40;
const MAX_WEEKEND_TABLE_ROWS = 20;

function buildCityAnswerBox(summary: CityEventSummary, dataset: WydarzeniaDataset): string {
  const loc = summary.grammar.locative;
  if (summary.totalCount > 0) {
    const countLabel = `${formatPlNumber(summary.totalCount)} ${pluralPl(summary.totalCount, 'wydarzenie', 'wydarzenia', 'wydarzeń')}`;
    const weekendPart =
      summary.weekendCount > 0 ? `, w tym ${formatPlNumber(summary.weekendCount)} na najbliższy weekend` : '';
    return `Wydarzenia ${loc}: w bieżącym przeglądzie Pan Peryskop zebrano ${countLabel}${weekendPart}. Zestawienie obejmuje koncerty, repertuar kin, spektakle teatralne, stand-up, biegi oraz spotkania z ${AGGREGATED_SOURCES.length} źródeł, aktualizowane na dzień ${formatPlDate(dataset.buildDay)}.`;
  }
  return `Wydarzenia ${loc}: w Pan Peryskop sprawdzisz koncerty, repertuar kin (Helios, Multikino, Cinema City), teatr, stand-up, biegi oraz meetupy z ${AGGREGATED_SOURCES.length} źródeł w jednym miejscu. Aktualną mapę na żywo z godzinami i bezpośrednimi linkami otworzysz w darmowej aplikacji iOS.`;
}

function buildCityCategoryStats(summary: CityEventSummary): SeoStat[] {
  if (summary.events.length === 0) {
    return [
      { label: 'Kategorie lokalne', value: String(CANONICAL_TAGS.length), hint: 'Koncerty, kino, teatr, sport' },
      { label: 'Źródła wydarzeń', value: String(AGGREGATED_SOURCES.length), hint: 'Kina, bileterie i meetupy' },
      { label: 'Dostępne lotniska', value: String(summary.flightAirports.length), hint: summary.city.airports.join(', ') },
      { label: 'Restauracje Michelin', value: String(summary.michelinCount), hint: 'Dane faktograficzne' },
    ];
  }
  const topTags = WYDARZENIA_CATEGORIES
    .map((spec) => ({ label: spec.label, count: summary.countsByTag[spec.tag] }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return [
    {
      label: 'Aktywne wydarzenia',
      value: formatPlNumber(summary.totalCount),
      hint: summary.weekendCount > 0 ? `${summary.weekendCount} w ten weekend` : 'Najbliższe dni',
    },
    ...topTags.map((entry) => ({
      label: entry.label,
      value: formatPlNumber(entry.count),
      hint: summary.grammar.locative,
    })),
  ];
}

function buildCityBodyHtml(summary: CityEventSummary): string {
  const loc = summary.grammar.locative;
  if (summary.events.length > 0) {
    return `<p>Poniżej znajdziesz wybrane nadchodzące wydarzenia ${esc(loc)} z podziałem na kategorię, miejsce i źródło. Pełny harmonogram na żywo — wraz z mapą dzielnic i godzinami seansów — jest dostępny w darmowej aplikacji iOS Pan Peryskop.</p>`;
  }
  return [
    `<p>Katalog wydarzeń ${esc(loc)} łączy <strong>${AGGREGATED_SOURCES.length} źródeł</strong>: ${esc(AGGREGATED_SOURCES.join(', '))}. W jednym widoku sprawdzisz koncerty, premiery filmowe, teatr, stand-up, lokalne biegi oraz spotkania technologiczne.</p>`,
    `<p>Otwórz mapę na żywo w aplikacji Pan Peryskop na iOS, aby przefiltrować wydarzenia ${esc(loc)} według konkretnego dnia, dzielnicy lub ulubionej kategorii.</p>`,
  ].join('\n');
}

function buildCityTables(summary: CityEventSummary): SeoTable[] {
  const tables: SeoTable[] = [];
  if (summary.weekendEvents.length > 0) {
    tables.push({
      caption: `Najbliższy weekend ${summary.grammar.locative}`,
      columns: ['Data', 'Wydarzenie', 'Miejsce', 'Kategoria', 'Źródło'],
      rows: summary.weekendEvents.slice(0, MAX_WEEKEND_TABLE_ROWS).map(buildCityEventRow),
    });
  }
  if (summary.events.length > 0) {
    tables.push({
      caption: `Nadchodzące wydarzenia i polecane propozycje ${summary.grammar.locative}`,
      columns: ['Data', 'Wydarzenie', 'Miejsce', 'Kategoria', 'Źródło'],
      rows: summary.events.slice(0, MAX_CITY_TABLE_ROWS).map(buildCityEventRow),
    });
  }
  return tables;
}

function buildCityCrossLinkCards(summary: CityEventSummary): SeoLinkCard[] {
  const cards: SeoLinkCard[] = [];
  for (const airport of summary.flightAirports) {
    const fromPhrase = fromAirportPhrase(airport);
    cards.push(
      {
        title: `Tanie loty ${fromPhrase} (${airport.iata})`,
        href: `/${airport.slug}`,
        meta: 'Ryanair i Wizz Air',
        description: `Bezpośrednie połączenia lotnicze i ceny weekendowe z lotniska ${airport.name}.`,
      },
      {
        title: `Wakacje ${fromPhrase}`,
        href: holidayPathForAirport(airport),
        meta: 'All inclusive i last minute',
        description: `Oferty wyjazdów zorganizowanych z wylotem z lotniska ${airport.name}.`,
      },
    );
  }
  if (summary.hasMichelinPage) {
    cards.push({
      title: `Restauracje Michelin ${summary.grammar.locative}`,
      href: `/restauracje-michelin/${summary.city.id}`,
      meta: `${summary.michelinCount} ${pluralPl(summary.michelinCount, 'lokal', 'lokale', 'lokali')}`,
      description: `Faktograficzny spis wyróżnionych restauracji ${summary.grammar.locative}.`,
    });
  }
  if (summary.michelinCount === 1) {
    cards.push({
      title: 'Restauracje Michelin w Polsce',
      href: '/restauracje-michelin',
      meta: `1 lokal ${summary.grammar.locative}`,
      description: 'Ogólnopolski spis 49 restauracji wyróżnionych gwiazdkami i Bib Gourmand.',
    });
  }
  return cards;
}

function buildCityFaq(summary: CityEventSummary): SeoFaqItem[] {
  const loc = summary.grammar.locative;
  const airportNames = summary.flightAirports.map((a) => `${a.name} (${a.iata})`).join(', ');
  return [
    {
      q: `Co dzieje się ${loc} w najbliższy weekend?`,
      a:
        summary.weekendCount > 0
          ? `Bieżący przegląd na najbliższy weekend ${loc} obejmuje ${formatPlNumber(summary.weekendCount)} ${pluralPl(summary.weekendCount, 'wydarzenie', 'wydarzenia', 'wydarzeń')}. Pełna lista z filtrami daty i kategorii dostępna jest powyżej oraz na mapie w aplikacji Pan Peryskop.`
          : `Weekendowy harmonogram ${loc} obejmuje koncerty, repertuar kin, spektakle teatralne, stand-up, biegi i meetupy z ${AGGREGATED_SOURCES.length} źródeł. Najszybciej sprawdzisz bieżący dzień na mapie w aplikacji Pan Peryskop na iOS.`,
    },
    {
      q: `Jakie źródła wydarzeń działają ${loc}?`,
      a: `Przegląd ${loc} łączy wybrane repertuary kin (Helios, Multikino, Cinema City), portale biletowe (Going, eBilet, Eventim, Ticketmaster, KupBilecik, Resident Advisor), spotkania społecznościowe (Luma, Meetup) oraz biegi (MaratonyPolskie).`,
    },
    {
      q: `Z jakiego lotniska najlepiej polecieć z okolic ${summary.grammar.genitive}?`,
      a: airportNames
        ? `Dla mieszkańców ${summary.grammar.genitive} najbliższe obsługiwane lotniska w Pan Peryskop to ${airportNames}. Na powiązanych stronach sprawdzisz bezpośrednie loty oraz wakacje z wylotem.`
        : 'W Pan Peryskop porównasz bezpośrednie tanie loty z 14 polskich lotnisk i wakacje z 17 lotnisk wylotu.',
    },
  ];
}

function buildCityFeedItem(summary: CityEventSummary, buildDay: string, includeFeed: boolean): FeedItem | undefined {
  if (!includeFeed) return undefined;
  const lead = summary.featuredEvents[0] ?? summary.events[0];
  if (!lead) return undefined;
  return {
    title: `${lead.title} — wydarzenia ${summary.grammar.locative}`,
    path: `/wydarzenia/${summary.city.id}`,
    summary: `Polecane ${summary.grammar.locative}: ${lead.title} (${lead.venue}, ${formatEventDateCell(lead)}). Łącznie ${formatPlNumber(summary.totalCount)} aktywnych wydarzeń.`,
    updated: `${buildDay}T06:00:00Z`,
    category: 'wydarzenia',
  };
}

function buildCityCardSections(summary: CityEventSummary, dataset: WydarzeniaDataset): SeoCardSection[] {
  const otherCities = dataset.cities.filter((item) => item.city.id !== summary.city.id).slice(0, 6).map(buildCityCard);
  return [
    { heading: `Wyjazdy i przewodniki dla ${summary.grammar.genitive}`, cards: buildCityCrossLinkCards(summary) },
    { heading: 'Kategorie wydarzeń w Polsce', cards: WYDARZENIA_CATEGORIES.map((spec) => buildCategoryCard(spec, dataset)) },
    { heading: 'Inne miasta w Polsce', cards: otherCities },
  ];
}

export function renderWydarzeniaCityPage(
  summary: CityEventSummary,
  dataset: WydarzeniaDataset,
  includeFeed: boolean,
): GeneratedPage {
  const path = `/wydarzenia/${summary.city.id}`;
  const loc = summary.grammar.locative;
  const title = `Wydarzenia ${loc} — koncerty, kino, teatr, weekend | Pan Peryskop`;
  const description = `Sprawdź nadchodzące wydarzenia ${loc}: koncerty, spektakle, stand-up, kino, biegi i meetupy z ${AGGREGATED_SOURCES.length} źródeł w jednym miejscu.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Wydarzenia · ${summary.city.name}`,
    h1: `Wydarzenia ${loc}`,
    answerBox: buildCityAnswerBox(summary, dataset),
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/wydarzenia.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Wydarzenia', href: '/wydarzenia' },
      { label: summary.city.name },
    ],
    stats: buildCityCategoryStats(summary),
    bodyHtml: buildCityBodyHtml(summary),
    tables: buildCityTables(summary),
    cardSections: buildCityCardSections(summary, dataset),
    faq: buildCityFaq(summary),
    cta: {
      campaign: WYDARZENIA_CTA_CAMPAIGN,
      heading: `Mapa wydarzeń ${loc} zawsze pod ręką`,
      body: `Otwórz darmową aplikację iOS Pan Peryskop, sprawdź pinezki ${loc} na dzisiaj i weekend oraz filtruj po kategoriach bez reklam.`,
    },
    jsonLd: [
      collectionPageSchema({
        path,
        name: `Wydarzenia ${loc}`,
        description,
        dateModified: dataset.buildDay,
      }),
      ...buildEventSchemas(summary.events, path),
    ],
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.8,
    title,
    summary: description,
    section: 'wydarzenia-city',
    feedItem: buildCityFeedItem(summary, dataset.buildDay, includeFeed),
  };
}
