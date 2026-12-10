import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import { HOLIDAY_AIRPORTS, stripDiacriticsLower, type HolidayAirportSpec } from '../../../holidays/airports';
import { isUltraOr24hAllInclusive, TG_ULTRA_OR_24H_ALL_INCLUSIVE } from '../../../holidays/signals';
import type { BoardGroup, HolidayOfferWire } from '../../../holidays/types';
import { formatPlNumber, pluralPl, slugifyPl } from '../../domain/polish';

export { pluralPl };

export type WakacjeThemeId =
  | 'all-inclusive'
  | 'last-minute'
  | 'egzotyka'
  | 'objazdowe'
  | 'dla-rodzin'
  | 'okazje';

export interface WakacjeAirportMeta {
  code: string;
  slug: string;
  city: string;
  name: string;
  shortName: string;
  country: string;
  tier: number;
  fromPhrase: string;
  genitive: string;
  wakacjeQueryToken: string;
  flightHref?: string;
}

export interface WakacjeCountryGrammar {
  name: string;
  slug: string;
  inPhrase: string;
  toPhrase: string;
  genitive: string;
  curated: boolean;
  evergreenSummary: string;
  popularRegions: readonly string[];
  bestMonths: string;
}

export interface WakacjeThemeSpec {
  id: WakacjeThemeId;
  slug: WakacjeThemeId;
  title: string;
  shortTitle: string;
  kicker: string;
  cardDescription: string;
  evergreenLead: string;
  touristType: string;
}

interface AirportGrammarSeed {
  slug: string;
  shortName: string;
  fromPhrase: string;
  genitive: string;
  wakacjeQueryToken: string;
}

const AIRPORT_GRAMMAR_BY_CODE: Readonly<Record<string, AirportGrammarSeed>> = {
  WAW: {
    slug: 'z-warszawy',
    shortName: 'Warszawa',
    fromPhrase: 'z Warszawy',
    genitive: 'Warszawy',
    wakacjeQueryToken: 'z-warszawy-chopin',
  },
  KTW: {
    slug: 'z-katowic',
    shortName: 'Katowice',
    fromPhrase: 'z Katowic',
    genitive: 'Katowic',
    wakacjeQueryToken: 'z-katowic',
  },
  GDN: {
    slug: 'z-gdanska',
    shortName: 'Gdańsk',
    fromPhrase: 'z Gdańska',
    genitive: 'Gdańska',
    wakacjeQueryToken: 'z-gdanska',
  },
  KRK: {
    slug: 'z-krakowa',
    shortName: 'Kraków',
    fromPhrase: 'z Krakowa',
    genitive: 'Krakowa',
    wakacjeQueryToken: 'z-krakowa',
  },
  WRO: {
    slug: 'z-wroclawia',
    shortName: 'Wrocław',
    fromPhrase: 'z Wrocławia',
    genitive: 'Wrocławia',
    wakacjeQueryToken: 'z-wroclawia',
  },
  POZ: {
    slug: 'z-poznania',
    shortName: 'Poznań',
    fromPhrase: 'z Poznania',
    genitive: 'Poznania',
    wakacjeQueryToken: 'z-poznania',
  },
  BER: {
    slug: 'z-berlina',
    shortName: 'Berlin',
    fromPhrase: 'z Berlina',
    genitive: 'Berlina',
    wakacjeQueryToken: 'z-berlina',
  },
  WMI: {
    slug: 'z-modlina',
    shortName: 'Modlin',
    fromPhrase: 'z Modlina',
    genitive: 'Modlina',
    wakacjeQueryToken: 'z-warszawy-modlin',
  },
  RZE: {
    slug: 'z-rzeszowa',
    shortName: 'Rzeszów',
    fromPhrase: 'z Rzeszowa',
    genitive: 'Rzeszowa',
    wakacjeQueryToken: 'z-rzeszowa',
  },
  LCJ: {
    slug: 'z-lodzi',
    shortName: 'Łódź',
    fromPhrase: 'z Łodzi',
    genitive: 'Łodzi',
    wakacjeQueryToken: 'z-lodzi',
  },
  LUZ: {
    slug: 'z-lublina',
    shortName: 'Lublin',
    fromPhrase: 'z Lublina',
    genitive: 'Lublina',
    wakacjeQueryToken: 'z-lublina',
  },
  RDO: {
    slug: 'z-radomia',
    shortName: 'Radom',
    fromPhrase: 'z Radomia',
    genitive: 'Radomia',
    wakacjeQueryToken: 'z-warszawy-radom',
  },
  BZG: {
    slug: 'z-bydgoszczy',
    shortName: 'Bydgoszcz',
    fromPhrase: 'z Bydgoszczy',
    genitive: 'Bydgoszczy',
    wakacjeQueryToken: 'z-bydgoszczy',
  },
  PRG: {
    slug: 'z-pragi',
    shortName: 'Praga',
    fromPhrase: 'z Pragi',
    genitive: 'Pragi',
    wakacjeQueryToken: 'z-pragi',
  },
  SZZ: {
    slug: 'z-szczecina',
    shortName: 'Szczecin',
    fromPhrase: 'ze Szczecina',
    genitive: 'Szczecina',
    wakacjeQueryToken: 'ze-szczecina',
  },
  IEG: {
    slug: 'z-zielonej-gory',
    shortName: 'Zielona Góra',
    fromPhrase: 'z Zielonej Góry',
    genitive: 'Zielonej Góry',
    wakacjeQueryToken: 'z-zielonej-gory',
  },
  SZY: {
    slug: 'z-olsztyna',
    shortName: 'Olsztyn',
    fromPhrase: 'z Olsztyna',
    genitive: 'Olsztyna',
    wakacjeQueryToken: 'z-olsztyna',
  },
};

