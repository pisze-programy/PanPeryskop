import type { TravelEventRow } from '../../../travel/reachability';
import { slugifyPl } from '../../domain/polish';
import type { LiveSiteData } from '../../domain/types';

export interface CountryGrammar {
  namePl: string;
  locativePl: string;
}

export interface NormalizedMatch {
  id: string;
  title: string;
  eventDate: string;
  time: string | null;
  league: string | null;
  leagueSlug: string | null;
  city: string;
  venue: string | null;
  countryPl: string;
  countryLocative: string;
  startMs: number;
}

export interface NormalizedRun {
  id: string;
  title: string;
  eventDate: string;
  time: string | null;
  city: string;
  countryPl: string;
  countryLocative: string;
  countrySlug: string;
  distancesLabel: string;
  surfaceLabel: string | null;
  sourceLabel: string;
  isMarathonOrHalf: boolean;
  startMs: number;
}

export interface LeagueGroup {
  name: string;
  slug: string;
  matches: NormalizedMatch[];
  countries: string[];
  citiesCount: number;
}

export interface RunCountryGroup {
  namePl: string;
  locativePl: string;
  slug: string;
  runs: NormalizedRun[];
  citiesCount: number;
}

export interface SportDataset {
  buildDay: string;
  mode: 'live' | 'offline';
  matches: NormalizedMatch[];
  leagueGroups: LeagueGroup[];
  runs: NormalizedRun[];
  runCountryGroups: RunCountryGroup[];
}

export interface EvergreenLeagueSpec {
  name: string;
  countryPl: string;
  cities: string;
  seasonNote: string;
}

export interface EvergreenRunCategorySpec {
  name: string;
  distance: string;
  seasonWindow: string;
  examples: string;
}

type TravelEventWithMeta = TravelEventRow & { meta?: string | null };

const MIN_SUBPAGE_ITEMS = 3;
const MAX_LEAGUE_SUBPAGES = 15;
const MAX_RUN_COUNTRY_SUBPAGES = 25;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;
const NUMERIC_KM_RE = /^(\d+(?:[.,]\d+)?)\s*km$/i;
const MARATHON_TITLE_RE = /marat[oó]n|marathon/i;

export const EVERGREEN_LEAGUES: readonly EvergreenLeagueSpec[] = [
  { name: 'Premier League', countryPl: 'Anglia', cities: 'Londyn, Manchester, Liverpool, Birmingham', seasonNote: 'Sierpień – maj' },
  { name: 'La Liga', countryPl: 'Hiszpania', cities: 'Madryt, Barcelona, Sewilla, Walencja', seasonNote: 'Sierpień – maj' },
  { name: 'Serie A', countryPl: 'Włochy', cities: 'Mediolan, Rzym, Neapol, Turyn, Bolonia', seasonNote: 'Sierpień – maj' },
  { name: 'Bundesliga', countryPl: 'Niemcy', cities: 'Monachium, Dortmund, Berlin, Frankfurt', seasonNote: 'Sierpień – maj' },
  { name: 'Ligue 1', countryPl: 'Francja', cities: 'Paryż, Marsylia, Lyon, Nicea', seasonNote: 'Sierpień – maj' },
  { name: 'Liga Mistrzów UEFA', countryPl: 'Europa', cities: 'Największe stadiony Europy', seasonNote: 'Wrzesień – maj' },
  { name: 'Eredivisie', countryPl: 'Holandia', cities: 'Amsterdam, Rotterdam, Eindhoven', seasonNote: 'Sierpień – maj' },
  { name: 'Primeira Liga', countryPl: 'Portugalia', cities: 'Lizbona, Porto, Braga', seasonNote: 'Sierpień – maj' },
];

export const EVERGREEN_RUN_CATEGORIES: readonly EvergreenRunCategorySpec[] = [
  { name: 'Maraton', distance: '42,2 km', seasonWindow: 'Marzec – maj oraz wrzesień – grudzień', examples: 'Walencja, Berlin, Rzym, Barcelona, Warszawa, Kraków' },
  { name: 'Półmaraton', distance: '21,1 km', seasonWindow: 'Cały sezon wiosenny i jesienny', examples: 'Praga, Lizbona, Mediolan, Poznań, Gdańsk' },
  { name: 'Biegi na 10 km i 5 km', distance: '5 – 10 km', seasonWindow: 'Cały rok (weekendowe starty miejskie)', examples: 'Biegi niepodległości, nocne dyszki, biegi miejskie' },
  { name: 'Trail i biegi ultra', distance: '25 – 100+ km', seasonWindow: 'Maj – październik', examples: 'Alpy, Pireneje, Tatry, Bieszczady, Dolomity' },
];

