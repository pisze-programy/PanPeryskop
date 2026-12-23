import { formatCarriers, formatFlightDuration, formatFlightRange } from '../../domain/flightCatalog';
import {
  formatPlDate,
  formatPlMonthLocative,
  formatPln,
  formatPlNumber,
  pluralPl,
  polishGenitivePlural,
} from '../../domain/polish';
import type { GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema } from '../../render/schema';
import type { LotyRoute, LotySnapshot, OriginSummary, PopularFlightCity } from './data';
import {
  carrierSplitSentence,
  flightSpanSentence,
  LOTY_CTA_CAMPAIGN,
  routeBudgetCell,
  routeCityCell,
  routeGuideCell,
} from './shared';

const TOP_ROUTES_LIMIT = 36;

function uniqueTopCityNames(routes: readonly LotyRoute[], limit: number): string[] {
  return [...new Set(routes.map((route) => route.cityName))].slice(0, limit);
}

function airportTableRow(origin: OriginSummary): SeoTableCell[] {
  const topNames = uniqueTopCityNames(origin.topRoutes, 4).join(', ');
  return [
    { text: `${origin.airport.name} (${origin.airport.iata})`, href: origin.originHref },
    formatPlNumber(origin.totalRoutes),
    formatPlNumber(origin.ryanairCount),
    formatPlNumber(origin.wizzairCount),
    topNames || '—',
    { text: 'Wszystkie trasy', href: origin.connectionsHref },
  ];
}

function buildHubAirportsTable(snapshot: LotySnapshot): SeoTable {
  return {
    caption: 'Porównanie 14 polskich lotnisk — bezpośrednie połączenia Ryanair i Wizz Air',
    columns: [
      'Lotnisko (IATA)',
      { label: 'Trasy', align: 'right' },
      { label: 'Ryanair', align: 'right' },
      { label: 'Wizz Air', align: 'right' },
      'Najpopularniejsze kierunki',
      'Pełna lista',
    ],
    rows: snapshot.originsByCount.map(airportTableRow),
  };
}

function popularCityCard(city: PopularFlightCity, targetMonth: number): SeoLinkCard {
  const originWord = pluralPl(city.originCount, 'polskiego lotniska', 'polskich lotnisk', 'polskich lotnisk');
  const tempSuffix =
    city.liveTempC !== null ? ` · śr. ${Math.round(city.liveTempC)}°C w ${formatPlMonthLocative(targetMonth)}` : '';
  return {
    title: city.cityName,
    href: `/city-break/${city.citySlug}`,
    badge: city.countryPl,
    meta: `Z ${city.originCount} ${originWord} · ${formatFlightRange(city.minFlightMinutes, city.maxFlightMinutes)}`,
    description: `Szacowany budżet na miejscu: ok. ${formatPln(city.dailyBudgetPln)}/dzień${tempSuffix}.`,
  };
}

function buildHubExploreCards(snapshot: LotySnapshot): SeoLinkCard[] {
  return [
    {
      title: 'Wakacje all inclusive i last minute',
      href: '/wakacje',
      badge: '17 lotnisk',
      meta: snapshot.holidaySourcesLabel,
      description: 'Porównaj zorganizowane wycieczki z wylotem z Polski, Berlina i Pragi.',
    },
    {
      title: 'Przewodniki city-break (322 miasta)',
      href: '/city-break',
      badge: '50 krajów',
      meta: 'Pogoda, tłumy i budżet',
      description: 'Sprawdź 12-miesięczny klimat, indeks obłożenia turystycznego i koszty na miejscu.',
    },
    {
      title: 'Mecze wyjazdowe w Europie',
      href: '/mecze-wyjazdowe',
      badge: 'Piłka nożna',
      meta: 'Ligi i puchary Europy',
      description: 'Połącz tani lot weekendowy z meczem Premier League, La Liga lub Serie A.',
    },
    {
      title: 'Biegi i maratony w Europie',
      href: '/biegi-w-europie',
      badge: 'Biegi',
      meta: 'Maratony i półmaratony',
      description: 'Zaplanuj wyjazd na bieg uliczny w europejskich miastach z bezpośrednim lotem.',
    },
  ];
}

function buildHubCardSections(snapshot: LotySnapshot): SeoCardSection[] {
  const popularCards = snapshot.popularCities.slice(0, 12).map((city) => popularCityCard(city, snapshot.targetMonth));
  return [
    {
      heading: 'Najpopularniejsze kierunki city-break z Polski',
      lead: 'Miasta z największą liczbą bezpośrednich połączeń z polskich portów lotniczych.',
      cards: popularCards,
    },
    { heading: 'Planuj dalej w Panu Peryskopie', cards: buildHubExploreCards(snapshot) },
  ];
}

