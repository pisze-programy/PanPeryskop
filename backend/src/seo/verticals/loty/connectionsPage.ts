import { formatCarriers, formatFlightDuration } from '../../domain/flightCatalog';
import { formatPlDate, pluralPl } from '../../domain/polish';
import type { GeneratedPage, SeoFaqItem, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema } from '../../render/schema';
import type { LotyRoute, LotySnapshot, OriginSummary } from './data';
import { carrierSplitSentence, LOTY_CTA_CAMPAIGN, routeBudgetCell, routeCityCell } from './shared';

function connectionDirectoryRow(route: LotyRoute): SeoTableCell[] {
  return [
    route.countryPl,
    routeCityCell(route),
    `${route.airportName} (${route.iata})`,
    formatCarriers(route.carriers),
    formatFlightDuration(route.flightMinutes),
    routeBudgetCell(route),
  ];
}

function buildConnectionsTable(origin: OriginSummary): SeoTable {
  return {
    caption: `Wszystkie bezpośrednie połączenia ${origin.fromPhrase} (${origin.airport.iata}) — według krajów`,
    columns: [
      'Kraj',
      'Miasto',
      'Lotnisko (IATA)',
      'Linie lotnicze',
      { label: 'Czas lotu', align: 'right' },
      { label: 'Budżet/dzień', align: 'right' },
    ],
    rows: origin.routes.map(connectionDirectoryRow),
  };
}

function buildConnectionsCardSections(origin: OriginSummary, snapshot: LotySnapshot): SeoCardSection[] {
  return [
    {
      heading: 'Powiązane zestawienia',
      cards: [
        {
          title: `Tanie loty ${origin.fromPhrase}`,
          href: origin.originHref,
          badge: origin.airport.iata,
          meta: 'Podsumowanie lotniska',
          description: 'Najpopularniejsze kierunki, podział według krajów i polecane city-breaki.',
        },
        {
          title: `Wakacje ${origin.fromPhrase}`,
          href: origin.wakacjeHref,
          badge: 'Biura podróży',
          meta: 'All inclusive i last minute',
          description: `Przegląd wycieczek zorganizowanych z wylotem ${origin.fromPhrase}.`,
        },
        {
          title: 'Wszystkie 14 polskich lotnisk',
          href: '/tanie-loty',
          badge: `${snapshot.totalRoutes} ${pluralPl(snapshot.totalRoutes, 'trasa', 'trasy', 'tras')}`,
          meta: 'Hub tanich lotów',
          description: 'Porównanie siatki połączeń ze wszystkich lotnisk w Polsce.',
        },
        {
          title: 'Przewodniki city-break',
          href: '/city-break',
          badge: '322 miasta',
          meta: 'Pogoda i koszty',
          description: 'Katalog europejskich miast z 12-miesięczną pogodą i oceną tłumów.',
        },
      ],
    },
  ];
}

function buildConnectionsFaq(origin: OriginSummary): SeoFaqItem[] {
  return [
    {
      q: `Ile wszystkich połączeń bezpośrednich jest na liście ${origin.fromPhrase}?`,
      a: `Tabela zawiera komplet ${origin.totalRoutes} bezpośrednich tras Ryanair i Wizz Air z lotniska ${origin.airport.name} (${origin.airport.iata}) do ${origin.countryGroups.length} krajów.`,
    },
    {
      q: `Jakie linie lotnicze operują na trasach z lotniska ${origin.airport.iata}?`,
      a: carrierSplitSentence(origin),
    },
    {
      q: `Czy wszystkie trasy ${origin.fromPhrase} latają przez cały rok?`,
      a: 'Część kierunków to połączenia całoroczne, a część działa w rozkładzie letnim lub zimowym. Aktualne dni lotów na konkretne terminy sprawdzisz w darmowej aplikacji Pan Peryskop.',
    },
  ];
}

function buildConnectionsStats(origin: OriginSummary): SeoStat[] {
  return [
    { label: 'Wszystkie połączenia', value: String(origin.totalRoutes), hint: `lotnisko ${origin.airport.iata}` },
    { label: 'Kraje docelowe', value: String(origin.countryGroups.length) },
    { label: 'Ryanair', value: String(origin.ryanairCount) },
    { label: 'Wizz Air', value: String(origin.wizzairCount) },
  ];
}

function buildConnectionsJsonLd(origin: OriginSummary, snapshot: LotySnapshot, title: string, description: string): unknown[] {
  const path = origin.connectionsHref;
  return [
    collectionPageSchema({
      path,
      name: title,
      description,
      dateModified: snapshot.day,
      itemCount: origin.totalRoutes,
    }),
    itemListSchema({
      name: `Lista wszystkich bezpośrednich połączeń ${origin.fromPhrase} (${origin.airport.iata})`,
      path,
      items: origin.routes.map((route) => ({
        name: `${route.cityName} (${route.iata}), ${route.countryPl}`,
        path: route.citySlug ? `/city-break/${route.citySlug}` : path,
        description: `${formatCarriers(route.carriers)}, ${formatFlightDuration(route.flightMinutes)}`,
      })),
    }),
  ];
}

export function renderOriginConnectionsPage(origin: OriginSummary, snapshot: LotySnapshot): GeneratedPage {
  const path = origin.connectionsHref;
  const title = `Bezpośrednie loty ${origin.fromPhrase} (${origin.airport.iata}) — pełna lista ${origin.totalRoutes} połączeń | Pan Peryskop`;
  const description = `Kompletna lista wszystkich ${origin.totalRoutes} bezpośrednich lotów Ryanair i Wizz Air ${origin.fromPhrase} (${origin.airport.iata}) z kodami IATA, czasem przelotu i linkami do przewodników.`;
  const answerBox = `Kompletny wykaz wszystkich ${origin.totalRoutes} bezpośrednich połączeń Ryanair i Wizz Air z lotniska ${origin.airport.name} (${origin.airport.iata}) do ${origin.countryGroups.length} krajów, uporządkowany alfabetycznie według krajów i miast. ${carrierSplitSentence(origin)}`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Pełna lista połączeń · ${origin.airport.name} (${origin.airport.iata})`,
    h1: `Bezpośrednie loty ${origin.fromPhrase} (${origin.airport.iata}) — lista połączeń`,
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(snapshot.day)}`,
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Tanie loty', href: '/tanie-loty' },
      { label: origin.airport.name, href: origin.originHref },
      { label: 'Połączenia' },
    ],
    stats: buildConnectionsStats(origin),
    bodyHtml: `<p>Wróć do <a href="${esc(origin.originHref)}">podsumowania lotów ${esc(origin.fromPhrase)}</a> lub sprawdź <a href="${esc(origin.wakacjeHref)}">wakacje all inclusive ${esc(origin.fromPhrase)}</a>. Kliknięcie nazwy miasta otwiera pełny przewodnik city-break z klimatem i kosztami na miejscu.</p>`,
    tables: [buildConnectionsTable(origin)],
    cardSections: buildConnectionsCardSections(origin, snapshot),
    faq: buildConnectionsFaq(origin),
    cta: {
      campaign: LOTY_CTA_CAMPAIGN,
      heading: `Sprawdź wolne dni lotów ${origin.fromPhrase}`,
      body: 'W darmowej aplikacji Pan Peryskop zobaczysz kalendarz dni lotów Ryanair i Wizz Air, ceny weekendowe i dopasowane noclegi.',
    },
    jsonLd: buildConnectionsJsonLd(origin, snapshot, title, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'loty',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.7,
    title,
    summary: description,
    section: 'loty-connections',
  };
}
