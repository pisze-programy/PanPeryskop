// Shared dedupe matching primitives. Extracted so core/dedupe and the separate
// pre/post filters (core/filters) use the exact same normalization and similarity.
// Normalization is Cyrillic-safe (PL/UA titles never collapse) and folds Latin
// diacritics ("André" == "Andre").
import { ProviderId } from './types';

const TOKEN_RE = /[a-z0-9\u0430-\u044f\u0456\u0454\u0491]+/g;

export function diacriticFold(s: string): string {
  return (s || '')
    .normalize('NFC')
    .toLowerCase()
      // FIXME:  ADD ALL POLISH ÓĄĘ.......
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const STOP = new Set([
  'w', 'i', 'na', 'z', 'do', 'o', 'a', 'the', 'and', 'or', 'vs',
  '2028', '2027', '2026', '2025', '2024', 'poland', 'polska',
  'poznan', 'poznaniu', 'warszawa', 'warszawie', 'gdansk', 'gdansku',
  'krakow', 'krakowie', 'lodz', 'lodzi', 'wroclaw', 'wroclawiu',
  'szczecin', 'szczecinie', 'bydgoszcz', 'bydgoszczy', 'lublin', 'lublinie',
  'katowice', 'katowicach', 'bialystok', 'bialymstoku', 'sopot', 'sopocie',
  'gdynia', 'gdyni', 'torun', 'toruniu', 'kielce', 'kielcach',
  'rzeszow', 'rzeszowie', 'olsztyn', 'olsztynie', 'bielsko', 'biala',
  'zielona', 'gora', 'koszalin', 'koszalinie', 'czestochowa', 'czestochowie',
  'kolobrzeg', 'kolobrzegu',
  'opole', 'opolu', 'radom', 'radomiu', 'gliwice', 'gliwicach',
  'zabrze', 'zabrzu', 'sosnowiec', 'sosnowcu', 'tarnow', 'tarnowie',
  'plock', 'plocku', 'elblag', 'elblagu', 'gorzow', 'wloclawek',
  'kalisz', 'slupsk', 'rybnik', 'chorzow', 'tychy', 'zakopane', 'pila', 'pile',
  'bilety', 'bilet', 'jest', 'tak', 'nie', 'sala', 'hala', 'pozn', 'kino', 'nad',
  'seans', 'seansy', 'premiera', 'dnia', 'czesc', 'spektakl', 'przedstawienie',
]);
const NOISE = new Set([
  'ukrainski', 'ukrainska', 'ukrainskie', 'ukrainskiej', 'ukrainian',
  'dubbing', 'napisy', 'lektor', 'oryginalny', 'oryginalna', 'oryginalnej',
  '2d', '3d', '4d', 'imax', 'xd', 'dts', 'vr', 'ukr',
  'wersji', 'wersja', 'wersje', 'rozszerzone', 'rozszerzona', 'rozszerzonej',
]);
const GENRE_PREFIX_RE = /^(spektakl|przedstawienie|koncert|kabaret|musical|balet|opera|recital)\s*[:\-–—]\s*/i;

function collectTitleTokens(words: string[], excluded: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const w of words) {
    if (w.length < 3 || STOP.has(w) || NOISE.has(w) || excluded.has(w)) continue;
    out.add(w);
  }
  return out;
}

const CROSS_PROVIDER_FILLER_RE =
  /\b(w\s+wykonaniu|prezentuje|prezentuja|zaprasza\s+na|zapraszamy\s+na|w\s+nowym\s+programie|w\s+programie)\b/gi;

export function stripCrossProviderFiller(folded: string): string {
  return folded.replace(CROSS_PROVIDER_FILLER_RE, ' ');
}

export function titleTokens(title: string, venue?: string): Set<string> {
  const cleaned = (title || '').trim().replace(GENRE_PREFIX_RE, '');
  const words = diacriticFold(cleaned).match(TOKEN_RE) ?? [];
  const sub = venue ? new Set(diacriticFold(venue).match(TOKEN_RE) ?? []) : new Set<string>();
  const filtered = collectTitleTokens(words, sub);
  if (filtered.size > 0 || sub.size === 0) return filtered;
  return collectTitleTokens(words, new Set<string>());
}