const LEAGUE_LABELS: Record<string, string> = {
  'english premier league': 'Premier League',
  'spanish laliga': 'La Liga',
  'italian serie a': 'Serie A',
  'german bundesliga': 'Bundesliga',
  'french ligue 1': 'Ligue 1',
  'uefa champions league': 'Liga Mistrzów UEFA',
  'uefa europa league': 'Liga Europy UEFA',
  'uefa conference league': 'Liga Konferencji UEFA',
  'dutch eredivisie': 'Eredivisie',
  'portuguese primeira liga': 'Primeira Liga',
  'english league championship': 'Championship',
  'spanish laliga 2': 'La Liga 2',
  'german 2. bundesliga': '2. Bundesliga',
  'italian serie b': 'Serie B',
  'french ligue 2': 'Ligue 2',
  'english fa cup': 'Puchar Anglii (FA Cup)',
  'english carabao cup': 'Puchar Ligi Angielskiej',
  'spanish copa del rey': 'Puchar Króla (Copa del Rey)',
  'coppa italia': 'Puchar Włoch (Coppa Italia)',
  'german cup': 'Puchar Niemiec (DFB-Pokal)',
  'coupe de france': 'Puchar Francji',
  'austrian bundesliga': 'Bundesliga austriacka',
  'scottish premiership': 'Scottish Premiership',
  'belgian pro league': 'Belgian Pro League',
  'greek super league': 'Super League Grecja',
  'turkish super lig': 'Süper Lig',
  'danish superliga': 'Superliga duńska',
  'swedish allsvenskan': 'Allsvenskan',
  'norwegian eliteserien': 'Eliteserien',
};

const COUNTRY_MAP: Record<string, CountryGrammar> = {
  poland: { namePl: 'Polska', locativePl: 'w Polsce' },
  polska: { namePl: 'Polska', locativePl: 'w Polsce' },
  england: { namePl: 'Anglia', locativePl: 'w Anglii' },
  scotland: { namePl: 'Szkocja', locativePl: 'w Szkocji' },
  wales: { namePl: 'Walia', locativePl: 'w Walii' },
  'northern ireland': { namePl: 'Irlandia Północna', locativePl: 'w Irlandii Północnej' },
  'united kingdom': { namePl: 'Wielka Brytania', locativePl: 'w Wielkiej Brytanii' },
  uk: { namePl: 'Wielka Brytania', locativePl: 'w Wielkiej Brytanii' },
  spain: { namePl: 'Hiszpania', locativePl: 'w Hiszpanii' },
  italy: { namePl: 'Włochy', locativePl: 'we Włoszech' },
  germany: { namePl: 'Niemcy', locativePl: 'w Niemczech' },
  france: { namePl: 'Francja', locativePl: 'we Francji' },
  portugal: { namePl: 'Portugalia', locativePl: 'w Portugalii' },
  netherlands: { namePl: 'Holandia', locativePl: 'w Holandii' },
  belgium: { namePl: 'Belgia', locativePl: 'w Belgii' },
  austria: { namePl: 'Austria', locativePl: 'w Austrii' },
  switzerland: { namePl: 'Szwajcaria', locativePl: 'w Szwajcarii' },
  'czech republic': { namePl: 'Czechy', locativePl: 'w Czechach' },
  czechia: { namePl: 'Czechy', locativePl: 'w Czechach' },
  slovakia: { namePl: 'Słowacja', locativePl: 'na Słowacji' },
  slovenia: { namePl: 'Słowenia', locativePl: 'w Słowenii' },
  croatia: { namePl: 'Chorwacja', locativePl: 'w Chorwacji' },
  hungary: { namePl: 'Węgry', locativePl: 'na Węgrzech' },
  greece: { namePl: 'Grecja', locativePl: 'w Grecji' },
  denmark: { namePl: 'Dania', locativePl: 'w Danii' },
  sweden: { namePl: 'Szwecja', locativePl: 'w Szwecji' },
  norway: { namePl: 'Norwegia', locativePl: 'w Norwegii' },
  finland: { namePl: 'Finlandia', locativePl: 'w Finlandii' },
  ireland: { namePl: 'Irlandia', locativePl: 'w Irlandii' },
  romania: { namePl: 'Rumunia', locativePl: 'w Rumunii' },
  bulgaria: { namePl: 'Bułgaria', locativePl: 'w Bułgarii' },
  turkey: { namePl: 'Turcja', locativePl: 'w Turcji' },
  turkiye: { namePl: 'Turcja', locativePl: 'w Turcji' },
  iceland: { namePl: 'Islandia', locativePl: 'na Islandii' },
  cyprus: { namePl: 'Cypr', locativePl: 'na Cyprze' },
  malta: { namePl: 'Malta', locativePl: 'na Malcie' },
  lithuania: { namePl: 'Litwa', locativePl: 'na Litwie' },
  latvia: { namePl: 'Łotwa', locativePl: 'na Łotwie' },
  estonia: { namePl: 'Estonia', locativePl: 'w Estonii' },
  luxembourg: { namePl: 'Luksemburg', locativePl: 'w Luksemburgu' },
  serbia: { namePl: 'Serbia', locativePl: 'w Serbii' },
  montenegro: { namePl: 'Czarnogóra', locativePl: 'w Czarnogórze' },
  albania: { namePl: 'Albania', locativePl: 'w Albanii' },
  'bosnia and herzegovina': { namePl: 'Bośnia i Hercegowina', locativePl: 'w Bośni i Hercegowinie' },
  'north macedonia': { namePl: 'Macedonia Północna', locativePl: 'w Macedonii Północnej' },
  andorra: { namePl: 'Andora', locativePl: 'w Andorze' },
};

