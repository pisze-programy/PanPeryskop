import { formatFlightRange } from '../../domain/flightCatalog';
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
import {
  crowdWordLabel,
  formatDecimalPl,
  weatherWordLabel,
  type CityBreakSnapshot,
  type CityGuideModel,
  type CountryGuideGroup,
} from './data';

export const CITYBREAK_CTA_CAMPAIGN = 'seo_citybreak';

export function flightSummaryCell(city: CityGuideModel): string {
  if (city.minFlightMinutes === null || city.maxFlightMinutes === null) return 'Z przesiadką';
  return formatFlightRange(city.minFlightMinutes, city.maxFlightMinutes);
}

function carRentalCell(city: CityGuideModel): SeoTableCell {
  if (!city.carRental) return { text: '—', muted: true };
  return `od ${formatPln(city.carRental.pricePln)}`;
}

function buildHubBudgetTable(snapshot: CityBreakSnapshot): SeoTable {
  return {
    caption: 'Najtańsze city-break z bezpośrednim lotem z Polski (szacowany budżet dzienny)',
    columns: [
      'Miasto',
      'Kraj',
      { label: 'Budżet/dzień', align: 'right' },
      { label: 'Lotniska PL', align: 'right' },
      { label: 'Czas lotu', align: 'right' },
      { label: 'Auto/dzień', align: 'right' },
    ],
    rows: snapshot.topBudgetCities.map((city) => [
      { text: city.namePl, href: city.path },
      city.countryPl,
      `ok. ${formatPln(city.dailyBudgetPln)}`,
      String(city.directOriginCount),
      flightSummaryCell(city),
      carRentalCell(city),
    ]),
  };
}

function buildHubConnectedTable(snapshot: CityBreakSnapshot): SeoTable {
  return {
    caption: 'Miasta z największą liczbą bezpośrednich lotów z Polski',
    columns: [
      'Miasto',
      'Kraj',
      { label: 'Lotniska PL', align: 'right' },
      'Polskie lotniska',
      { label: 'Czas lotu', align: 'right' },
      { label: 'Budżet/dzień', align: 'right' },
    ],
    rows: snapshot.topConnectedCities.map((city) => [
      { text: city.namePl, href: city.path },
      city.countryPl,
      String(city.directOriginCount),
      city.directOriginIatas.slice(0, 6).join(', '),
      flightSummaryCell(city),
      `ok. ${formatPln(city.dailyBudgetPln)}`,
    ]),
  };
}

function hubWarmestLiveRow(city: CityGuideModel): SeoTableCell[] {
  const season = city.targetMonthSeason;
  return [
    { text: city.namePl, href: city.path },
    city.countryPl,
    season ? `${formatDecimalPl(season.tempC)}°C` : '—',
    season ? weatherWordLabel(season.weather, season.sun) : '—',
    season ? crowdWordLabel(season.index) : '—',
    String(city.directOriginCount),
  ];
}

function buildHubWarmestTable(snapshot: CityBreakSnapshot): SeoTable {
  if (snapshot.hasLiveSeason) {
    return {
      caption: `Najcieplejsze kierunki na city-break w ${formatPlMonthLocative(snapshot.targetMonth)} (bezpośrednie loty z Polski)`,
      columns: ['Miasto', 'Kraj', { label: 'Temp. śr.', align: 'right' }, 'Pogoda', 'Tłumy', { label: 'Lotniska PL', align: 'right' }],
      rows: snapshot.warmestCities.map(hubWarmestLiveRow),
    };
  }
  return {
    caption: 'Słoneczne kierunki południowej Europy z bezpośrednim lotem z Polski',
    columns: [
      'Miasto',
      'Kraj',
      { label: 'Lotniska PL', align: 'right' },
      { label: 'Czas lotu', align: 'right' },
      { label: 'Budżet/dzień', align: 'right' },
      { label: 'Auto/dzień', align: 'right' },
    ],
    rows: snapshot.warmestCities.map((city) => [
      { text: city.namePl, href: city.path },
      city.countryPl,
      String(city.directOriginCount),
      flightSummaryCell(city),
      `ok. ${formatPln(city.dailyBudgetPln)}`,
      carRentalCell(city),
    ]),
  };
}

function buildHubCountriesTable(snapshot: CityBreakSnapshot): SeoTable {
  return {
    caption: `Indeks krajów — ${snapshot.cities.length} miast w ${snapshot.countriesCount} krajach`,
    columns: [
      'Kraj',
      { label: 'Miasta', align: 'right' },
      { label: 'Bezpośredni lot', align: 'right' },
      { label: 'Budżet od/dzień', align: 'right' },
      'Polecany przewodnik',
    ],
    rows: snapshot.countryGroups.map((group) => [
      group.countryPl,
      formatPlNumber(group.cities.length),
      formatPlNumber(group.directCount),
      `od ${formatPln(group.cheapestDailyPln)}`,
      { text: group.flagshipCity.namePl, href: group.flagshipCity.path },
    ]),
  };
}