function buildHubFaq(snapshot: LotySnapshot): SeoFaqItem[] {
  const topThree = snapshot.originsByCount
    .slice(0, 3)
    .map((item) => `${item.airport.name} (${item.totalRoutes} ${pluralPl(item.totalRoutes, 'trasa', 'trasy', 'tras')})`)
    .join(', ');
  const ryRoutesWord = pluralPl(snapshot.totalRyanairRoutes, 'trasa', 'trasy', 'tras');
  const wzRoutesWord = pluralPl(snapshot.totalWizzairRoutes, 'trasa', 'trasy', 'tras');
  return [
    {
      q: 'Z ilu polskich lotnisk obejmuje katalog tanich lotów Pan Peryskop?',
      a: `Katalog obejmuje wszystkie ${snapshot.originsCanonical.length} polskich lotnisk z siatką tanich linii: łącznie ${formatPlNumber(snapshot.totalRoutes)} ${pluralPl(snapshot.totalRoutes, 'bezpośrednie połączenie', 'bezpośrednie połączenia', 'bezpośrednich połączeń')} Ryanair i Wizz Air do ${formatPlNumber(snapshot.uniqueDestAirports)} lotnisk w ${snapshot.uniqueCountries} krajach.`,
    },
    {
      q: 'Które polskie lotnisko ma najwięcej bezpośrednich tanich lotów?',
      a: `Największą siatkę bezpośrednich połączeń Ryanair i Wizz Air oferują kolejno: ${topThree}. Pełne zestawienie wszystkich 14 portów znajdziesz w tabeli powyżej.`,
    },
    {
      q: 'Jakie linie lotnicze uwzględnia zestawienie?',
      a: `Zestawienie prezentuje bezpośrednie trasy dwóch największych przewoźników niskokosztowych w Polsce: Ryanair (${formatPlNumber(snapshot.totalRyanairRoutes)} ${ryRoutesWord} z polskich lotnisk) oraz Wizz Air (${formatPlNumber(snapshot.totalWizzairRoutes)} ${wzRoutesWord}).`,
    },
    {
      q: 'Gdzie sprawdzić aktualne ceny biletów na najbliższe weekendy?',
      a: 'Darmowa aplikacja iOS Pan Peryskop (bez reklam) sprawdza aktualne ceny lotów w obie strony, łączy je z noclegami i pokazuje wydarzenia sportowe na wybrany weekend.',
    },
  ];
}

function buildHubStats(snapshot: LotySnapshot): SeoStat[] {
  return [
    { label: 'Polskie lotniska', value: String(snapshot.originsCanonical.length), hint: 'WAW, KRK, GDN i 11 innych' },
    { label: 'Bezpośrednie trasy', value: formatPlNumber(snapshot.totalRoutes), hint: 'Ryanair i Wizz Air' },
    { label: 'Lotniska docelowe', value: formatPlNumber(snapshot.uniqueDestAirports), hint: `${snapshot.uniqueCountries} krajów` },
    {
      label: 'Udział przewoźników',
      value: `${snapshot.totalRyanairRoutes} / ${snapshot.totalWizzairRoutes}`,
      hint: 'Ryanair / Wizz Air',
    },
  ];
}

function buildHubJsonLd(snapshot: LotySnapshot, path: string, title: string, description: string): unknown[] {
  return [
    collectionPageSchema({
      path,
      name: title,
      description,
      dateModified: snapshot.day,
    }),
    itemListSchema({
      name: 'Polskie lotniska z bezpośrednimi tanimi lotami',
      path,
      items: snapshot.originsByCount.map((origin) => ({
        name: `Tanie loty ${origin.fromPhrase} (${origin.airport.iata})`,
        path: origin.originHref,
        description: `${origin.totalRoutes} ${pluralPl(origin.totalRoutes, 'bezpośrednie połączenie', 'bezpośrednie połączenia', 'bezpośrednich połączeń')} Ryanair i Wizz Air`,
      })),
    }),
  ];
}