export function crossProviderTitleTokens(title: string, venue?: string): Set<string> {
  const cleaned = (title || '').trim().replace(GENRE_PREFIX_RE, '');
  const folded = stripCrossProviderFiller(diacriticFold(cleaned));
  const words = folded.match(TOKEN_RE) ?? [];
  const sub = venue ? new Set(diacriticFold(venue).match(TOKEN_RE) ?? []) : new Set<string>();
  const filtered = collectTitleTokens(words, sub);
  if (filtered.size > 0 || sub.size === 0) return filtered;
  return collectTitleTokens(words, new Set<string>());
}

export function flatNorm(s: string): string {
  return (diacriticFold(s).match(TOKEN_RE) ?? []).join(' ');
}

export function seqRatio(a: string, b: string): number {
  const A = flatNorm(a), B = flatNorm(b);
  if (A.length === 0 && B.length === 0) return 1;
  if (A.length === 0 || B.length === 0) return 0;
  const n = A.length, m = B.length;
  const dp = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    let prevDiag = 0;
    for (let j = 1; j <= m; j++) {
      const save = dp[j];
      dp[j] = A[i - 1] === B[j - 1] ? prevDiag + 1 : Math.max(dp[j], dp[j - 1]);
      prevDiag = save;
    }
  }
  return (2 * dp[m]) / (n + m);
}

const TBA_MARKERS = [
  'rozne lokalizacje', 'roznych lokalizacji', 'tba', 'tbd', 'miejsce',
  'do ustalenia', 'wkrotce', 'zapowiedz', 'to be announced', '- 0',
];
export function isTba(venue: string): boolean {
  const v = diacriticFold(venue);
  if (!v.trim()) return true;
  return TBA_MARKERS.some((m) => v.includes(m));
}

export function distKm(la: number, lo: number, lb: number, lo2: number): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lb - la);
  const dLng = rad(lo2 - lo);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(la)) * Math.cos(rad(lb)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export interface GeoVenue {
  venue: string;
  lat: number | null;
  lng: number | null;
}

// A venue name often carries the HALL or STAGE in brackets — "Sinfonia Varsovia
// (Namiot)", "(Aula)", "(Do!)". Those are rooms of ONE building, listed as one
// event per room, and the raw comparison sees a different venue for each. Stripping
// the bracketed part folds them onto the building name so a festival day merges
// into a single post with showtimes[]. A name that is ONLY a bracket is left alone.
export function venueBase(name: string): string {
  const stripped = name
    .replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return stripped || name.trim();
}

const VENUE_GENERIC = new Set([
  'klub', 'teatr', 'scena', 'sala', 'sali', 'hala', 'hali', 'centrum',
  'dom', 'domu', 'palac', 'palacu', 'palacyk', 'kino', 'muzeum', 'galeria',
  'kosciol', 'kosciola', 'kosciele', 'parafia', 'katedra', 'bazylika', 'kaplica',
  'widowiskowo', 'widowiskowa', 'widowiskowe', 'sportowa', 'sportowo',
  'koncertowa', 'koncertowe', 'teatralna', 'teatralny', 'kinowa',
  'audytoryjna', 'glowna', 'duza', 'mala', 'kameralna', 'uklad',
  'im', 'ul', 'al', 'os', 'pl', 'sw', 'pod', 'nad', 'przy', 'we', 'ze', 'od', 'po',
]);

function isVenueTokenDistinctive(w: string): boolean {
  if (VENUE_GENERIC.has(w) || STOP.has(w)) return false;
  if (w.length >= 3) return true;
  return w.length >= 2 && /\d/.test(w);
}

function venueDistinctiveTokens(normVenue: string): string[] {
  return (normVenue.match(TOKEN_RE) ?? []).filter(isVenueTokenDistinctive);
}

function commonPrefixLen(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i++;
  return i;
}

function tokensStemMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  if (minLen < 5) return false;
  return commonPrefixLen(a, b) >= Math.max(5, minLen - 2);
}

function matchesAcronym(abbr: string, words: string[]): boolean {
  if (abbr.length < 3 || abbr.length > 6 || !/^[a-z]+$/.test(abbr)) return false;
  const initials = words.filter((w) => w.length >= 2).map((w) => w[0]).join('');
  return initials.includes(abbr);
}

