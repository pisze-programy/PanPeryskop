import { formatPlMonth, formatPln } from '../../domain/polish';
import type { SeoFaqItem } from '../../domain/types';
import {
  cheapestMonthFromSummaries,
  type AirportRouteSummary,
  type AirportSummary,
  type CountrySummary,
  type RegionSummary,
  type ThemeSummary,
  type WakacjeDataset,
} from './data';
import {
  boardLabelForGroup,
  countryGrammarFor,
  countryInPhrase,
  countryToPhrase,
  formatAirportCountFromPl,
  formatAvailableOffersPl,
  formatCountryCountInPl,
  formatCountryCountToPl,
  formatOfferCountAccusativePl,
  formatOfferCountPl,
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_AIRPORTS,
  type WakacjeThemeSpec,
} from './grammar';

function findCheapestCountry(countries: readonly CountrySummary[]): CountrySummary | null {
  const priced = countries.filter((country) => country.minPrice !== null);
  if (priced.length === 0) return null;
  return priced.reduce((best, item) => ((item.minPrice ?? Infinity) < (best.minPrice ?? Infinity) ? item : best));
}

export function buildHubFaq(dataset: WakacjeDataset): SeoFaqItem[] {
  const cheapestCountry = findCheapestCountry(dataset.countries);
  const bestMonth = cheapestMonthFromSummaries(dataset.overallMonths);
  const aiPart =
    dataset.allInclusiveMinPrice !== null
      ? `, a pakiety All Inclusive od ${formatPln(dataset.allInclusiveMinPrice)}`
      : '';
  const priceAnswer =
    dataset.isLive && dataset.minPrice !== null && cheapestCountry
      ? `W aktualnym przeglądzie najtańsze wakacje zaczynają się od ${formatPln(dataset.minPrice)} za osobę (kierunek: ${cheapestCountry.name})${aiPart}. Łącznie monitorujemy ${formatOfferCountAccusativePl(dataset.totalOfferCount)} ${formatCountryCountInPl(dataset.countries.length)}.`
      : `Ceny pakietów wakacyjnych zależą od terminu, standardu hotelu i wyżywienia. Pan Peryskop codziennie aktualizuje oferty All Inclusive, Last Minute, egzotyki i wycieczek objazdowych z ${dataset.sourcesLabel}.`;
  const monthAnswer = bestMonth
    ? `Najniższe ceny w obecnym zestawieniu występują w miesiącu ${formatPlMonth(bestMonth.yearMonth)} — oferty zaczynają się od ${formatPln(bestMonth.minPrice)} (${formatOfferCountPl(bestMonth.count)}).`
    : 'Najkorzystniejsze ceny zwykle pojawiają się poza szczytem ferii i wakacji szkolnych oraz w oknie Last Minute do 14 dni przed wylotem.';
  return [
    { q: 'Ile kosztują najtańsze wakacje z biurem podróży?', a: priceAnswer },
    {
      q: 'Z jakich lotnisk mogę wylecieć na wakacje przez Pan Peryskop?',
      a: `Porównujemy wyloty ${formatAirportCountFromPl(WAKACJE_AIRPORTS.length)}: 15 lotnisk w Polsce (Warszawa Chopin, Modlin, Radom, Katowice, Gdańsk, Kraków, Wrocław, Poznań, Rzeszów, Łódź, Lublin, Bydgoszcz, Szczecin, Zielona Góra, Olsztyn) oraz z Berlina i Pragi.`,
    },
    { q: 'Kiedy najtaniej polecieć na wakacje?', a: monthAnswer },
    {
      q: 'Skąd pochodzą oferty i jak wykrywacie prawdziwe spadki cen?',
      a: `Oferty pobieramy codziennie z ${dataset.sourcesLabel}, a ceny archiwizujemy przez 30 dni. Spadek ceny oznaczamy wyłącznie po potwierdzeniu względem historii lub różnicy między touroperatorami dla tego samego hotelu i terminu.`,
    },
  ];
}

export function buildThemeFaq(
  theme: WakacjeThemeSpec,
  summary: ThemeSummary,
  countries: readonly CountrySummary[],
  sourcesLabel: string,
): SeoFaqItem[] {
  const topCountries = countries.slice(0, 4).map((c) => c.name);
  const bestMonth = cheapestMonthFromSummaries(summary.months);
  const priceAnswer =
    summary.minPrice !== null && summary.offerCount > 0
      ? `Obecnie w kategorii ${theme.shortTitle} ${formatAvailableOffersPl(summary.offerCount)}, a najniższa cena wynosi ${formatPln(summary.minPrice)} za osobę.`
      : `Kategoria ${theme.shortTitle} jest odświeżana codziennie o poranku na podstawie ofert z ${sourcesLabel} ze wszystkich 17 lotnisk wylotu.`;
  const destAnswer =
    topCountries.length > 0
      ? `Najwięcej ofert w kategorii ${theme.shortTitle} znajdziesz obecnie w kierunkach: ${topCountries.join(', ')}.`
      : 'Najpopularniejsze kierunki obejmują Egipt, Turcję, Grecję, Hiszpanię, Tunezję, Cypr oraz kierunki egzotyczne.';
  const timeAnswer = bestMonth
    ? `Najniższe stawki w kategorii ${theme.shortTitle} widać obecnie w terminie ${formatPlMonth(bestMonth.yearMonth)} (od ${formatPln(bestMonth.minPrice)}).`
    : 'W aplikacji Pan Peryskop na iOS możesz filtrować oferty według okna dat, liczby nocy, lotniska i budżetu.';
  return [
    { q: `Od jakiej ceny zaczynają się oferty: ${theme.title}?`, a: priceAnswer },
    { q: `Jakie kraje dominują w kategorii ${theme.shortTitle}?`, a: destAnswer },
    { q: `Kiedy najtaniej rezerwować ${theme.shortTitle.toLowerCase()}?`, a: timeAnswer },
  ];
}

