import { haversineKm } from '../../../travel/reachability';
import {
  formatCarriers,
  formatFlightDuration,
  formatFlightRange,
  type CityDirectFlight,
} from '../../domain/flightCatalog';
import {
  formatPlDate,
  formatPlDateShort,
  formatPlMonth,
  formatPlMonthLocative,
  formatPln,
  formatPlNumber,
  pluralPl,
  polishGenitivePlural,
} from '../../domain/polish';
import type { GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { eventSchema, touristDestinationSchema } from '../../render/schema';
import {
  airQualityWordLabel,
  crowdWordLabel,
  formatDecimalPl,
  resolveRelatedCities,
  scoreWordLabel,
  weatherWordLabel,
  type CityBreakSnapshot,
  type CityGuideModel,
  type CityMatchedEvent,
} from './data';
import { CITYBREAK_CTA_CAMPAIGN, flightSummaryCell } from './hubPage';

const WARSAW_COORDS = { lat: 52.2297, lng: 21.0122 };
const MAX_JSONLD_EVENTS = 10;

function capitalizeWord(word: string): string {
  if (!word) return word;
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function formatMonthListLocative(months: readonly number[]): string {
  const names = months.map((month) => formatPlMonthLocative(month));
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} i ${names[names.length - 1]}`;
}

function cityFlightSentence(city: CityGuideModel): string {
  if (city.directOriginCount > 0 && city.minFlightMinutes !== null && city.maxFlightMinutes !== null) {
    const originWord = pluralPl(city.directOriginCount, 'polskiego lotniska', 'polskich lotnisk', 'polskich lotnisk');
    const span = formatFlightRange(city.minFlightMinutes, city.maxFlightMinutes);
    return `Do miasta polecisz bezpośrednio z ${city.directOriginCount} ${originWord} (${span}).`;
  }
  if (city.entry.airports.length > 0) {
    return `Najbliższe porty lotnicze to ${city.entry.airports.slice(0, 3).join(', ')} (dojazd z przesiadką lub połączeniem lokalnym).`;
  }
  return 'Dojazd z Polski odbywa się koleją, autobusem lub lotem na najbliższe regionalne lotnisko.';
}

function citySeasonSentence(city: CityGuideModel): string {
  if (city.bestMonths.length > 0) {
    return `Najlepsze warunki pogodowe i ruch turystyczny przypadają w ${formatMonthListLocative(city.bestMonths)}.`;
  }
  return 'Przewodnik zestawia oceny bezpieczeństwa, spacerowości i jakości powietrza.';
}

function buildCityAnswerBox(city: CityGuideModel): string {
  return `${city.namePl} (${city.countryPl}) to kierunek na city-break z szacowanym budżetem ok. ${formatPln(city.dailyBudgetPln)} dziennie na miejscu. ${cityFlightSentence(city)} ${citySeasonSentence(city)}`;
}

function cityAirportsHint(city: CityGuideModel): string {
  if (city.directOriginCount > 0) return city.directOriginIatas.slice(0, 5).join(', ');
  if (city.entry.airports.length > 0) return `Pobliskie: ${city.entry.airports.slice(0, 3).join(', ')}`;
  return 'dojazd lądowy';
}

function buildCityStats(city: CityGuideModel): SeoStat[] {
  const kmFromWarsaw = Math.round(haversineKm(WARSAW_COORDS.lat, WARSAW_COORDS.lng, city.entry.lat, city.entry.lng));
  const stats: SeoStat[] = [
    { label: 'Czas lotu z Polski', value: flightSummaryCell(city), hint: `ok. ${formatPlNumber(kmFromWarsaw)} km od Warszawy` },
    { label: 'Bezpośrednie lotniska PL', value: city.directOriginCount > 0 ? String(city.directOriginCount) : 'Brak', hint: cityAirportsHint(city) },
    { label: 'Szacowany budżet dzienny', value: `ok. ${formatPln(city.dailyBudgetPln)}`, hint: 'koszt pobytu na miejscu' },
  ];
  if (city.carRental) {
    stats.push({ label: 'Wynajem auta', value: `od ${formatPln(city.carRental.pricePln)}/dzień`, hint: `lotnisko ${city.carRental.iata}` });
  }
  if (city.luggage) {
    stats.push({ label: 'Przechowalnia bagażu', value: `od ${formatPln(city.luggage.pricePln)}/dzień`, hint: 'Radical Storage' });
  }
  return stats;
}

function directFlightRow(flight: CityDirectFlight): SeoTableCell[] {
  return [
    { text: flight.origin.name, href: flight.originHref },
    flight.origin.iata,
    `${flight.destAirportName} (${flight.destIata})`,
    formatCarriers(flight.carriers),
    formatFlightDuration(flight.flightMinutes),
    { text: 'Połączenia', href: flight.connectionsHref },
  ];
}

function buildDirectFlightsTable(city: CityGuideModel): SeoTable | null {
  if (city.directFlights.length === 0) return null;
  return {
    caption: `Bezpośrednie loty z Polski — ${city.namePl}`,
    columns: [
      'Lotnisko w Polsce',
      { label: 'IATA', align: 'center' },
      'Lotnisko docelowe',
      'Linie lotnicze',
      { label: 'Czas lotu', align: 'right' },
      'Pełna siatka',
    ],
    rows: city.directFlights.map(directFlightRow),
  };
}

function buildSeasonTable(city: CityGuideModel): SeoTable | null {
  if (city.season.length === 0) return null;
  return {
    caption: `Pogoda i tłumy w ciągu roku — ${city.namePl} (12 miesięcy)`,
    columns: ['Miesiąc', { label: 'Temp. śr. °C', align: 'right' }, { label: 'Deszcz', align: 'right' }, 'Słońce', 'Tłumy'],
    rows: city.season.map((item) => [
      capitalizeWord(formatPlMonth(item.month)),
      `${formatDecimalPl(item.tempC)}°C`,
      `${formatDecimalPl(item.precipMm)} mm/d`,
      weatherWordLabel(item.weather, item.sun),
      crowdWordLabel(item.index),
    ]),
  };
}

function appendFactRow(rows: SeoTableCell[][], label: string, value: string | null): void {
  if (!value) return;
  rows.push([label, value]);
}

function buildFactsTable(city: CityGuideModel): SeoTable {
  const facts = city.entry.facts;
  const rows: SeoTableCell[][] = [
    ['Szacowany budżet dzienny', `ok. ${formatPln(city.dailyBudgetPln)}`],
    ['Szacowany koszt miesięczny', `ok. ${formatPln(city.monthlyBudgetPln)}`],
    ['Internet', `${formatPlNumber(facts.internetMbps)} Mb/s`],
  ];
  appendFactRow(rows, 'Bezpieczeństwo', scoreWordLabel(facts.safety));
  appendFactRow(rows, 'Spacerowość (zwiedzanie pieszo)', scoreWordLabel(facts.walkability));
  appendFactRow(rows, 'Życie nocne', scoreWordLabel(facts.nightlife));
  appendFactRow(rows, 'Język angielski', scoreWordLabel(facts.english));
  rows.push(['Jakość powietrza (średnia roczna)', `${airQualityWordLabel(facts.airQualityYear)} (AQI ${facts.airQualityYear})`]);
  appendFactRow(rows, 'Czystość', scoreWordLabel(facts.cleanliness));
  appendFactRow(rows, 'Rozrywka i atrakcje', scoreWordLabel(facts.fun));
  appendFactRow(rows, 'Opieka zdrowotna', scoreWordLabel(facts.healthcare));
  appendFactRow(rows, 'Przyjazne kobietom', scoreWordLabel(facts.femaleFriendly));
  rows.push(['Liczba mieszkańców', formatPlNumber(city.entry.population)]);
  return { caption: `Praktyczne informacje o mieście — ${city.namePl}`, columns: ['Kategoria', 'Ocena / dane'], rows };
}

function eventKindCell(tag: string): SeoTableCell {
  if (tag === 'biegi') return { text: 'Bieg', href: '/biegi-w-europie' };
  if (tag === 'pilka-nozna') return { text: 'Mecz piłkarski', href: '/mecze-wyjazdowe' };
  return 'Wydarzenie';
}

function cityEventRow(event: CityMatchedEvent): SeoTableCell[] {
  return [
    formatPlDateShort(event.startIso),
    event.title,
    eventKindCell(event.tag),
    event.city,
    event.distanceKm <= 2 ? 'Centrum' : `ok. ${event.distanceKm} km`,
  ];
}

function buildEventsTable(city: CityGuideModel): SeoTable | null {
  if (city.events.length === 0) return null;
  return {
    caption: `Nadchodzące mecze i biegi w mieście ${city.namePl} i okolicy`,
    columns: ['Data', 'Wydarzenie', 'Typ', 'Miasto', { label: 'Odległość', align: 'right' }],
    rows: city.events.map(cityEventRow),
  };
}

function buildCityBodyHtml(city: CityGuideModel): string {
  if (city.directOriginCount > 0) {
    const first = city.directFlights[0];
    return `<p>Najszybszy bezpośredni lot z Polski do miasta ${esc(city.namePl)} startuje z lotniska <a href="${esc(first.originHref)}">${esc(first.origin.name)} (${esc(first.origin.iata)})</a> i trwa ${esc(formatFlightDuration(first.flightMinutes))}. Zobacz także wszystkie <a href="/tanie-loty">tanie loty z 14 polskich lotnisk</a> oraz katalog <a href="/city-break">322 miast na city-break</a>.</p>`;
  }
  const airportText =
    city.entry.airports.length > 0
      ? `Najbliższe porty lotnicze to ${esc(city.entry.airports.slice(0, 4).join(', '))}.`
      : 'Najwygodniejszy dojazd zapewniają połączenia kolejowe, autobusowe lub lot do sąsiedniego hubu.';
  return `<p>Miasto ${esc(city.namePl)} nie ma obecnie bezpośrednich tanich lotów Ryanair ani Wizz Air z Polski. ${airportText} Sprawdź bezpośrednie połączenia do sąsiednich miast poniżej lub wróć do <a href="/tanie-loty">siatki lotów z 14 polskich lotnisk</a> i <a href="/city-break">katalogu 322 miast</a>.</p>`;
}

function relatedCityCard(origin: CityGuideModel, other: CityGuideModel, includeDistance: boolean): SeoLinkCard {
  const km = Math.round(haversineKm(origin.entry.lat, origin.entry.lng, other.entry.lat, other.entry.lng));
  const flightHint =
    other.directOriginCount > 0
      ? `Bezpośrednie loty z ${other.directOriginCount} ${polishGenitivePlural(other.directOriginCount, 'lotniska', 'lotnisk')} w Polsce`
      : 'Dojazd z przesiadką';
  const meta = includeDistance
    ? `ok. ${formatPlNumber(km)} km · budżet ok. ${formatPln(other.dailyBudgetPln)}/dzień`
    : `Budżet ok. ${formatPln(other.dailyBudgetPln)}/dzień`;
  return { title: other.namePl, href: other.path, badge: other.countryPl, meta, description: `${flightHint}.` };
}

function buildCityCardSections(city: CityGuideModel, snapshot: CityBreakSnapshot): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  const nearby = resolveRelatedCities(city.entry.nearby, snapshot.cityById, new Set([city.slug]), 6);
  if (nearby.length > 0) {
    sections.push({
      heading: `Miasta w pobliżu — ${city.namePl}`,
      lead: 'Kierunki w regionie, które łatwo połączyć z wizytą lub wybrać jako alternatywę.',
      cards: nearby.map((other) => relatedCityCard(city, other, true)),
    });
  }
  const excludeForSimilar = new Set([city.slug, ...nearby.map((item) => item.slug)]);
  const similar = resolveRelatedCities([...city.entry.similar, ...city.entry.next], snapshot.cityById, excludeForSimilar, 6);
  if (similar.length > 0) {
    sections.push({
      heading: 'Podobne kierunki na city-break',
      cards: similar.map((other) => relatedCityCard(city, other, false)),
    });
  }
  return sections;
}

function cityExtrasSentence(city: CityGuideModel): string {
  const extras: string[] = [];
  if (city.carRental) {
    extras.push(`wynajem auta przy lotnisku ${city.carRental.iata} zaczyna się od ${formatPln(city.carRental.pricePln)}/dzień`);
  }
  if (city.luggage) {
    extras.push(`przechowalnia bagażu Radical Storage kosztuje od ${formatPln(city.luggage.pricePln)}/dzień`);
  }
  return extras.length > 0 ? ` Dodatkowo ${extras.join(', a ')}.` : '';
}

function buildCityFaq(city: CityGuideModel): SeoFaqItem[] {
  const originList = city.directOriginIatas.slice(0, 6).join(', ');
  const flightAnswer =
    city.directOriginCount > 0 && city.minFlightMinutes !== null && city.maxFlightMinutes !== null
      ? `Tak, bezpośrednie loty Ryanair lub Wizz Air do miasta ${city.namePl} odbywają się z ${city.directOriginCount} ${polishGenitivePlural(city.directOriginCount, 'polskiego lotniska', 'polskich lotnisk')} (${originList}). Szacowany czas przelotu wynosi ${formatFlightRange(city.minFlightMinutes, city.maxFlightMinutes)}.`
      : `Obecnie Ryanair i Wizz Air nie oferują bezpośrednich lotów z Polski do miasta ${city.namePl}. Możesz dolecieć na pobliskie lotnisko (${city.entry.airports.slice(0, 3).join(', ') || 'w regionie'}) lub zaplanować podróż z przesiadką.`;
  const bestTimeAnswer =
    city.bestMonths.length > 0
      ? `Na podstawie danych pogodowych i natężenia ruchu turystycznego najbardziej komfortowe miesiące na wyjazd do miasta ${city.namePl} to ${formatMonthListLocative(city.bestMonths)}.`
      : 'Wiosna (kwiecień–czerwiec) oraz wczesna jesień (wrzesień–październik) zazwyczaj zapewniają łagodniejszą pogodę i mniejsze tłumy niż szczyt lata.';
  const safety = scoreWordLabel(city.entry.facts.safety) ?? 'Dobrze';
  const walk = scoreWordLabel(city.entry.facts.walkability) ?? 'Dobrze';
  const english = scoreWordLabel(city.entry.facts.english) ?? 'Dobrze';
  return [
    { q: `Czy z Polski są bezpośrednie tanie loty do miasta ${city.namePl}?`, a: flightAnswer },
    {
      q: `Ile kosztuje dzień na miejscu w mieście ${city.namePl}?`,
      a: `Szacowany dzienny koszt pobytu w mieście ${city.namePl} wynosi około ${formatPln(city.dailyBudgetPln)} na osobę (miesięcznie ok. ${formatPln(city.monthlyBudgetPln)}).${cityExtrasSentence(city)}`,
    },
    { q: `Kiedy najlepiej zaplanować city-break w mieście ${city.namePl}?`, a: bestTimeAnswer },
    {
      q: `Jak wypada ${city.namePl} pod względem bezpieczeństwa i zwiedzania pieszo?`,
      a: `W naszym zestawieniu ${city.namePl} ma ocenę bezpieczeństwa „${safety}”, spacerowości „${walk}” oraz znajomości języka angielskiego „${english}”. Średnia prędkość internetu wynosi ${formatPlNumber(city.entry.facts.internetMbps)} Mb/s.`,
    },
  ];
}

function buildCityJsonLd(city: CityGuideModel, description: string): unknown[] {
  const destinationNode = touristDestinationSchema({
    name: city.namePl,
    description,
    path: city.path,
    country: city.countryPl,
    lat: city.entry.lat,
    lng: city.entry.lng,
    image: city.entry.imageLargeUrl || undefined,
    touristType: ['City break', 'Weekend trip'],
  });
  const eventNodes = city.events.slice(0, MAX_JSONLD_EVENTS).map((event) =>
    eventSchema({
      name: event.title,
      startDate: event.startIso,
      path: city.path,
      locationName: event.city || city.namePl,
      city: city.namePl,
      country: city.countryPl,
      eventType: 'SportsEvent',
      offersUrl: event.link ?? undefined,
    }),
  );
  return [destinationNode, ...eventNodes];
}

function collectCityTables(city: CityGuideModel): SeoTable[] {
  return [buildDirectFlightsTable(city), buildSeasonTable(city), buildFactsTable(city), buildEventsTable(city)].filter(
    (table): table is SeoTable => table !== null,
  );
}

export function renderCityGuidePage(city: CityGuideModel, snapshot: CityBreakSnapshot): GeneratedPage {
  const title = `${city.namePl} (${city.countryPl}) — city-break, loty z Polski, pogoda i budżet | Pan Peryskop`;
  const flightDesc =
    city.directOriginCount > 0
      ? `bezpośrednie loty z ${city.directOriginCount} ${polishGenitivePlural(city.directOriginCount, 'polskiego lotniska', 'polskich lotnisk')}`
      : 'dojazd i pobliskie lotniska';
  const description = `Przewodnik city-break po mieście ${city.namePl} (${city.countryPl}): ${flightDesc}, szacowany budżet ok. ${formatPln(city.dailyBudgetPln)}/dzień, praktyczne fakty i sezonowość.`;
  const html = renderSeoPage({
    path: city.path,
    title,
    description,
    kicker: `${city.countryPl} · Przewodnik city-break`,
    h1: `${city.namePl} — przewodnik city-break`,
    answerBox: buildCityAnswerBox(city),
    updatedLabel: `Aktualizacja: ${formatPlDate(snapshot.day)}`,
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'City-break', href: '/city-break' },
      { label: city.namePl },
    ],
    stats: buildCityStats(city),
    bodyHtml: buildCityBodyHtml(city),
    tables: collectCityTables(city),
    cardSections: buildCityCardSections(city, snapshot),
    faq: buildCityFaq(city),
    cta: {
      campaign: CITYBREAK_CTA_CAMPAIGN,
      heading: `Sprawdź loty i noclegi do miasta ${city.namePl} w aplikacji`,
      body: `W darmowej aplikacji iOS Pan Peryskop porównasz ceny biletów z wybranego polskiego lotniska, wykres tłumów i hotele w centrum miasta ${city.namePl}.`,
    },
    jsonLd: buildCityJsonLd(city, description),
    ogImage: city.entry.imageLargeUrl || undefined,
    ogType: 'article',
  });
  return {
    path: city.path,
    html,
    sitemapGroup: 'citybreak',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: city.directOriginCount > 0 ? 0.7 : 0.6,
    title,
    summary: description,
    section: 'citybreak-city',
  };
}