const FLIGHT_HREF_BY_IATA: ReadonlyMap<string, string> = new Map(
  FLIGHT_AIRPORT_LINKS.map((item) => [item.iata, `/${item.slug}`]),
);

function buildAirportMeta(spec: HolidayAirportSpec): WakacjeAirportMeta {
  const seed = AIRPORT_GRAMMAR_BY_CODE[spec.code];
  const fallbackSlug = `z-${slugifyPl(spec.city)}`;
  return {
    code: spec.code,
    slug: seed?.slug ?? fallbackSlug,
    city: spec.city,
    name: spec.name,
    shortName: seed?.shortName ?? spec.city,
    country: spec.country,
    tier: spec.tier,
    fromPhrase: seed?.fromPhrase ?? `z lotniska ${spec.name}`,
    genitive: seed?.genitive ?? spec.city,
    wakacjeQueryToken: seed?.wakacjeQueryToken ?? fallbackSlug,
    flightHref: FLIGHT_HREF_BY_IATA.get(spec.code),
  };
}

export const WAKACJE_AIRPORTS: readonly WakacjeAirportMeta[] = HOLIDAY_AIRPORTS.map(buildAirportMeta);

export const WAKACJE_AIRPORT_BY_CODE: ReadonlyMap<string, WakacjeAirportMeta> = new Map(
  WAKACJE_AIRPORTS.map((item) => [item.code, item]),
);

export const WAKACJE_AIRPORT_BY_SLUG: ReadonlyMap<string, WakacjeAirportMeta> = new Map(
  WAKACJE_AIRPORTS.map((item) => [item.slug, item]),
);

export const WAKACJE_THEMES: readonly WakacjeThemeSpec[] = [
  {
    id: 'all-inclusive',
    slug: 'all-inclusive',
    title: 'Wakacje All Inclusive',
    shortTitle: 'All Inclusive',
    kicker: 'Wyżywienie bez niespodzianek',
    cardDescription: 'Pełne wyżywienie i napoje w cenie pakietu, w tym hotele Ultra i 24h All Inclusive.',
    evergreenLead:
      'Zestawienie ofert All Inclusive oraz Ultra All Inclusive 24h z 17 lotnisk, w tym najpopularniejszych kurortów w Egipcie, Turcji, Grecji, Tunezji i Hiszpanii.',
    touristType: 'All Inclusive',
  },
  {
    id: 'last-minute',
    slug: 'last-minute',
    title: 'Wakacje Last Minute',
    shortTitle: 'Last Minute',
    kicker: 'Wylot w najbliższych 14 dniach',
    cardDescription: 'Najbliższe wyloty czarterowe i pakietowe na najbliższe dwa tygodnie w niższych cenach.',
    evergreenLead:
      'Aktualny przegląd wczasów Last Minute z wylotem w ciągu 14 dni z 15 lotnisk w Polsce oraz z Berlina i Pragi, porównujący oferty z Wakacje.pl i TUI.',
    touristType: 'Last Minute',
  },
  {
    id: 'egzotyka',
    slug: 'egzotyka',
    title: 'Wakacje egzotyczne',
    shortTitle: 'Egzotyka',
    kicker: 'Dalekie kierunki przez cały rok',
    cardDescription: 'Dominikana, Zanzibar, Tajlandia, Malediwy, Meksyk, Oman, Emiraty i ponad 25 kierunków.',
    evergreenLead:
      'Przegląd egzotycznych wyjazdów pakietowych na jesień, zimę i cały rok: Dominikana, Zanzibar, Tajlandia, Malediwy, Meksyk, Kenia, Oman i Emiraty Arabskie.',
    touristType: 'Egzotyka',
  },
  {
    id: 'objazdowe',
    slug: 'objazdowe',
    title: 'Wycieczki objazdowe',
    shortTitle: 'Wycieczki objazdowe',
    kicker: 'Zwiedzanie z pilotem i programem',
    cardDescription: 'Programy objazdowe po Europie, Azji, Afryce i Amerykach z przelotem oraz opieką pilota.',
    evergreenLead:
      'Wycieczki objazdowe z polskim pilotem łączące przelot, noclegi i program zwiedzania — od Włoch, Hiszpanii i Grecji po Jordanię, Maroko, Tajlandię i Meksyk.',
    touristType: 'Wycieczki objazdowe',
  },
  {
    id: 'dla-rodzin',
    slug: 'dla-rodzin',
    title: 'Wakacje dla rodzin',
    shortTitle: 'Dla rodzin',
    kicker: 'Hotele 4–5★ i udogodnienia dla dzieci',
    cardDescription: 'Sprawdzone hotele rodzinne i obiekty 4–5★ All Inclusive ze zjeżdżalniami, animacjami i plażą.',
    evergreenLead:
      'Rodzinne wyjazdy wakacyjne obejmujące hotele oznaczone jako przyjazne rodzinom oraz obiekty 4★ i 5★ All Inclusive z wylotem z 17 lotnisk.',
    touristType: 'Rodziny z dziećmi',
  },
  {
    id: 'okazje',
    slug: 'okazje',
    title: 'Okazje i spadki cen wakacji',
    shortTitle: 'Okazje cenowe',
    kicker: 'Zweryfikowane obniżki i najniższe ceny z 30 dni',
    cardDescription: 'Oferty ze zweryfikowanym spadkiem ceny, najniższe ceny z 30 dni oraz różnice między biurami.',
    evergreenLead:
      'Wyselekcjonowane okazje wakacyjne oparte na historii cen z 180 dni: zweryfikowane spadki cen, najniższe poziomy z 30 dni i oferty tańsze u konkurencyjnego touroperatora.',
    touristType: 'Okazje cenowe',
  },
];