function buildAirportPriceAnswer(summary: AirportSummary): string {
  const { airport } = summary;
  const cheapestRoute = [...summary.countries].sort((a, b) => a.minPrice - b.minPrice)[0];
  if (summary.minPrice !== null && cheapestRoute) {
    return `Z lotniska ${airport.name} (${airport.code}) ${formatAvailableOffersPl(summary.offerCount)} ${formatCountryCountToPl(summary.countries.length)}. Najtańsze oferty zaczynają się od ${formatPln(summary.minPrice)} (${cheapestRoute.countryName}).`;
  }
  if (summary.minPrice !== null && summary.offerCount > 0) {
    return `Z lotniska ${airport.name} (${airport.code}) ${formatAvailableOffersPl(summary.offerCount)}. Najtańsze oferty zaczynają się od ${formatPln(summary.minPrice)} za osobę.`;
  }
  return `Lotnisko ${airport.name} (${airport.code}) obsługuje wyloty czarterowe i pakietowe do najpopularniejszych kurortów Europy, Afryki Północnej i kierunków egzotycznych.`;
}

export function buildAirportFaq(summary: AirportSummary): SeoFaqItem[] {
  const { airport } = summary;
  const bestMonth = cheapestMonthFromSummaries(summary.months);
  const aiAnswer =
    summary.allInclusiveMinPrice !== null
      ? `Pakiety All Inclusive z wylotem ${airport.fromPhrase} zaczynają się obecnie od ${formatPln(summary.allInclusiveMinPrice)} za osobę.`
      : `Dostępność i minimalne ceny pakietów All Inclusive ${airport.fromPhrase} odświeżamy codziennie w aplikacji Pan Peryskop.`;
  const monthAnswer = bestMonth
    ? `Najtańsze wyloty ${airport.fromPhrase} przypadają obecnie na ${formatPlMonth(bestMonth.yearMonth)} — ceny startują od ${formatPln(bestMonth.minPrice)}.`
    : `W aplikacji Pan Peryskop sprawdzisz również szybkie loty weekendowe oraz pełny kalendarz wylotów ${airport.fromPhrase}.`;
  return [
    { q: `Ile kosztują najtańsze wakacje ${airport.fromPhrase}?`, a: buildAirportPriceAnswer(summary) },
    { q: `Od jakiej ceny są dostępne wakacje All Inclusive ${airport.fromPhrase}?`, a: aiAnswer },
    { q: `Kiedy najtaniej wylecieć na wakacje ${airport.fromPhrase}?`, a: monthAnswer },
  ];
}

function resolveCountrySeasonAnswer(country: CountrySummary, toPhrase: string): string {
  const grammar = countryGrammarFor(country.name, country.slug);
  const bestMonth = cheapestMonthFromSummaries(country.months);
  if (bestMonth) {
    const seasonalNote = grammar ? ` Tradycyjny najlepszy okres na wyjazd to ${grammar.bestMonths}.` : '';
    return `Najniższe ceny wylotów ${toPhrase} pojawiają się obecnie w miesiącu ${formatPlMonth(bestMonth.yearMonth)} (od ${formatPln(bestMonth.minPrice)}).${seasonalNote}`;
  }
  if (grammar) return `Najpopularniejszy sezon na wyjazd ${toPhrase} to ${grammar.bestMonths}.`;
  return `Najkorzystniejsze ceny wyjazdów ${toPhrase} pojawiają się przed i po szczycie wakacyjnym.`;
}