function renderCountryCityLinks(group: CountryGuideGroup): string {
  const links = group.cities.map((city) => `<a href="${esc(city.path)}">${esc(city.namePl)}</a>`).join(', ');
  return `<li><strong>${esc(group.countryPl)} (${group.cities.length}):</strong> ${links}</li>`;
}

function renderHubDirectoryHtml(snapshot: CityBreakSnapshot): string {
  const items = snapshot.countryGroups.map(renderCountryCityLinks).join('');
  return `<p>Każdy przewodnik łączy dane o połączeniach z <a href="/tanie-loty">14 polskich lotnisk</a>, szacunkowy budżet dzienny, ocenę bezpieczeństwa i spacerowości oraz — w trybie na żywo — 12-miesięczną tabelę pogody i natężenia ruchu turystycznego. Jeśli szukasz zorganizowanego wyjazdu, sprawdź także <a href="/wakacje">wakacje all inclusive i last minute</a>.</p><details><summary>Pełny indeks ${snapshot.cities.length} miast według krajów (${snapshot.countriesCount} krajów)</summary><ul>${items}</ul></details>`;
}

function hubCityCard(city: CityGuideModel): SeoLinkCard {
  const originWord = pluralPl(city.directOriginCount, 'lotnisko', 'lotniska', 'lotnisk');
  const flightPart = city.minFlightMinutes !== null ? ` · ${flightSummaryCell(city)}` : '';
  return {
    title: city.namePl,
    href: city.path,
    badge: city.countryPl,
    meta: `${city.directOriginCount} ${originWord} w Polsce${flightPart}`,
    description: `Budżet dzienny ok. ${formatPln(city.dailyBudgetPln)}. Sprawdź połączenia, fakty i sezonowość.`,
  };
}

function buildHubRelatedCards(snapshot: CityBreakSnapshot): SeoLinkCard[] {
  return [
    {
      title: 'Tanie loty z 14 polskich lotnisk',
      href: '/tanie-loty',
      badge: 'Ryanair & Wizz Air',
      meta: 'Wszystkie trasy z Polski',
      description: 'Porównaj siatki połączeń ze wszystkich 14 portów lotniczych.',
    },
    {
      title: 'Wakacje all inclusive i last minute',
      href: '/wakacje',
      badge: '17 lotnisk',
      meta: snapshot.holidaySourcesLabel,
      description: 'Zorganizowane wyjazdy z przelotem i hotelem z Polski, Berlina i Pragi.',
    },
    {
      title: 'Mecze wyjazdowe w Europie',
      href: '/mecze-wyjazdowe',
      badge: 'Piłka nożna',
      meta: 'Ligi i puchary Europy',
      description: 'Zaplanuj weekend piłkarski w miastach z bezpośrednim dolotem.',
    },
    {
      title: 'Biegi i maratony w Europie',
      href: '/biegi-w-europie',
      badge: 'Biegi',
      meta: 'Kalendarz startów',
      description: 'Połącz city-break ze startem w europejskim maratonie lub półmaratonie.',
    },
  ];
}

function buildHubCardSections(snapshot: CityBreakSnapshot): SeoCardSection[] {
  return [
    {
      heading: 'Najpopularniejsze kierunki city-break z Polski',
      lead: 'Wybrane miasta z najszerszą siatką bezpośrednich połączeń z polskich lotnisk.',
      cards: snapshot.topConnectedCities.map(hubCityCard),
    },
    { heading: 'Powiązane działy Pan Peryskop', cards: buildHubRelatedCards(snapshot) },
  ];
}

function buildHubFaq(snapshot: CityBreakSnapshot): SeoFaqItem[] {
  const citiesAcc = pluralPl(snapshot.cities.length, 'miasto', 'miasta', 'miast');
  const cheapest = snapshot.topBudgetCities
    .slice(0, 3)
    .map((city) => `${city.namePl} (ok. ${formatPln(city.dailyBudgetPln)}/dzień)`)
    .join(', ');
  const connected = snapshot.topConnectedCities
    .slice(0, 3)
    .map((city) => `${city.namePl} (${city.directOriginCount} ${pluralPl(city.directOriginCount, 'lotnisko', 'lotniska', 'lotnisk')})`)
    .join(', ');
  return [
    {
      q: 'Ile miast obejmuje katalog city-break Pan Peryskop?',
      a: `Katalog obejmuje ${snapshot.cities.length} ${citiesAcc} w ${snapshot.countriesCount} krajach, w tym ${snapshot.directReachableCount} osiągalnych bezpośrednim lotem Ryanair lub Wizz Air z ${snapshot.totalPlAirports} polskich lotnisk.`,
    },
    {
      q: 'Które miasta na city-break z bezpośrednim lotem z Polski są najtańsze na miejscu?',
      a: `Najniższy szacowany budżet dzienny wśród kierunków z bezpośrednim lotem z Polski mają: ${cheapest}.`,
    },
    {
      q: 'Do których europejskich miast polecisz z największej liczby polskich lotnisk?',
      a: `Najwięcej bezpośrednich wylotów z Polski mają: ${connected}. Na stronie każdego miasta znajdziesz tabelę wszystkich polskich portów wylotu.`,
    },
    {
      q: 'Skąd pochodzą dane o pogodzie i tłumach turystycznych?',
      a: 'Indeks tłumów obliczamy na podstawie miesięcznych noclegów Eurostat (NUTS2), a średnie temperatury, opady i nasłonecznienie pochodzą z wieloletnich danych klimatycznych.',
    },
  ];
}

