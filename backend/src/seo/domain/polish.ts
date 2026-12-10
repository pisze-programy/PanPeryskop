export { fromAirportPhrase, holidayPathForAirport } from '../../config/seo';

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const YEAR_MONTH_RE = /^(\d{4})-(\d{2})$/;

const MONTHS_NOMINATIVE = [
  'styczeń',
  'luty',
  'marzec',
  'kwiecień',
  'maj',
  'czerwiec',
  'lipiec',
  'sierpień',
  'wrzesień',
  'październik',
  'listopad',
  'grudzień',
] as const;

const MONTHS_GENITIVE = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
] as const;

const MONTHS_SHORT = [
  'sty',
  'lut',
  'mar',
  'kwi',
  'maj',
  'cze',
  'lip',
  'sie',
  'wrz',
  'paź',
  'lis',
  'gru',
] as const;

const MONTHS_LOCATIVE = [
  'styczniu',
  'lutym',
  'marcu',
  'kwietniu',
  'maju',
  'czerwcu',
  'lipcu',
  'sierpniu',
  'wrześniu',
  'październiku',
  'listopadzie',
  'grudniu',
] as const;

const COUNTRY_PL: Record<string, string> = {
  Albania: 'Albania',
  Andorra: 'Andora',
  Armenia: 'Armenia',
  Austria: 'Austria',
  Azerbaijan: 'Azerbejdżan',
  Belarus: 'Białoruś',
  Belgium: 'Belgia',
  Bosnia: 'Bośnia i Hercegowina',
  'Bosnia & Herzegovina': 'Bośnia i Hercegowina',
  'Bosnia and Herzegovina': 'Bośnia i Hercegowina',
  Bulgaria: 'Bułgaria',
  Croatia: 'Chorwacja',
  Cyprus: 'Cypr',
  'Czech Republic': 'Czechy',
  Czechia: 'Czechy',
  Denmark: 'Dania',
  Egypt: 'Egipt',
  Estonia: 'Estonia',
  Finland: 'Finlandia',
  France: 'Francja',
  Georgia: 'Gruzja',
  Germany: 'Niemcy',
  Gibraltar: 'Gibraltar',
  Greece: 'Grecja',
  Hungary: 'Węgry',
  Iceland: 'Islandia',
  Ireland: 'Irlandia',
  Israel: 'Izrael',
  Italy: 'Włochy',
  Jersey: 'Jersey',
  Jordan: 'Jordania',
  Kosovo: 'Kosowo',
  Latvia: 'Łotwa',
  Lithuania: 'Litwa',
  Luxembourg: 'Luksemburg',
  Malta: 'Malta',
  Moldova: 'Mołdawia',
  Monaco: 'Monako',
  Montenegro: 'Czarnogóra',
  Morocco: 'Maroko',
  Netherlands: 'Holandia',
  'North Macedonia': 'Macedonia Północna',
  Norway: 'Norwegia',
  Poland: 'Polska',
  Portugal: 'Portugalia',
  Romania: 'Rumunia',
  Russia: 'Rosja',
  'Saudi Arabia': 'Arabia Saudyjska',
  Serbia: 'Serbia',
  Slovakia: 'Słowacja',
  Slovenia: 'Słowenia',
  Spain: 'Hiszpania',
  Sweden: 'Szwecja',
  Switzerland: 'Szwajcaria',
  Turkey: 'Turcja',
  Türkiye: 'Turcja',
  Ukraine: 'Ukraina',
  'United Arab Emirates': 'Zjednoczone Emiraty Arabskie',
  'United Kingdom': 'Wielka Brytania',
  'Vatican City': 'Watykan',
};

const CITY_NAME_PL_OVERRIDES: Record<string, string> = {
  'brasov-romania': 'Braszów',
  'brussels-belgium': 'Bruksela',
  'chisinau-moldova': 'Kiszyniów',
  'dusseldorf-germany': 'Düsseldorf',
  'lodz-poland': 'Łódź',
  'poznan-poland': 'Poznań',
  'varna-bulgaria': 'Warna',
};

export interface CityGrammar {
  locative: string;
  genitive: string;
}