export const WAKACJE_THEME_BY_ID: ReadonlyMap<WakacjeThemeId, WakacjeThemeSpec> = new Map(
  WAKACJE_THEMES.map((theme) => [theme.id, theme]),
);

const CURATED_COUNTRIES: readonly WakacjeCountryGrammar[] = [
  {
    name: 'Egipt',
    slug: 'egipt',
    inPhrase: 'w Egipcie',
    toPhrase: 'do Egiptu',
    genitive: 'Egiptu',
    curated: true,
    evergreenSummary:
      'Całoroczny kierunek All Inclusive nad Morzem Czerwonym z krótkim lotem czarterowym z Polski i rafami koralowymi.',
    popularRegions: ['Hurghada', 'Marsa Alam', 'Sharm El Sheikh', 'Taba'],
    bestMonths: 'marzec–maj, wrzesień–listopad (całoroczny)',
  },
  {
    name: 'Turcja',
    slug: 'turcja',
    inPhrase: 'w Turcji',
    toPhrase: 'do Turcji',
    genitive: 'Turcji',
    curated: true,
    evergreenSummary:
      'Najpopularniejszy kierunek rodzinnego All Inclusive i Ultra All Inclusive 24h na Riwierze Tureckiej oraz Wybrzeżu Egejskim.',
    popularRegions: ['Riwiera Turecka', 'Alanya', 'Side', 'Bodrum', 'Antalya'],
    bestMonths: 'maj–październik',
  },
  {
    name: 'Grecja',
    slug: 'grecja',
    inPhrase: 'w Grecji',
    toPhrase: 'do Grecji',
    genitive: 'Grecji',
    curated: true,
    evergreenSummary:
      'Wyspy greckie i Grecja kontynentalna z bogatą siatką czarterów z niemal każdego polskiego lotniska.',
    popularRegions: ['Kreta', 'Rodos', 'Zakynthos', 'Korfu', 'Kos'],
    bestMonths: 'maj–październik',
  },
  {
    name: 'Hiszpania',
    slug: 'hiszpania',
    inPhrase: 'w Hiszpanii',
    toPhrase: 'do Hiszpanii',
    genitive: 'Hiszpanii',
    curated: true,
    evergreenSummary:
      'Całoroczne Wyspy Kanaryjskie oraz letnie Baleary i wybrzeża kontynentalne — od rodzinnych plaż po wycieczki objazdowe.',
    popularRegions: ['Majorka', 'Teneryfa', 'Gran Canaria', 'Fuerteventura', 'Costa Brava'],
    bestMonths: 'maj–październik (Kanary cały rok)',
  },
  {
    name: 'Tunezja',
    slug: 'tunezja',
    inPhrase: 'w Tunezji',
    toPhrase: 'do Tunezji',
    genitive: 'Tunezji',
    curated: true,
    evergreenSummary:
      'Szerokie piaszczyste plaże na Djerbie i wybrzeżu kontynentalnym w konkurencyjnych cenach pakietów All Inclusive.',
    popularRegions: ['Djerba', 'Hammamet', 'Monastir', 'Sousse'],
    bestMonths: 'maj–październik',
  },
  {
    name: 'Bułgaria',
    slug: 'bulgaria',
    inPhrase: 'w Bułgarii',
    toPhrase: 'do Bułgarii',
    genitive: 'Bułgarii',
    curated: true,
    evergreenSummary:
      'Krótki przelot nad Morze Czarne, łagodne zejście do wody i przystępne cenowo wakacje rodzinne latem.',
    popularRegions: ['Słoneczny Brzeg', 'Złote Piaski', 'Nesebyr', 'Obzor'],
    bestMonths: 'czerwiec–wrzesień',
  },
  {
    name: 'Cypr',
    slug: 'cypr',
    inPhrase: 'na Cyprze',
    toPhrase: 'na Cypr',
    genitive: 'Cypru',
    curated: true,
    evergreenSummary:
      'Słoneczna wyspa z długim sezonem kąpielowym od kwietnia do listopada i wysokim standardem hoteli.',
    popularRegions: ['Pafos', 'Ayia Napa', 'Protaras', 'Larnaka'],
    bestMonths: 'kwiecień–listopad',
  },
  {
    name: 'Włochy',
    slug: 'wlochy',
    inPhrase: 'we Włoszech',
    toPhrase: 'do Włoch',
    genitive: 'Włoch',
    curated: true,
    evergreenSummary:
      'Południowe wyspy, wybrzeża i wycieczki objazdowe łączące kuchnię, zabytki i plaże Morza Śródziemnego.',
    popularRegions: ['Sycylia', 'Sardynia', 'Kalabria', 'Rimini', 'Apulia'],
    bestMonths: 'maj–październik',
  },
  {
    name: 'Portugalia',
    slug: 'portugalia',
    inPhrase: 'w Portugalii',
    toPhrase: 'do Portugalii',
    genitive: 'Portugalii',
    curated: true,
    evergreenSummary:
      'Całoroczna Madera o łagodnym klimacie oraz słoneczne klify Algarve nad Oceanem Atlantyckim.',
    popularRegions: ['Madera', 'Algarve', 'Lizbona i okolice'],
    bestMonths: 'kwiecień–październik (Madera cały rok)',
  },
  {
    name: 'Chorwacja',
    slug: 'chorwacja',
    inPhrase: 'w Chorwacji',
    toPhrase: 'do Chorwacji',
    genitive: 'Chorwacji',
    curated: true,
    evergreenSummary:
      'Krystaliczny Adriatyk, wyspy Dalmacji i półwysep Istria dostępne z bezpośrednim przelotem pakietowym.',
    popularRegions: ['Dalmacja Środkowa', 'Dalmacja Południowa', 'Istria', 'Riwiera Makarska'],
    bestMonths: 'czerwiec–wrzesień',
  },
  {
    name: 'Malta',
    slug: 'malta',
    inPhrase: 'na Malcie',
    toPhrase: 'na Maltę',
    genitive: 'Malty',
    curated: true,
    evergreenSummary:
      'Kompaktowa wyspa pełna zabytków, zatok i ciepłych wieczorów — świetna zarówno na urlop, jak i krótki wyjazd.',
    popularRegions: ['Qawra i Bugibba', 'Sliema i St. Julian’s', 'Mellieha', 'Gozo'],
    bestMonths: 'kwiecień–listopad',
  },
  {
    name: 'Maroko',
    slug: 'maroko',
    inPhrase: 'w Maroku',
    toPhrase: 'do Maroka',
    genitive: 'Maroka',
    curated: true,
    evergreenSummary:
      'Wypoczynek nad Atlantykiem w Agadirze oraz barwne wycieczki objazdowe przez Marrakesz, Fez i góry Atlas.',
    popularRegions: ['Agadir', 'Marrakesz', 'Taghazout'],
    bestMonths: 'marzec–listopad',
  },
];