export function renderLotyHubPage(snapshot: LotySnapshot): GeneratedPage {
  const path = '/tanie-loty';
  const routesAcc = pluralPl(snapshot.totalRoutes, 'bezpośrednią trasę', 'bezpośrednie trasy', 'bezpośrednich tras');
  const routesNom = pluralPl(snapshot.totalRoutes, 'trasa', 'trasy', 'tras');
  const title = `Tanie loty z ${snapshot.originsCanonical.length} polskich lotnisk — Ryanair i Wizz Air | Pan Peryskop`;
  const description = `Porównaj ${snapshot.totalRoutes} ${routesAcc} Ryanair i Wizz Air z ${snapshot.originsCanonical.length} polskich lotnisk do ${snapshot.uniqueDestAirports} portów w ${snapshot.uniqueCountries} krajach.`;
  const topThreeNames = snapshot.originsByCount.slice(0, 3).map((item) => item.airport.name).join(', ');
  const answerBox = `Z ${snapshot.originsCanonical.length} polskich lotnisk polecisz bezpośrednio na ${formatPlNumber(snapshot.totalRoutes)} trasach Ryanair i Wizz Air do ${formatPlNumber(snapshot.uniqueDestAirports)} lotnisk w ${snapshot.uniqueCountries} krajach. Największe siatki oferują ${topThreeNames}. Porównaj porty wylotu, sprawdź szacowany czas lotu oraz przejdź do przewodników city-break i ofert wakacji all inclusive.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: 'Tanie loty z Polski · Ryanair i Wizz Air',
    h1: `Tanie loty z ${snapshot.originsCanonical.length} polskich lotnisk`,
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(snapshot.day)}`,
    mdHref: '/tanie-loty.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'Tanie loty' }],
    stats: buildHubStats(snapshot),
    bodyHtml: '<p>Wybierz swoje lotnisko w tabeli poniżej, aby zobaczyć najpopularniejsze trasy i pełny wykaz połączeń. Jeśli wolisz wyjazd zorganizowany z przelotem i hotelem, zobacz <a href="/wakacje">wakacje all inclusive i last minute</a>, albo porównaj budżet i pogodę w dziale <a href="/city-break">przewodniki city-break dla 322 miast</a>.</p>',
    tables: [buildHubAirportsTable(snapshot)],
    cardSections: buildHubCardSections(snapshot),
    faq: buildHubFaq(snapshot),
    cta: {
      campaign: LOTY_CTA_CAMPAIGN,
      heading: 'Sprawdź ceny tanich lotów w aplikacji Pan Peryskop',
      body: 'Wybierz swoje lotnisko w darmowej aplikacji iOS, filtruj weekendy według ceny i łącz loty z noclegami oraz meczami.',
    },
    jsonLd: buildHubJsonLd(snapshot, path, title, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'loty',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.9,
    title,
    summary: description,
    section: 'loty-hub',
    feedItem: {
      title: `Tanie loty z ${snapshot.originsCanonical.length} polskich lotnisk (${snapshot.totalRoutes} ${routesNom})`,
      path,
      summary: description,
      updated: snapshot.generatedAt,
      category: 'tanie-loty',
    },
  };
}

function originDestinationRow(route: LotyRoute): SeoTableCell[] {
  return [
    routeCityCell(route),
    route.countryPl,
    route.iata,
    formatCarriers(route.carriers),
    formatFlightDuration(route.flightMinutes),
    routeBudgetCell(route),
    routeGuideCell(route),
  ];
}

function buildOriginDestinationsTable(origin: OriginSummary): SeoTable {
  const shown = origin.topRoutes.slice(0, TOP_ROUTES_LIMIT);
  const captionSuffix =
    origin.totalRoutes > shown.length ? ` (top ${shown.length} z ${origin.totalRoutes})` : ` (${origin.totalRoutes})`;
  return {
    caption: `Najpopularniejsze kierunki bezpośrednie ${origin.fromPhrase}${captionSuffix}`,
    columns: [
      'Miasto',
      'Kraj',
      { label: 'IATA', align: 'center' },
      'Linie',
      { label: 'Czas lotu', align: 'right' },
      { label: 'Budżet/dzień', align: 'right' },
      'City-break',
    ],
    rows: shown.map(originDestinationRow),
  };
}

function buildOriginCountriesTable(origin: OriginSummary): SeoTable {
  return {
    caption: `Kierunki ${origin.fromPhrase} według krajów (${origin.countryGroups.length})`,
    columns: ['Kraj', { label: 'Lotniska', align: 'right' }, 'Przewoźnicy', 'Przykładowe miasta'],
    rows: origin.countryGroups.map((group) => [
      group.countryPl,
      formatPlNumber(group.routeCount),
      formatCarriers(group.carriers),
      group.sampleCities.join(', '),
    ]),
  };
}

