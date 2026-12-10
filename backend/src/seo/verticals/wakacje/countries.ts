import { stripDiacriticsLower } from '../../../holidays/airports';
import { slugifyPl } from '../../domain/polish';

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
  { name: 'Wyspy Zielonego Przylądka', inPhrase: 'na Wyspach Zielonego Przylądka', toPhrase: 'na Wyspy Zielonego Przylądka', genitive: 'Wysp Zielonego Przylądka', bestMonths: 'listopad–czerwiec' },
  { name: 'Kenia', inPhrase: 'w Kenii', toPhrase: 'do Kenii', genitive: 'Kenii', bestMonths: 'grudzień–marzec, lipiec–październik' },
  { name: 'Kuba', inPhrase: 'na Kubie', toPhrase: 'na Kubę', genitive: 'Kuby', bestMonths: 'listopad–kwiecień' },
  { name: 'Seszele', inPhrase: 'na Seszelach', toPhrase: 'na Seszele', genitive: 'Seszeli', bestMonths: 'kwiecień–maj, październik–listopad' },
  { name: 'Mauritius', inPhrase: 'na Mauritiusie', toPhrase: 'na Mauritius', genitive: 'Mauritiusu', bestMonths: 'maj–grudzień' },
  { name: 'Oman', inPhrase: 'w Omanie', toPhrase: 'do Omanu', genitive: 'Omanu', bestMonths: 'październik–kwiecień' },
  { name: 'Zjednoczone Emiraty Arabskie', inPhrase: 'w Zjednoczonych Emiratach Arabskich', toPhrase: 'do Zjednoczonych Emiratów Arabskich', genitive: 'Zjednoczonych Emiratów Arabskich', bestMonths: 'październik–kwiecień' },
  { name: 'Emiraty Arabskie', inPhrase: 'w Emiratach Arabskich', toPhrase: 'do Emiratów Arabskich', genitive: 'Emiratów Arabskich', bestMonths: 'październik–kwiecień' },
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

function expandExtraCountry(item: ExtraCountryGrammarSeed): readonly [string, WakacjeCountryGrammar] {
  const slug = slugifyPl(item.name);
  return [
    slug,
    {
      name: item.name,
      slug,
      inPhrase: item.inPhrase,
      toPhrase: item.toPhrase,
      genitive: item.genitive,
      curated: false,
      evergreenSummary: `Wyjazdy zorganizowane ${item.toPhrase} z porównaniem cen biur podróży z 17 lotnisk wylotu.`,
      popularRegions: [],
      bestMonths: item.bestMonths ?? 'zależnie od sezonu',
    },
  ];
}

const COUNTRY_GRAMMAR_BY_SLUG: ReadonlyMap<string, WakacjeCountryGrammar> = new Map([
  ...CURATED_COUNTRIES.map((item) => [item.slug, item] as const),
  ...EXTRA_COUNTRIES.map(expandExtraCountry),
]);

export const CURATED_COUNTRY_SLUGS: ReadonlySet<string> = new Set(
  CURATED_COUNTRIES.map((item) => item.slug),
);

export function countryGrammarFor(name: string, slug?: string): WakacjeCountryGrammar | null {
  const key = slug ?? slugifyPl(name);
  const direct = COUNTRY_GRAMMAR_BY_SLUG.get(key);
  if (direct) return direct;
  return COUNTRY_GRAMMAR_BY_SLUG.get(slugifyPl(stripDiacriticsLower(name))) ?? null;
}

export function countryHeadingLabel(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  return grammar ? `Wakacje ${grammar.inPhrase}` : `Wakacje — ${name}`;
}

export function countryInPhrase(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  return grammar ? grammar.inPhrase : `w kierunku ${name}`;
}

export function countryToPhrase(name: string, slug?: string): string {
  const grammar = countryGrammarFor(name, slug);
  return grammar ? grammar.toPhrase : `do kierunku ${name}`;
}