const DISTANCE_LABELS: Record<string, string> = {
  marathon: 'Maraton',
  'full marathon': 'Maraton',
  'half marathon': 'Półmaraton',
  halfmarathon: 'Półmaraton',
  ultra: 'Ultra',
  ultramarathon: 'Ultramaraton',
  'ultra marathon': 'Ultramaraton',
  trail: 'Trail',
  '10k': '10 km',
  '5k': '5 km',
  '15k': '15 km',
  '20k': '20 km',
  '21k': 'Półmaraton',
  '42k': 'Maraton',
  '50k': '50 km',
  '100k': '100 km',
  'fun run': 'Bieg towarzyszący',
};

const SURFACE_LABELS: Record<string, string> = {
  road: 'Asfalt',
  asphalt: 'Asfalt',
  paved: 'Asfalt',
  tarmac: 'Asfalt',
  terrain: 'Teren',
  dirt: 'Teren',
  'off-road': 'Teren',
  trail: 'Trail',
  'urban trail': 'Trail miejski',
  mixed: 'Mieszana',
  track: 'Bieżnia',
  gravel: 'Szuter',
  sand: 'Piasek',
  beach: 'Plaża',
  snow: 'Śnieg',
  grass: 'Trawa',
  mountain: 'Góry',
  forest: 'Las',
  park: 'Park',
};

function parseMetaObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readMetaString(meta: Record<string, unknown> | null, key: string): string | null {
  const val = meta?.[key];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed || null;
}