function tokenMatchesList(token: string, list: string[], allWords: string[]): boolean {
  if (list.some((w) => tokensStemMatch(token, w))) return true;
  return matchesAcronym(token, allWords);
}

function compactedVenueMatch(va: string, vb: string, da: string[], db: string[]): boolean {
  const ca = da.join('');
  const cb = db.join('');
  const fa = va.replaceAll(' ', '');
  const fb = vb.replaceAll(' ', '');
  if (ca.length >= 6 && fb.includes(ca)) return true;
  return cb.length >= 6 && fa.includes(cb);
}

function venuesLexicallyMatch(va: string, vb: string): boolean {
  const da = venueDistinctiveTokens(va);
  const db = venueDistinctiveTokens(vb);
  if (da.length === 0 || db.length === 0) return false;
  if (compactedVenueMatch(va, vb, da, db)) return true;
  const wa = va.match(TOKEN_RE) ?? [];
  const wb = vb.match(TOKEN_RE) ?? [];
  if (da.length <= db.length) return da.every((t) => tokenMatchesList(t, db, wb));
  return db.every((t) => tokenMatchesList(t, da, wa));
}

function venuesShareDistinctive(va: string, vb: string): boolean {
  const da = venueDistinctiveTokens(va);
  const db = venueDistinctiveTokens(vb);
  if (da.length === 0 || db.length === 0) return false;
  const wa = va.match(TOKEN_RE) ?? [];
  const wb = vb.match(TOKEN_RE) ?? [];
  return da.some((t) => tokenMatchesList(t, db, wb)) || db.some((t) => tokenMatchesList(t, da, wa));
}

function pairDistKm(a: GeoVenue, b: GeoVenue): number | null {
  if (typeof a.lat !== 'number' || typeof b.lat !== 'number') return null;
  if (typeof a.lng !== 'number' || typeof b.lng !== 'number') return null;
  return distKm(a.lat, a.lng, b.lat, b.lng);
}

// Keep geo-only fallback strictly for TBA venues so distinct co-located venues stay separate.
export function venuesMatch(a: GeoVenue, b: GeoVenue): boolean {
  const va = flatNorm(venueBase(a.venue)).trim();
  const vb = flatNorm(venueBase(b.venue)).trim();
  const d = pairDistKm(a, b);
  if (isTba(a.venue) || isTba(b.venue) || !va || !vb) return d !== null && d < 1.5;
  if (seqRatio(va, vb) >= 0.8) return d === null || d <= 5.0;
  if (d !== null && d > 5.0) return false;
  if (venuesLexicallyMatch(va, vb)) return true;
  if (d === null || d > 0.5) return false;
  return venuesShareDistinctive(va, vb);
}

/** Venue closeness for the rescue filter (venue strings only). */
export function venuesClose(a: string, b: string): boolean {
  const va = flatNorm(venueBase(a)).trim(), vb = flatNorm(venueBase(b)).trim();
  return !!(va && vb) && seqRatio(va, vb) >= 0.8;
}

export function linkKey(url: string): string | null {
  if (!url) return null;
  const u = (url || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '')
    .split('?')[0].split('#')[0].replace(/\/+$/, '');
  return u || null;
}

// Cinema providers put the film slug in the URL; PL/UA versions share it
// (e.g. odyseja vs odyseja-ukrainian-dubbing) — a language-independent film key.
const CINEMA_SOURCES = new Set<ProviderId>([ProviderId.MULTIKINO, ProviderId.HELIOS, ProviderId.CINEMACITY]);
const SLUG_SUFFIXES = [
  '-ukrainian-dubbing', '-ukrainski-dubbing', '-ukrainska-wersja', '-ukrainskiej-wersji',
  '-wersja-ukrainska', '-ukrainski', '-ukrainska', '-ukrainian', '-ukr',
  '-dubbing', '-napisy', '-lektor', '-3d', '-2d', '-imax',
  '-wersja-rozszerzona', '-rozszerzona',
];
export function filmSlug(url: string, source: ProviderId): string | null {
  if (!url || !CINEMA_SOURCES.has(source)) return null;
  const path = (url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '').replace(/\/+$/, '');
  const segs = path.split('/').filter(Boolean);
  const i = segs.indexOf('filmy');
  if (i < 0) return null;
  const slug = source === ProviderId.CINEMACITY ? (segs[i + 1] ?? '') : (segs[segs.length - 1] ?? '');
  if (!slug) return null;
  let s = diacriticFold(slug);
  for (const suf of SLUG_SUFFIXES) {
    if (s.endsWith(suf)) { s = s.slice(0, -suf.length); break; }
  }
  return s || null;
}