function originGuideCard(route: LotyRoute, targetMonth: number): SeoLinkCard {
  const budgetPart = route.dailyBudgetPln !== null ? ` · ok. ${formatPln(route.dailyBudgetPln)}/dzień` : '';
  const tempPart =
    route.liveTempC !== null ? ` Śr. ${Math.round(route.liveTempC)}°C w ${formatPlMonthLocative(targetMonth)}.` : '';
  return {
    title: route.cityName,
    href: `/city-break/${route.citySlug}`,
    badge: route.countryPl,
    meta: `${formatFlightDuration(route.flightMinutes)} · ${formatCarriers(route.carriers)}`,
    description: `Lotnisko ${route.iata}${budgetPart}.${tempPart}`,
  };
}

function buildOriginCardSections(origin: OriginSummary, snapshot: LotySnapshot): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  const guideRoutes = origin.topRoutes.filter((route) => route.citySlug !== null).slice(0, 8);
  if (guideRoutes.length > 0) {
    sections.push({
      heading: `Przewodniki city-break z bezpośrednim lotem ${origin.fromPhrase}`,
      lead: 'Sprawdź pogodę, sezonowość i budżet dzienny w miastach dostępnych bez przesiadek.',
      cards: guideRoutes.map((route) => originGuideCard(route, snapshot.targetMonth)),
    });
  }
  const otherAirports = snapshot.originsByCount
    .filter((other) => other.airport.iata !== origin.airport.iata)
    .slice(0, 8)
    .map((other) => ({
      title: `Tanie loty ${other.fromPhrase}`,
      href: other.originHref,
      badge: other.airport.iata,
      meta: `${other.totalRoutes} ${pluralPl(other.totalRoutes, 'trasa', 'trasy', 'tras')}`,
      description: `Ryanair: ${other.ryanairCount}, Wizz Air: ${other.wizzairCount}.`,
    }));
  sections.push({
    heading: `Więcej opcji wylotu ${origin.fromPhrase} i innych miast`,
    cards: [
      {
        title: `Pełna lista połączeń ${origin.fromPhrase}`,
        href: origin.connectionsHref,
        badge: `${origin.totalRoutes} ${pluralPl(origin.totalRoutes, 'trasa', 'trasy', 'tras')}`,
        meta: `Lotnisko ${origin.airport.iata}`,
        description: 'Wszystkie bezpośrednie kierunki posortowane według krajów.',
      },
      {
        title: `Wakacje all inclusive ${origin.fromPhrase}`,
        href: origin.wakacjeHref,
        badge: 'Wakacje',
        meta: 'Biura podróży',
        description: `Aktualne oferty zorganizowane z wylotem ${origin.fromPhrase}.`,
      },
      ...otherAirports,
    ],
  });
  return sections;
}

function buildOriginFaq(origin: OriginSummary): SeoFaqItem[] {
  const routeWord = pluralPl(origin.totalRoutes, 'bezpośrednie połączenie', 'bezpośrednie połączenia', 'bezpośrednich połączeń');
  const countryWord = pluralPl(origin.countryGroups.length, 'kraju', 'krajów', 'krajów');
  const topCountries = origin.countryGroups.slice(0, 4).map((group) => `${group.countryPl} (${group.routeCount})`).join(', ');
  return [
    {
      q: `Ile bezpośrednich tanich lotów odlatuje ${origin.fromPhrase} (${origin.airport.iata})?`,
      a: `Siatka z lotniska ${origin.airport.name} (${origin.airport.iata}) obejmuje ${origin.totalRoutes} ${routeWord} do ${origin.countryGroups.length} ${countryWord}. ${carrierSplitSentence(origin)}`,
    },
    {
      q: `Do jakich krajów jest najwięcej lotów ${origin.fromPhrase}?`,
      a: `Najbogatszą ofertę połączeń ${origin.fromPhrase} mają: ${topCountries}. Pełna lista wszystkich tras znajduje się na podstronie połączeń.`,
    },
    {
      q: `Ile trwa najkrótszy i najdłuższy lot ${origin.fromPhrase}?`,
      a: flightSpanSentence(origin) || `Czas lotu zależy od dystansu trasy z lotniska ${origin.airport.iata}.`,
    },
    {
      q: `Czy ${origin.fromPhrase} latają także wakacje all inclusive?`,
      a: `Tak, dla lotniska ${origin.airport.name} (${origin.airport.iata}) przygotowaliśmy osobne zestawienie ofert biur podróży w dziale Wakacje ${origin.fromPhrase}.`,
    },
  ];
}

function originFlightSpanStat(origin: OriginSummary): string {
  if (!origin.shortestRoute || !origin.longestRoute) return '—';
  return formatFlightRange(origin.shortestRoute.flightMinutes, origin.longestRoute.flightMinutes);
}