function buildHubStats(snapshot: CityBreakSnapshot): SeoStat[] {
  return [
    { label: 'Miasta w katalogu', value: String(snapshot.cities.length), hint: `${snapshot.countriesCount} krajów` },
    { label: 'Z bezpośrednim lotem', value: String(snapshot.directReachableCount), hint: `z ${snapshot.totalPlAirports} polskich lotnisk` },
    { label: 'Najniższy budżet/dzień', value: snapshot.topBudgetCities[0] ? `ok. ${formatPln(snapshot.topBudgetCities[0].dailyBudgetPln)}` : '—', hint: snapshot.topBudgetCities[0]?.namePl },
    {
      label: snapshot.totalMatchedEvents > 0 ? 'Nadchodzące mecze i biegi' : 'Polskie lotniska wylotu',
      value: snapshot.totalMatchedEvents > 0 ? formatPlNumber(snapshot.totalMatchedEvents) : String(snapshot.totalPlAirports),
      hint: snapshot.totalMatchedEvents > 0 ? 'w miastach katalogu' : 'Ryanair i Wizz Air',
    },
  ];
}

function buildHubJsonLd(snapshot: CityBreakSnapshot, path: string, title: string, description: string): unknown[] {
  return [
    collectionPageSchema({
      path,
      name: title,
      description,
      dateModified: snapshot.day,
    }),
    itemListSchema({
      name: 'Najpopularniejsze miasta na city-break z Polski',
      path,
      items: snapshot.topConnectedCities.map((city) => ({
        name: `${city.namePl} (${city.countryPl})`,
        path: city.path,
        description: `Bezpośrednie loty z ${city.directOriginCount} ${polishGenitivePlural(city.directOriginCount, 'polskiego lotniska', 'polskich lotnisk')}, budżet ok. ${formatPln(city.dailyBudgetPln)}/dzień`,
      })),
    }),
  ];
}

export function renderCityBreakHubPage(snapshot: CityBreakSnapshot): GeneratedPage {
  const path = '/city-break';
  const citiesAcc = pluralPl(snapshot.cities.length, 'miasto', 'miasta', 'miast');
  const guidesNom = pluralPl(snapshot.cities.length, 'przewodnik', 'przewodniki', 'przewodników');
  const title = `City-break w Europie — przewodniki po ${snapshot.cities.length} miastach | Pan Peryskop`;
  const description = `Porównaj ${snapshot.cities.length} ${citiesAcc} w ${snapshot.countriesCount} krajach na city-break: bezpośrednie loty z ${snapshot.totalPlAirports} polskich lotnisk, szacowany budżet dzienny, 12-miesięczna pogoda, tłumy i wydarzenia.`;
  const answerBox = `Katalog city-break Pan Peryskop obejmuje ${snapshot.cities.length} ${citiesAcc} w ${snapshot.countriesCount} krajach, w tym ${snapshot.directReachableCount} z bezpośrednimi lotami Ryanair i Wizz Air z ${snapshot.totalPlAirports} polskich lotnisk. Porównaj szacowany budżet dzienny, 12-miesięczną pogodę i indeks tłumów turystycznych oraz sprawdź lokalne mecze i biegi w każdym mieście.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Przewodniki city-break · ${snapshot.cities.length} ${citiesAcc} · ${snapshot.countriesCount} krajów`,
    h1: `City-break w Europie — ${snapshot.cities.length} ${guidesNom}`,
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(snapshot.day)}`,
    mdHref: '/city-break.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'City-break' }],
    stats: buildHubStats(snapshot),
    bodyHtml: renderHubDirectoryHtml(snapshot),
    tables: [
      buildHubBudgetTable(snapshot),
      buildHubConnectedTable(snapshot),
      buildHubWarmestTable(snapshot),
      buildHubCountriesTable(snapshot),
    ],
    cardSections: buildHubCardSections(snapshot),
    faq: buildHubFaq(snapshot),
    cta: {
      campaign: CITYBREAK_CTA_CAMPAIGN,
      heading: 'Planuj city-break na jednej mapie w Pan Peryskop',
      body: 'Przeglądaj wszystkie 322 miasta z wykresem sezonowości, cenami lotów z wybranego lotniska i rekomendowanymi noclegami w darmowej aplikacji iOS.',
    },
    jsonLd: buildHubJsonLd(snapshot, path, title, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'citybreak',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.9,
    title,
    summary: description,
    section: 'citybreak-hub',
    feedItem: {
      title: `Przewodniki city-break: ${snapshot.cities.length} ${citiesAcc} z lotami z Polski`,
      path,
      summary: description,
      updated: snapshot.generatedAt,
      category: 'city-break',
    },
  };
}