interface ExtraCountryGrammarSeed {
  name: string;
  inPhrase: string;
  toPhrase: string;
  genitive: string;
  bestMonths?: string;
}

const EXTRA_COUNTRIES: readonly ExtraCountryGrammarSeed[] = [
  { name: 'Albania', inPhrase: 'w Albanii', toPhrase: 'do Albanii', genitive: 'Albanii', bestMonths: 'czerwiec–wrzesień' },
  { name: 'Czarnogóra', inPhrase: 'w Czarnogórze', toPhrase: 'do Czarnogóry', genitive: 'Czarnogóry', bestMonths: 'czerwiec–wrzesień' },
  { name: 'Dominikana', inPhrase: 'na Dominikanie', toPhrase: 'na Dominikanę', genitive: 'Dominikany', bestMonths: 'grudzień–kwiecień' },
  { name: 'Meksyk', inPhrase: 'w Meksyku', toPhrase: 'do Meksyku', genitive: 'Meksyku', bestMonths: 'listopad–kwiecień' },
  { name: 'Malediwy', inPhrase: 'na Malediwach', toPhrase: 'na Malediwy', genitive: 'Malediwów', bestMonths: 'listopad–kwiecień' },
  { name: 'Sri Lanka', inPhrase: 'na Sri Lance', toPhrase: 'na Sri Lankę', genitive: 'Sri Lanki', bestMonths: 'grudzień–kwiecień' },
  { name: 'Tanzania', inPhrase: 'w Tanzanii', toPhrase: 'do Tanzanii', genitive: 'Tanzanii', bestMonths: 'grudzień–marzec, czerwiec–październik' },
  { name: 'Zanzibar', inPhrase: 'na Zanzibarze', toPhrase: 'na Zanzibar', genitive: 'Zanzibaru', bestMonths: 'grudzień–marzec, czerwiec–październik' },
  { name: 'Tajlandia', inPhrase: 'w Tajlandii', toPhrase: 'do Tajlandii', genitive: 'Tajlandii', bestMonths: 'listopad–marzec' },
  {
    name: 'Wyspy Zielonego Przylądka',
    inPhrase: 'na Wyspach Zielonego Przylądka',
    toPhrase: 'na Wyspy Zielonego Przylądka',
    genitive: 'Wysp Zielonego Przylądka',
    bestMonths: 'listopad–czerwiec',
  },
  { name: 'Kenia', inPhrase: 'w Kenii', toPhrase: 'do Kenii', genitive: 'Kenii', bestMonths: 'grudzień–marzec, lipiec–październik' },
  { name: 'Kuba', inPhrase: 'na Kubie', toPhrase: 'na Kubę', genitive: 'Kuby', bestMonths: 'listopad–kwiecień' },
  { name: 'Seszele', inPhrase: 'na Seszelach', toPhrase: 'na Seszele', genitive: 'Seszeli', bestMonths: 'kwiecień–maj, październik–listopad' },
  { name: 'Mauritius', inPhrase: 'na Mauritiusie', toPhrase: 'na Mauritius', genitive: 'Mauritiusu', bestMonths: 'maj–grudzień' },
  { name: 'Oman', inPhrase: 'w Omanie', toPhrase: 'do Omanu', genitive: 'Omanu', bestMonths: 'październik–kwiecień' },
  {
    name: 'Zjednoczone Emiraty Arabskie',
    inPhrase: 'w Zjednoczonych Emiratach Arabskich',
    toPhrase: 'do Zjednoczonych Emiratów Arabskich',
    genitive: 'Zjednoczonych Emiratów Arabskich',
    bestMonths: 'październik–kwiecień',
  },
  {
    name: 'Emiraty Arabskie',
    inPhrase: 'w Emiratach Arabskich',
    toPhrase: 'do Emiratów Arabskich',
    genitive: 'Emiratów Arabskich',
    bestMonths: 'październik–kwiecień',
  },
  { name: 'Wietnam', inPhrase: 'w Wietnamie', toPhrase: 'do Wietnamu', genitive: 'Wietnamu', bestMonths: 'listopad–kwiecień' },
  { name: 'Madagaskar', inPhrase: 'na Madagaskarze', toPhrase: 'na Madagaskar', genitive: 'Madagaskaru', bestMonths: 'maj–październik' },
  { name: 'Indonezja', inPhrase: 'w Indonezji', toPhrase: 'do Indonezji', genitive: 'Indonezji', bestMonths: 'maj–październik' },
  { name: 'Malezja', inPhrase: 'w Malezji', toPhrase: 'do Malezji', genitive: 'Malezji', bestMonths: 'grudzień–kwiecień' },
  { name: 'Jordania', inPhrase: 'w Jordanii', toPhrase: 'do Jordanii', genitive: 'Jordanii', bestMonths: 'marzec–maj, wrzesień–listopad' },
  { name: 'Gruzja', inPhrase: 'w Gruzji', toPhrase: 'do Gruzji', genitive: 'Gruzji', bestMonths: 'maj–październik' },
  { name: 'Francja', inPhrase: 'we Francji', toPhrase: 'do Francji', genitive: 'Francji', bestMonths: 'maj–wrzesień' },
  { name: 'Austria', inPhrase: 'w Austrii', toPhrase: 'do Austrii', genitive: 'Austrii', bestMonths: 'grudzień–marzec, czerwiec–wrzesień' },
  { name: 'Katar', inPhrase: 'w Katarze', toPhrase: 'do Kataru', genitive: 'Kataru', bestMonths: 'listopad–marzec' },
  { name: 'Bahrajn', inPhrase: 'w Bahrajnie', toPhrase: 'do Bahrajnu', genitive: 'Bahrajnu', bestMonths: 'listopad–kwiecień' },
  { name: 'Gambia', inPhrase: 'w Gambii', toPhrase: 'do Gambii', genitive: 'Gambii', bestMonths: 'listopad–kwiecień' },
  { name: 'Senegal', inPhrase: 'w Senegalu', toPhrase: 'do Senegalu', genitive: 'Senegalu', bestMonths: 'listopad–maj' },
  { name: 'Kolumbia', inPhrase: 'w Kolumbii', toPhrase: 'do Kolumbii', genitive: 'Kolumbii', bestMonths: 'grudzień–marzec' },
  { name: 'Jamajka', inPhrase: 'na Jamajce', toPhrase: 'na Jamajkę', genitive: 'Jamajki', bestMonths: 'grudzień–kwiecień' },
  { name: 'Kostaryka', inPhrase: 'w Kostaryce', toPhrase: 'do Kostaryki', genitive: 'Kostaryki', bestMonths: 'grudzień–kwiecień' },
  { name: 'Panama', inPhrase: 'w Panamie', toPhrase: 'do Panamy', genitive: 'Panamy', bestMonths: 'grudzień–kwiecień' },
  { name: 'Brazylia', inPhrase: 'w Brazylii', toPhrase: 'do Brazylii', genitive: 'Brazylii', bestMonths: 'maj–październik' },
  { name: 'Indie', inPhrase: 'w Indiach', toPhrase: 'do Indii', genitive: 'Indii', bestMonths: 'listopad–marzec' },
  { name: 'Japonia', inPhrase: 'w Japonii', toPhrase: 'do Japonii', genitive: 'Japonii', bestMonths: 'marzec–maj, październik–listopad' },
  { name: 'USA', inPhrase: 'w USA', toPhrase: 'do USA', genitive: 'USA', bestMonths: 'kwiecień–październik' },
  { name: 'Polska', inPhrase: 'w Polsce', toPhrase: 'w Polsce', genitive: 'Polski', bestMonths: 'cały rok' },
  { name: 'Bośnia i Hercegowina', inPhrase: 'w Bośni i Hercegowinie', toPhrase: 'do Bośni i Hercegowiny', genitive: 'Bośni i Hercegowiny', bestMonths: 'maj–wrzesień' },
  { name: 'Chiny', inPhrase: 'w Chinach', toPhrase: 'do Chin', genitive: 'Chin', bestMonths: 'kwiecień–maj, wrzesień–październik' },
  { name: 'Czechy', inPhrase: 'w Czechach', toPhrase: 'do Czech', genitive: 'Czech', bestMonths: 'kwiecień–październik' },
  { name: 'Estonia', inPhrase: 'w Estonii', toPhrase: 'do Estonii', genitive: 'Estonii', bestMonths: 'maj–wrzesień' },
  { name: 'Holandia', inPhrase: 'w Holandii', toPhrase: 'do Holandii', genitive: 'Holandii', bestMonths: 'kwiecień–wrzesień' },
  { name: 'Irlandia', inPhrase: 'w Irlandii', toPhrase: 'do Irlandii', genitive: 'Irlandii', bestMonths: 'maj–wrzesień' },
  { name: 'Kosowo', inPhrase: 'w Kosowie', toPhrase: 'do Kosowa', genitive: 'Kosowa', bestMonths: 'maj–wrzesień' },
  { name: 'Litwa', inPhrase: 'na Litwie', toPhrase: 'na Litwę', genitive: 'Litwy', bestMonths: 'maj–wrzesień' },
  { name: 'Rumunia', inPhrase: 'w Rumunii', toPhrase: 'do Rumunii', genitive: 'Rumunii', bestMonths: 'maj–wrzesień' },
  { name: 'Węgry', inPhrase: 'na Węgrzech', toPhrase: 'na Węgry', genitive: 'Węgier', bestMonths: 'kwiecień–październik' },
  { name: 'Wielka Brytania', inPhrase: 'w Wielkiej Brytanii', toPhrase: 'do Wielkiej Brytanii', genitive: 'Wielkiej Brytanii', bestMonths: 'maj–wrzesień' },
  { name: 'Niemcy', inPhrase: 'w Niemczech', toPhrase: 'do Niemiec', genitive: 'Niemiec', bestMonths: 'maj–wrzesień' },
  { name: 'Szwajcaria', inPhrase: 'w Szwajcarii', toPhrase: 'do Szwajcarii', genitive: 'Szwajcarii', bestMonths: 'czerwiec–wrzesień, grudzień–marzec' },
  { name: 'Słowacja', inPhrase: 'na Słowacji', toPhrase: 'na Słowację', genitive: 'Słowacji', bestMonths: 'cały rok' },
  { name: 'Słowenia', inPhrase: 'w Słowenii', toPhrase: 'do Słowenii', genitive: 'Słowenii', bestMonths: 'maj–wrzesień' },
  { name: 'Serbia', inPhrase: 'w Serbii', toPhrase: 'do Serbii', genitive: 'Serbii', bestMonths: 'maj–wrzesień' },
  { name: 'Macedonia Północna', inPhrase: 'w Macedonii Północnej', toPhrase: 'do Macedonii Północnej', genitive: 'Macedonii Północnej', bestMonths: 'maj–wrzesień' },
  { name: 'Belgia', inPhrase: 'w Belgii', toPhrase: 'do Belgii', genitive: 'Belgii', bestMonths: 'kwiecień–październik' },
  { name: 'Dania', inPhrase: 'w Danii', toPhrase: 'do Danii', genitive: 'Danii', bestMonths: 'maj–wrzesień' },
  { name: 'Norwegia', inPhrase: 'w Norwegii', toPhrase: 'do Norwegii', genitive: 'Norwegii', bestMonths: 'czerwiec–sierpień' },
  { name: 'Szwecja', inPhrase: 'w Szwecji', toPhrase: 'do Szwecji', genitive: 'Szwecji', bestMonths: 'czerwiec–sierpień' },
  { name: 'Finlandia', inPhrase: 'w Finlandii', toPhrase: 'do Finlandii', genitive: 'Finlandii', bestMonths: 'czerwiec–sierpień, grudzień–marzec' },
  { name: 'Islandia', inPhrase: 'na Islandii', toPhrase: 'na Islandię', genitive: 'Islandii', bestMonths: 'czerwiec–wrzesień' },
  { name: 'Łotwa', inPhrase: 'na Łotwie', toPhrase: 'na Łotwę', genitive: 'Łotwy', bestMonths: 'maj–wrzesień' },
  { name: 'Korea Południowa', inPhrase: 'w Korei Południowej', toPhrase: 'do Korei Południowej', genitive: 'Korei Południowej', bestMonths: 'kwiecień–maj, wrzesień–październik' },
  { name: 'Filipiny', inPhrase: 'na Filipinach', toPhrase: 'na Filipiny', genitive: 'Filipin', bestMonths: 'grudzień–maj' },
  { name: 'Singapur', inPhrase: 'w Singapurze', toPhrase: 'do Singapuru', genitive: 'Singapuru', bestMonths: 'luty–kwiecień' },
  { name: 'Kambodża', inPhrase: 'w Kambodży', toPhrase: 'do Kambodży', genitive: 'Kambodży', bestMonths: 'listopad–marzec' },
  { name: 'Peru', inPhrase: 'w Peru', toPhrase: 'do Peru', genitive: 'Peru', bestMonths: 'maj–październik' },
  { name: 'Argentyna', inPhrase: 'w Argentynie', toPhrase: 'do Argentyny', genitive: 'Argentyny', bestMonths: 'listopad–marzec' },
  { name: 'Kanada', inPhrase: 'w Kanadzie', toPhrase: 'do Kanady', genitive: 'Kanady', bestMonths: 'czerwiec–wrzesień' },
  { name: 'Australia', inPhrase: 'w Australii', toPhrase: 'do Australii', genitive: 'Australii', bestMonths: 'październik–kwiecień' },
  { name: 'Nowa Zelandia', inPhrase: 'w Nowej Zelandii', toPhrase: 'do Nowej Zelandii', genitive: 'Nowej Zelandii', bestMonths: 'listopad–marzec' },
  { name: 'Armenia', inPhrase: 'w Armenii', toPhrase: 'do Armenii', genitive: 'Armenii', bestMonths: 'maj–październik' },
  { name: 'Azerbejdżan', inPhrase: 'w Azerbejdżanie', toPhrase: 'do Azerbejdżanu', genitive: 'Azerbejdżanu', bestMonths: 'kwiecień–czerwiec, wrzesień–październik' },
  { name: 'Uzbekistan', inPhrase: 'w Uzbekistanie', toPhrase: 'do Uzbekistanu', genitive: 'Uzbekistanu', bestMonths: 'kwiecień–czerwiec, wrzesień–październik' },
  { name: 'RPA', inPhrase: 'w RPA', toPhrase: 'do RPA', genitive: 'RPA', bestMonths: 'październik–kwiecień' },
  { name: 'Namibia', inPhrase: 'w Namibii', toPhrase: 'do Namibii', genitive: 'Namibii', bestMonths: 'maj–październik' },
  { name: 'Izrael', inPhrase: 'w Izraelu', toPhrase: 'do Izraela', genitive: 'Izraela', bestMonths: 'marzec–maj, wrzesień–listopad' },
  { name: 'Andora', inPhrase: 'w Andorze', toPhrase: 'do Andory', genitive: 'Andory', bestMonths: 'grudzień–kwiecień, czerwiec–wrzesień' },
  { name: 'Luksemburg', inPhrase: 'w Luksemburgu', toPhrase: 'do Luksemburga', genitive: 'Luksemburga', bestMonths: 'maj–wrzesień' },
  { name: 'Monako', inPhrase: 'w Monako', toPhrase: 'do Monako', genitive: 'Monako', bestMonths: 'maj–wrzesień' },
  { name: 'San Marino', inPhrase: 'w San Marino', toPhrase: 'do San Marino', genitive: 'San Marino', bestMonths: 'maj–wrzesień' },
];