export const CITY_GRAMMAR: Record<string, CityGrammar> = {
  warszawa: { locative: 'w Warszawie', genitive: 'Warszawy' },
  krakow: { locative: 'w Krakowie', genitive: 'Krakowa' },
  wroclaw: { locative: 'we Wrocławiu', genitive: 'Wrocławia' },
  poznan: { locative: 'w Poznaniu', genitive: 'Poznania' },
  gdansk: { locative: 'w Gdańsku', genitive: 'Gdańska' },
  katowice: { locative: 'w Katowicach', genitive: 'Katowic' },
  lodz: { locative: 'w Łodzi', genitive: 'Łodzi' },
  szczecin: { locative: 'w Szczecinie', genitive: 'Szczecina' },
  lublin: { locative: 'w Lublinie', genitive: 'Lublina' },
  bydgoszcz: { locative: 'w Bydgoszczy', genitive: 'Bydgoszczy' },
  rzeszow: { locative: 'w Rzeszowie', genitive: 'Rzeszowa' },
  bialystok: { locative: 'w Białymstoku', genitive: 'Białegostoku' },
  olsztyn: { locative: 'w Olsztynie', genitive: 'Olsztyna' },
  koszalin: { locative: 'w Koszalinie', genitive: 'Koszalina' },
  kolobrzeg: { locative: 'w Kołobrzegu', genitive: 'Kołobrzegu' },
  sopot: { locative: 'w Sopocie', genitive: 'Sopotu' },
  gdynia: { locative: 'w Gdyni', genitive: 'Gdyni' },
  torun: { locative: 'w Toruniu', genitive: 'Torunia' },
  kielce: { locative: 'w Kielcach', genitive: 'Kielc' },
};

export function grammarForCity(cityId: string, cityName: string): CityGrammar {
  return CITY_GRAMMAR[cityId] ?? { locative: `w mieście ${cityName}`, genitive: cityName };
}

export function cleanLabel(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function polishCountry(raw: string): string {
  const cleaned = cleanLabel(raw);
  return COUNTRY_PL[cleaned] ?? cleaned;
}

export function displayCityName(entry: { id: string; name: string; namePl?: string }): string {
  const override = CITY_NAME_PL_OVERRIDES[entry.id];
  if (override) return override;
  const candidate = cleanLabel(entry.namePl || entry.name);
  return candidate || cleanLabel(entry.name);
}

export function pluralPl(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.round(count));
  if (abs === 1) return one;
  const mod100 = abs % 100;
  if (mod100 >= 12 && mod100 <= 14) return many;
  const mod10 = abs % 10;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function polishGenitivePlural(count: number, one: string, many: string): string {
  return Math.abs(Math.round(count)) === 1 ? one : many;
}

export function formatPlNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const sign = value < 0 ? '-' : '';
  const rounded = Math.round(Math.abs(value));
  const grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${sign}${grouped}`;
}

export function formatPlCount(count: number, one: string, few: string, many: string): string {
  return `${formatPlNumber(count)} ${pluralPl(count, one, few, many)}`;
}

export function formatPln(amount: number): string {
  return `${formatPlNumber(amount)}\u00a0zł`;
}

function parseTimestampParts(ms: number): { year: number; month: number; day: number } | null {
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function parseDateParts(input: string | number): { year: number; month: number; day: number } | null {
  if (typeof input === 'number') return parseTimestampParts(input);
  const match = ISO_DAY_RE.exec(input.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatPlDate(input: string | number): string {
  const parts = parseDateParts(input);
  if (!parts) return String(input);
  return `${parts.day} ${MONTHS_GENITIVE[parts.month - 1]} ${parts.year}`;
}

export function formatPlDateShort(input: string | number): string {
  const parts = parseDateParts(input);
  if (!parts) return String(input);
  return `${parts.day} ${MONTHS_SHORT[parts.month - 1]} ${parts.year}`;
}

function formatMonthNumber(month: number): string {
  if (month < 1 || month > 12) return String(month);
  return MONTHS_NOMINATIVE[month - 1];
}

export function formatPlMonth(input: string | number): string {
  if (typeof input === 'number') return formatMonthNumber(input);
  const match = YEAR_MONTH_RE.exec(input.trim());
  if (!match) return input;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return input;
  return `${MONTHS_NOMINATIVE[month - 1]} ${match[1]}`;
}

export function formatPlMonthLocative(month: number): string {
  if (month < 1 || month > 12) return String(month);
  return MONTHS_LOCATIVE[month - 1];
}

export function targetMonthFromIso(iso: string): number {
  const match = /^\d{4}-(\d{2})/.exec(iso);
  if (!match) return 6;
  const month = Number(match[1]);
  if (month < 1 || month > 12) return 6;
  return month;
}

export function slugifyPl(text: string): string {
  return text
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