function buildOriginStats(origin: OriginSummary): SeoStat[] {
  const countriesNom = pluralPl(origin.countryGroups.length, 'kraj', 'kraje', 'krajów');
  return [
    { label: 'Bezpośrednie trasy', value: String(origin.totalRoutes), hint: `${origin.countryGroups.length} ${countriesNom}` },
    { label: 'Trasy Ryanair', value: String(origin.ryanairCount), hint: `z ${origin.airport.iata}` },
    { label: 'Trasy Wizz Air', value: String(origin.wizzairCount), hint: `z ${origin.airport.iata}` },
    { label: 'Czas lotu', value: originFlightSpanStat(origin), hint: 'szacowany przelot' },
  ];
}

function buildOriginJsonLd(origin: OriginSummary, snapshot: LotySnapshot, title: string, description: string): unknown[] {
  const path = origin.originHref;
  return [
    collectionPageSchema({
      path,
      name: title,
      description,
      dateModified: snapshot.day,
    }),
    itemListSchema({
      name: `Bezpośrednie kierunki lotów ${origin.fromPhrase} (${origin.airport.iata})`,
      path,
      items: origin.topRoutes.slice(0, TOP_ROUTES_LIMIT).map((route) => ({
        name: `${route.cityName} (${route.iata}), ${route.countryPl}`,
        path: route.citySlug ? `/city-break/${route.citySlug}` : origin.connectionsHref,
        description: `${formatCarriers(route.carriers)}, ${formatFlightDuration(route.flightMinutes)}`,
      })),
    }),
  ];
}

export function renderOriginHubPage(origin: OriginSummary, snapshot: LotySnapshot): GeneratedPage {
  const path = origin.originHref;
  const routesNom = pluralPl(origin.totalRoutes, 'bezpośrednia trasa', 'bezpośrednie trasy', 'bezpośrednich tras');
  const destsNom = pluralPl(origin.totalRoutes, 'kierunek', 'kierunki', 'kierunków');
  const destsGen = polishGenitivePlural(origin.totalRoutes, 'lotniska', 'lotnisk');
  const countriesGen = polishGenitivePlural(origin.countryGroups.length, 'kraju', 'krajów');
  const countriesLoc = polishGenitivePlural(origin.countryGroups.length, 'kraju', 'krajach');
  const title = `Tanie loty ${origin.fromPhrase} (${origin.airport.iata}) — ${origin.totalRoutes} ${routesNom} | Pan Peryskop`;
  const description = `Bezpośrednie tanie loty ${origin.fromPhrase} (${origin.airport.iata}): ${origin.totalRoutes} ${destsNom} Ryanair i Wizz Air do ${origin.countryGroups.length} ${countriesGen}, czas lotu i przewodniki city-break.`;
  const answerBox = `Z lotniska ${origin.airport.name} (${origin.airport.iata}) polecisz bezpośrednio do ${origin.totalRoutes} ${destsGen} w ${origin.countryGroups.length} ${countriesLoc}. ${carrierSplitSentence(origin)} ${flightSpanSentence(origin)} Sprawdź pełny wykaz tras oraz powiązane wyjazdy wakacyjne.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Lotnisko ${origin.airport.name} (${origin.airport.iata}) · Tanie loty`,
    h1: `Tanie loty ${origin.fromPhrase}`,
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(snapshot.day)}`,
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Tanie loty', href: '/tanie-loty' },
      { label: `${origin.airport.name} (${origin.airport.iata})` },
    ],
    stats: buildOriginStats(origin),
    bodyHtml: `<p>Zobacz <a href="${esc(origin.connectionsHref)}">kompletną listę wszystkich ${origin.totalRoutes} bezpośrednich połączeń ${esc(origin.fromPhrase)}</a> lub sprawdź zorganizowane <a href="${esc(origin.wakacjeHref)}">wakacje all inclusive i last minute ${esc(origin.fromPhrase)}</a>. Każde miasto z katalogu prowadzi do szczegółowego <a href="/city-break">przewodnika city-break</a>.</p>`,
    tables: [buildOriginDestinationsTable(origin), buildOriginCountriesTable(origin)],
    cardSections: buildOriginCardSections(origin, snapshot),
    faq: buildOriginFaq(origin),
    cta: {
      campaign: LOTY_CTA_CAMPAIGN,
      heading: `Szukaj tanich weekendów ${origin.fromPhrase} w aplikacji`,
      body: `Ustaw lotnisko ${origin.airport.name} (${origin.airport.iata}) jako domyślne w darmowej aplikacji iOS Pan Peryskop i porównuj ceny lotów z noclegami.`,
    },
    jsonLd: buildOriginJsonLd(origin, snapshot, title, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'loty',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.8,
    title,
    summary: description,
    section: 'loty-origin',
  };
}