export const CURATED_WAKACJE_COUNTRIES: readonly WakacjeCountryGrammar[] = CURATED_COUNTRIES;

const COUNTRY_GRAMMAR_BY_SLUG: ReadonlyMap<string, WakacjeCountryGrammar> = new Map([
  ...CURATED_COUNTRIES.map((item) => [item.slug, item] as const),
  ...EXTRA_COUNTRIES.map((item) => {
    const slug = slugifyPl(item.name);
    const full: WakacjeCountryGrammar = {
      name: item.name,
      slug,
      inPhrase: item.inPhrase,
      toPhrase: item.toPhrase,
      genitive: item.genitive,
      curated: false,
      evergreenSummary: `Wyjazdy zorganizowane ${item.toPhrase} z porównaniem cen biur podróży z 17 lotnisk wylotu.`,
      popularRegions: [],
      bestMonths: item.bestMonths ?? 'zależnie od sezonu',
    };
    return [slug, full] as const;
  }),
]);

export const CURATED_COUNTRY_SLUGS: ReadonlySet<string> = new Set(
  CURATED_COUNTRIES.map((item) => item.slug),
);

export function countryGrammarFor(name: string, slug?: string): WakacjeCountryGrammar | null {
  const key = slug ?? slugifyPl(name);
  const direct = COUNTRY_GRAMMAR_BY_SLUG.get(key);
  if (direct) return direct;
  const norm = stripDiacriticsLower(name);
  return COUNTRY_GRAMMAR_BY_SLUG.get(slugifyPl(norm)) ?? null;
}