function readMetaStringArray(meta: Record<string, unknown> | null, key: string): string[] {
  const val = meta?.[key];
  if (!Array.isArray(val)) return [];
  return val
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function translateCountry(rawCountry: string): CountryGrammar {
  const cleaned = rawCountry.trim();
  if (!cleaned) return { namePl: 'Europa', locativePl: 'w Europie' };
  const key = cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return COUNTRY_MAP[key] ?? { namePl: cleaned, locativePl: `w kraju ${cleaned}` };
}

export function translateLeagueName(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return LEAGUE_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

function parseKmValue(token: string): number | null {
  const match = NUMERIC_KM_RE.exec(token.trim());
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function formatKmNumber(km: number): string {
  const rounded = Math.round(km * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',');
  return `${text} km`;
}

function translateDistanceToken(token: string): string {
  const cleaned = token.trim();
  if (!cleaned) return '';
  const mapped = DISTANCE_LABELS[cleaned.toLowerCase()];
  if (mapped) return mapped;
  const km = parseKmValue(cleaned);
  return km !== null ? formatKmNumber(km) : cleaned;
}

function rawDistancesOf(meta: Record<string, unknown> | null): string[] {
  const multi = readMetaStringArray(meta, 'distances');
  if (multi.length > 0) return multi;
  const single = readMetaString(meta, 'distance');
  return single ? [single] : [];
}

function isMarathonKmValue(km: number | null): boolean {
  if (km === null) return false;
  return (km >= 21.0 && km <= 21.3) || (km >= 42.0 && km <= 42.5);
}

function isMarathonDistanceToken(token: string): boolean {
  if (MARATHON_TITLE_RE.test(token)) return true;
  if (/^(21|42)k$/i.test(token.trim())) return true;
  return isMarathonKmValue(parseKmValue(token));
}

function detectMarathonOrHalf(title: string, rawDistances: readonly string[]): boolean {
  if (MARATHON_TITLE_RE.test(title)) return true;
  return rawDistances.some(isMarathonDistanceToken);
}

function formatDistancesLabel(rawDistances: readonly string[]): string {
  const translated = [...new Set(rawDistances.map(translateDistanceToken).filter(Boolean))];
  return translated.length > 0 ? translated.slice(0, 4).join(', ') : 'Bieg uliczny / trail';
}

function formatSurfaceLabel(meta: Record<string, unknown> | null): string | null {
  const raw = readMetaString(meta, 'surface');
  if (!raw) return null;
  return SURFACE_LABELS[raw.toLowerCase()] ?? raw;
}

function eventIsoDay(startMs: number, metaDate: string | null): string | null {
  if (metaDate && ISO_DAY_RE.test(metaDate)) return metaDate;
  if (!Number.isFinite(startMs)) return null;
  return new Date(startMs).toISOString().slice(0, 10);
}

function validTime(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 5);
  return HHMM_RE.test(trimmed) ? trimmed : null;
}

function normalizeMatch(row: TravelEventWithMeta, buildDay: string): NormalizedMatch | null {
  if (row.tag !== 'pilka-nozna') return null;
  const title = row.title.trim();
  if (!title) return null;
  const meta = parseMetaObject(row.meta);
  const eventDate = eventIsoDay(row.start_ms, readMetaString(meta, 'date'));
  if (!eventDate || eventDate < buildDay) return null;
  const league = translateLeagueName(readMetaString(meta, 'league'));
  const leagueSlug = league ? slugifyPl(league) || null : null;
  const country = translateCountry(row.country);
  return {
    id: `${row.provider}:${row.external_id}`,
    title,
    eventDate,
    time: validTime(readMetaString(meta, 'time')),
    league,
    leagueSlug,
    city: row.city.trim() || country.namePl,
    venue: readMetaString(meta, 'venue'),
    countryPl: country.namePl,
    countryLocative: country.locativePl,
    startMs: row.start_ms,
  };
}

function runSourceLabel(provider: string): string {
  const key = provider.trim().toLowerCase();
  if (key === 'maratonypolskie') return 'MaratonyPolskie';
  if (key === 'worldsmarathons') return 'WorldsMarathons';
  return provider || 'Kalendarz biegów';
}

function normalizeRun(row: TravelEventWithMeta, buildDay: string): NormalizedRun | null {
  if (row.tag !== 'biegi') return null;
  const title = row.title.trim();
  if (!title) return null;
  const meta = parseMetaObject(row.meta);
  const eventDate = eventIsoDay(row.start_ms, readMetaString(meta, 'date'));
  if (!eventDate || eventDate < buildDay) return null;
  const country = translateCountry(row.country);
  const countrySlug = slugifyPl(country.namePl);
  if (!countrySlug) return null;
  const rawDistances = rawDistancesOf(meta);
  return {
    id: `${row.provider}:${row.external_id}`,
    title,
    eventDate,
    time: validTime(readMetaString(meta, 'time')),
    city: row.city.trim() || country.namePl,
    countryPl: country.namePl,
    countryLocative: country.locativePl,
    countrySlug,
    distancesLabel: formatDistancesLabel(rawDistances),
    surfaceLabel: formatSurfaceLabel(meta),
    sourceLabel: runSourceLabel(row.provider),
    isMarathonOrHalf: detectMarathonOrHalf(title, rawDistances),
    startMs: row.start_ms,
  };
}

function compareByTimeThenTitle(a: { startMs: number; title: string }, b: { startMs: number; title: string }): number {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.title.localeCompare(b.title, 'pl');
}

function addMatchToLeagueBucket(
  bySlug: Map<string, { name: string; matches: NormalizedMatch[] }>,
  match: NormalizedMatch,
): void {
  if (!match.league || !match.leagueSlug) return;
  const bucket = bySlug.get(match.leagueSlug);
  if (bucket) {
    bucket.matches.push(match);
    return;
  }
  bySlug.set(match.leagueSlug, { name: match.league, matches: [match] });
}

function groupMatchesByLeague(matches: readonly NormalizedMatch[]): LeagueGroup[] {
  const bySlug = new Map<string, { name: string; matches: NormalizedMatch[] }>();
  for (const match of matches) addMatchToLeagueBucket(bySlug, match);
  return [...bySlug.entries()]
    .filter(([, bucket]) => bucket.matches.length >= MIN_SUBPAGE_ITEMS)
    .map(([slug, bucket]) => ({
      name: bucket.name,
      slug,
      matches: [...bucket.matches].sort(compareByTimeThenTitle),
      countries: [...new Set(bucket.matches.map((m) => m.countryPl))].sort((a, b) => a.localeCompare(b, 'pl')),
      citiesCount: new Set(bucket.matches.map((m) => m.city)).size,
    }))
    .sort((a, b) => b.matches.length - a.matches.length || a.name.localeCompare(b.name, 'pl'))
    .slice(0, MAX_LEAGUE_SUBPAGES);
}

function addRunToCountryBucket(
  bySlug: Map<string, { namePl: string; locativePl: string; runs: NormalizedRun[] }>,
  run: NormalizedRun,
): void {
  const bucket = bySlug.get(run.countrySlug);
  if (bucket) {
    bucket.runs.push(run);
    return;
  }
  bySlug.set(run.countrySlug, { namePl: run.countryPl, locativePl: run.countryLocative, runs: [run] });
}

function groupRunsByCountry(runs: readonly NormalizedRun[]): RunCountryGroup[] {
  const bySlug = new Map<string, { namePl: string; locativePl: string; runs: NormalizedRun[] }>();
  for (const run of runs) addRunToCountryBucket(bySlug, run);
  return [...bySlug.entries()]
    .filter(([, bucket]) => bucket.runs.length >= MIN_SUBPAGE_ITEMS)
    .map(([slug, bucket]) => ({
      namePl: bucket.namePl,
      locativePl: bucket.locativePl,
      slug,
      runs: [...bucket.runs].sort(compareByTimeThenTitle),
      citiesCount: new Set(bucket.runs.map((r) => r.city)).size,
    }))
    .sort((a, b) => b.runs.length - a.runs.length || a.namePl.localeCompare(b.namePl, 'pl'))
    .slice(0, MAX_RUN_COUNTRY_SUBPAGES);
}

export function buildSportDataset(data: LiveSiteData): SportDataset {
  const buildDay = data.generatedAt.slice(0, 10);
  const rows = data.travelEvents as readonly TravelEventWithMeta[];
  const matches = rows
    .map((row) => normalizeMatch(row, buildDay))
    .filter((item): item is NormalizedMatch => item !== null)
    .sort(compareByTimeThenTitle);
  const runs = rows
    .map((row) => normalizeRun(row, buildDay))
    .filter((item): item is NormalizedRun => item !== null)
    .sort(compareByTimeThenTitle);
  const isLive = data.mode === 'live';
  return {
    buildDay,
    mode: data.mode,
    matches,
    leagueGroups: isLive ? groupMatchesByLeague(matches) : [],
    runs,
    runCountryGroups: isLive ? groupRunsByCountry(runs) : [],
  };
}