export function buildCountryFaq(country: CountrySummary, sourcesLabel: string): SeoFaqItem[] {
  const inPhrase = countryInPhrase(country.name, country.slug);
  const toPhrase = countryToPhrase(country.name, country.slug);
  const cheapestAirport = [...country.airports].sort((a, b) => a.minPrice - b.minPrice)[0];
  const aiSentence =
    country.allInclusiveMinPrice !== null ? ` Opcja All Inclusive kosztuje od ${formatPln(country.allInclusiveMinPrice)}.` : '';
  const priceAnswer =
    country.minPrice !== null
      ? `Najtańsze wakacje ${inPhrase} zaczynają się obecnie od ${formatPln(country.minPrice)} za osobę (${formatOfferCountPl(country.offerCount)}).${aiSentence}`
      : `Ceny wyjazdów ${toPhrase} zależą od sezonu, długości pobytu i rodzaju wyżywienia. Aktualny przegląd ofert z ${sourcesLabel} odświeżamy codziennie.`;
  const airportAnswer = cheapestAirport
    ? `Wyloty ${toPhrase} dostępne są obecnie ${formatAirportCountFromPl(country.airports.length)}, a najniższe ceny widać ${cheapestAirport.airport.fromPhrase} (od ${formatPln(cheapestAirport.minPrice)}).`
    : `Wyjazdy ${toPhrase} realizowane są z głównych polskich lotnisk (m.in. Warszawa, Katowice, Gdańsk, Kraków, Wrocław, Poznań) oraz z Berlina i Pragi.`;
  return [
    { q: `Ile kosztują wakacje ${inPhrase}?`, a: priceAnswer },
    { q: `Z jakich lotnisk można polecieć ${toPhrase}?`, a: airportAnswer },
    { q: `Kiedy najlepiej i najtaniej lecieć ${toPhrase}?`, a: resolveCountrySeasonAnswer(country, toPhrase) },
  ];
}

export function buildRegionFaq(region: RegionSummary, sourcesLabel: string): SeoFaqItem[] {
  const bestMonth = cheapestMonthFromSummaries(region.months);
  const airportsText = region.airports
    .map((code) => WAKACJE_AIRPORT_BY_CODE.get(code)?.shortName ?? code)
    .slice(0, 6)
    .join(', ');
  const airportsAnswer =
    region.airports.length > 0
      ? `Oferty do regionu ${region.name} obejmują obecnie wyloty ${formatAirportCountFromPl(region.airports.length)}: ${airportsText}.`
      : `Wyloty do regionu ${region.name} są realizowane z głównych lotnisk w Polsce oraz z Berlina i Pragi.`;
  const aiSuffix =
    region.allInclusiveMinPrice !== null ? `, w tym All Inclusive od ${formatPln(region.allInclusiveMinPrice)}` : '';
  return [
    {
      q: `Od jakiej ceny zaczynają się wakacje w regionie ${region.name}?`,
      a: `Aktualnie w regionie ${region.name} (${region.countryName}) ${formatAvailableOffersPl(region.offerCount)} od ${formatPln(region.minPrice)} za osobę${aiSuffix}.`,
    },
    {
      q: `Z jakich lotnisk są dostępne wyloty do regionu ${region.name}?`,
      a: airportsAnswer,
    },
    {
      q: `Kiedy najtaniej zaplanować urlop w regionie ${region.name}?`,
      a: bestMonth
        ? `Najniższe ceny wyjazdów do regionu ${region.name} widać obecnie w miesiącu ${formatPlMonth(bestMonth.yearMonth)} — od ${formatPln(bestMonth.minPrice)}.`
        : `Ceny w regionie ${region.name} zmieniają się codziennie wraz z dostępnością czarterów z ${sourcesLabel}.`,
    },
  ];
}

export function buildAirportCountryFaq(route: AirportRouteSummary, sourcesLabel: string): SeoFaqItem[] {
  const { airport, countryName, countrySlug } = route;
  const toPhrase = countryToPhrase(countryName, countrySlug);
  const bestMonth = cheapestMonthFromSummaries(route.months);
  const boardsText = route.boards
    .map((b) => `${boardLabelForGroup(b.group)} od ${formatPln(b.minPrice)}`)
    .join(', ');
  const aiSuffix =
    route.allInclusiveMinPrice !== null ? `, a All Inclusive od ${formatPln(route.allInclusiveMinPrice)}` : '';
  return [
    {
      q: `Ile kosztują wakacje ${toPhrase} ${airport.fromPhrase}?`,
      a: `W aktualnym przeglądzie ${formatAvailableOffersPl(route.offerCount)} ${toPhrase} z wylotem ${airport.fromPhrase} (${airport.code}). Ceny zaczynają się od ${formatPln(route.minPrice)} za osobę${aiSuffix}.`,
    },
    {
      q: `Jakie opcje wyżywienia są dostępne na trasie ${airport.shortName} – ${countryName}?`,
      a: boardsText
        ? `Dostępne warianty wyżywienia: ${boardsText}.`
        : 'Na tej trasie dostępne są pakiety od samych śniadań po pełne All Inclusive.',
    },
    {
      q: `Kiedy najtaniej polecieć ${toPhrase} ${airport.fromPhrase}?`,
      a: bestMonth
        ? `Najtańsze wyloty ${airport.fromPhrase} ${toPhrase} przypadają obecnie na ${formatPlMonth(bestMonth.yearMonth)} (od ${formatPln(bestMonth.minPrice)}).`
        : `Ceny pakietów z lotniska ${airport.name} aktualizujemy codziennie na podstawie danych z ${sourcesLabel}.`,
    },
  ];
}