export function countryHeadingLabel(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  if (grammar) return `Wakacje ${grammar.inPhrase}`;
  return `Wakacje — ${name}`;
}

export function countryInPhrase(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  return grammar ? grammar.inPhrase : `w kierunku ${name}`;
}

export function countryToPhrase(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  return grammar ? grammar.toPhrase : `do kierunku ${name}`;
}

export function formatOfferCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'oferta', 'oferty', 'ofert')}`;
}

export function formatOfferCountAccusativePl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'ofertę', 'oferty', 'ofert')}`;
}

export function formatHolidayOfferCountAccusativePl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'ofertę wakacyjną', 'oferty wakacyjne', 'ofert wakacyjnych')}`;
}

export function formatHolidayOfferCountGenitivePl(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  return `${formatPlNumber(count)} ${abs === 1 ? 'oferty wakacyjnej' : 'ofert wakacyjnych'}`;
}

export function formatAvailableOffersPl(count: number): string {
  const verb = pluralPl(count, 'dostępna jest', 'dostępne są', 'dostępnych jest');
  return `${verb} ${formatOfferCountPl(count)}`;
}

export function formatNightCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'noc', 'noce', 'nocy')}`;
}

export function formatCountryCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'kraj', 'kraje', 'krajów')}`;
}

export function formatCountryCountInPl(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  return `w ${formatPlNumber(count)} ${abs === 1 ? 'kraju' : 'krajach'}`;
}

export function formatCountryCountToPl(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  return `do ${formatPlNumber(count)} ${abs === 1 ? 'kraju' : 'krajów'}`;
}

export function formatRegionCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'region', 'regiony', 'regionów')}`;
}