// Ukrainian-version detection (for canonical preference: keep the Polish post).
const CYR = /[\u0410-\u042f\u0430-\u044f\u0406\u0456\u0404\u0454\u0490\u0491\u0407\u0457]/;
const UKR_MARKERS = ['ukrainski', 'ukrainska', 'ukrainian', 'ukr'];
export function isUkrainian(title: string): boolean {
  if (CYR.test(title || '')) return true;
  const f = diacriticFold(title);
  return UKR_MARKERS.some((m) => f.includes(m));
}

/** Token containment: the shorter token set is ~covered by the longer.
 *  Cross-source duplicates may differ in wording (>=0.8); SAME-source pairs only
 *  merge when the token sets are identical (>=1.0) — "Muzyka filmowa: Koncert
 *  przy świecach w plenerze" vs "Bridgerton: Koncert przy świecach w plenerze"
 *  share 4/5 = 0.8 but are two real concerts at the same venue. */
export function containment(a: Set<string>, b: Set<string>, min = 0.8): boolean {
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared >= 1 && shared / Math.min(a.size, b.size) >= min;
}

interface StemPair {
  ai: number;
  bi: number;
  prefixLen: number;
  lenDiff: number;
}

function titleStemPrefixLen(x: string, y: string): number {
  if (/\d/.test(x) || /\d/.test(y)) return 0;
  const minLen = Math.min(x.length, y.length);
  const maxLen = Math.max(x.length, y.length);
  if (minLen < 5 || maxLen - minLen > 4) return 0;
  const prefixLen = commonPrefixLen(x, y);
  return prefixLen >= Math.max(5, minLen - 2) ? prefixLen : 0;
}

function appendStemPair(pairs: StemPair[], ai: number, bi: number, x: string, y: string): void {
  const prefixLen = titleStemPrefixLen(x, y);
  if (prefixLen === 0) return;
  pairs.push({ ai, bi, prefixLen, lenDiff: Math.abs(x.length - y.length) });
}

function collectStemPairsForToken(pairs: StemPair[], ai: number, x: string, right: string[]): void {
  for (let bi = 0; bi < right.length; bi++) appendStemPair(pairs, ai, bi, x, right[bi]);
}

function collectStemPairs(left: string[], right: string[]): StemPair[] {
  const pairs: StemPair[] = [];
  for (let ai = 0; ai < left.length; ai++) collectStemPairsForToken(pairs, ai, left[ai], right);
  return pairs.sort((p, q) => q.prefixLen - p.prefixLen || p.lenDiff - q.lenDiff || p.ai - q.ai || p.bi - q.bi);
}

function claimStemPair(pair: StemPair, usedLeft: Set<number>, usedRight: Set<number>): number {
  if (usedLeft.has(pair.ai) || usedRight.has(pair.bi)) return 0;
  usedLeft.add(pair.ai);
  usedRight.add(pair.bi);
  return 1;
}

function countOneToOneStemMatches(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) return 0;
  const pairs = collectStemPairs(left, right);
  const usedLeft = new Set<number>();
  const usedRight = new Set<number>();
  let matched = 0;
  for (const pair of pairs) matched += claimStemPair(pair, usedLeft, usedRight);
  return matched;
}

export function stemContainment(a: Set<string>, b: Set<string>, min = 0.8): boolean {
  if (a.size === 0 || b.size === 0) return false;
  const denom = Math.min(a.size, b.size);
  // Single-word titles require exact match so generic Polish stems never collide.
  if (denom < 2) return containment(a, b, min);
  const unmatchedA = [...a].filter((w) => !b.has(w));
  const unmatchedB = [...b].filter((w) => !a.has(w));
  const exact = a.size - unmatchedA.length;
  const matched = exact + countOneToOneStemMatches(unmatchedA, unmatchedB);
  return matched >= 1 && matched / denom >= min;
}

export function isCinemaSource(source: ProviderId): boolean {
  return source === ProviderId.MULTIKINO || source === ProviderId.CINEMACITY || source === ProviderId.HELIOS;
}