export function formatAirportCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'lotnisko', 'lotniska', 'lotnisk')}`;
}

export function formatAirportCountFromPl(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  return `z ${formatPlNumber(count)} ${abs === 1 ? 'lotniska' : 'lotnisk'}`;
}

const BOARD_LABELS: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'All Inclusive',
  fb: 'Trzy posiłki (FB)',
  hb: 'Dwa posiłki (HB)',
  bb: 'Śniadania (BB)',
  ro: 'Własne (RO)',
  prog: 'Zgodnie z programem',
};

const BOARD_SHORT_LABELS: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'All Inclusive',
  fb: 'FB',
  hb: 'HB',
  bb: 'Śniadania',
  ro: 'Własne',
  prog: 'Program',
};

export const WAKACJE_BOARD_QUERY_TOKEN: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'all-inclusive',
  fb: 'FB',
  hb: 'HB',
  bb: 'BB',
  ro: 'wlasne',
  prog: 'ZO',
};

export function boardLabelForGroup(group: BoardGroup): string {
  return BOARD_LABELS[group];
}

export function boardLabelForOffer(offer: HolidayOfferWire): string {
  const hasUltraFlag = ((offer.tg ?? 0) & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0;
  if (offer.b === 'all_inclusive' && (hasUltraFlag || isUltraOr24hAllInclusive(offer.b, offer.bd))) {
    return 'All Inclusive 24h';
  }
  return BOARD_SHORT_LABELS[offer.b];
}
