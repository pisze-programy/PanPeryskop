import { CONFIG } from '../../config/index';
// kupbilecik provider — 'fetch' transport (official partner API + affiliate links).
// Replaces the old Browser Run HTML-scraping module.
//
// Data source: the catalog endpoint returns the WHOLE future catalog (~60 MB JSON,
// 12k+ events) — one row per PERFORMANCE (unique Id = /imprezy/<Id>/). It carries
// everything the old scraped HTML lacked: direct price (TicketsInfo.Price, PLN),
// ready coordinates (Object.Location), postal/address, category (Category.Type),
// image variants (Images.Image/Mini) and an AFFILIATE link already stamped with
// utm_source=pp&utm_medium=631 (p = publisher id).
//
// The Worker CAN fetch it from the edge (probe: API + images 200), and it now DOES
// the warm itself: gzip transfer (~8 MB on the wire, Workers fetch auto-decompresses)
// is STREAM-scanned into per-day TRIMMED manifests written straight to R2
// (seed/kupbilecik/<day>.json). The scanner never materializes the ~60 MB JSON —
// that (not the transfer) is why JSON.parse-of-the-whole-catalog on a 128 MB
// isolate was never viable. This provider reads only its batch day and maps rows →
// SeedCandidates (one post per event-day-venue, showtimes[] aggregation, price,
// tags, geo from Object.Location).
import { SeedProvider, SeedContext, SeedCandidate, ProviderId } from '../core/types';
import { aggregateDayCandidates } from '../core/aggregate';
import { parseFeedJson, detectBlockedBody, SourceBlockedError, SourceShapeError } from '../core/fetchOnce';
import { todayWarsaw, addDaysWarsaw, warsawDateOf, warsawLocalMs } from '../core/dates';
import { flatNorm } from '../core/match';
import { roundRankScore, SIGNAL_TOUR } from '../core/signals';
import { hasNonMusicSignal, isMusicSlug, isMusicTitle } from '../core/musicTag';

const KUP_START_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):(\d{2})$/;
const KUP_MIN_START_MS = Date.UTC(2020, 0, 1);
const KUP_TOUR_MIN_CITIES = 5;
const KUP_TOUR_SCORE_CAP = 35;
const KUP_TOUR_LOG_FACTOR = 6.5;
const KUP_MINI_TOUR_LOG_FACTOR = 4;

const KUP_CACHE_PREFIX = 'seed/kupbilecik/';
const KUP_API_URL = (token: string) => `https://www.kupbilecik.pl/api?t=json&v=1.0&p=631&token=${encodeURIComponent(token)}`;

export interface KupCategory { Type?: string; SubCategory?: { Type?: string } }
export interface KupEvent {
  Id?: number | string;
  Name?: string;
  Date?: string;
  City?: string;
  Category?: KupCategory;
  Images?: { Image?: string; Mini?: string };
  TicketsInfo?: { Price?: number | string | null; PriceWithFee?: number | string | null };
  Object?: { Name?: string; Address?: string; Code?: string; Location?: { Lat?: string | number | null; Long?: string | number | null } };
  Link?: string;
  Start?: string;
  Artist?: { Name?: string };
}

export interface ParseKupEventOptions {
  tourCityCounts?: Map<string, number>;
  nowMs?: number;
}

export interface ScanKupOptions {
  chunkSize?: number;
  onChunk?: (events: KupEvent[]) => Promise<void> | void;
  startDay?: string;
}

/** Decode the HTML entities the API sometimes leaves in Name. */
export function decodeHtmlEntities(s: string): string {
  return (s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export interface KupTagHints {
  title?: string;
  link?: string;
}

function kupMusicFallback(hints?: KupTagHints): string[] | null {
  if (!hints || hasNonMusicSignal(hints.title)) return null;
  if (isMusicTitle(hints.title) || isMusicSlug(hints.link)) return ['muzyka'];
  return null;
}

export function kupTagsFor(cat: KupCategory | null | undefined, hints?: KupTagHints): string[] | null {
  const type = cat?.Type;
  const sub = cat?.SubCategory?.Type;
  if (type === 'muzyka') return ['muzyka'];
  if (type === 'standup' || type === 'kabaret' || type === 'impro') return ['komedia'];
  if (type === 'film') return ['filmy'];
  if (type === 'sport') return ['inne'];
  if (type === 'teatr') return sub === 'teatr_widowisko' ? ['inne'] : ['teatr'];
  if (type === 'festiwal') return kupMusicFallback(hints) ?? ['inne'];
  if (type === 'dzieci' || type === 'inne') return ['inne'];
  return kupMusicFallback(hints);
}

export function parseFloatOrNull(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function parseKupStartMs(start: string | undefined, nowMs = Date.now()): number | null {
  const raw = typeof start === 'string' ? start.trim() : '';
  const match = KUP_START_RE.exec(raw);
  if (!match) return null;
  const isoDate = match[1];
  const hhmm = match[2];
  const seconds = Number(match[3]);
  if (seconds > 59) return null;
  const ms = warsawLocalMs(isoDate, hhmm) + seconds * 1000;
  if (!Number.isFinite(ms) || warsawDateOf(ms) !== isoDate) return null;
  // Drop future Start values and ancient outliers so they never trigger fake New badges.
  if (ms < KUP_MIN_START_MS || ms > nowMs) return null;
  return ms;
}

export function kupArtistKey(artistName: string | undefined): string {
  if (typeof artistName !== 'string') return '';
  return flatNorm(decodeHtmlEntities(artistName)).trim();
}

export function recordKupTourCity(
  citiesByArtist: Map<string, Set<string>>,
  event: Pick<KupEvent, 'Artist' | 'City'>,
): void {
  const artistKey = kupArtistKey(event.Artist?.Name);
  const cityKey = flatNorm(event.City || '').trim();
  if (!artistKey || !cityKey) return;
  const existing = citiesByArtist.get(artistKey);
  if (existing) {
    existing.add(cityKey);
    return;
  }
  citiesByArtist.set(artistKey, new Set([cityKey]));
}

export function finalizeKupTourCityCounts(citiesByArtist: Map<string, Set<string>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [artistKey, cities] of citiesByArtist) {
    counts.set(artistKey, cities.size);
  }
  return counts;
}

export function computeKupTourCityCounts(
  events: Iterable<Pick<KupEvent, 'Artist' | 'City'>>,
): Map<string, number> {
  const citiesByArtist = new Map<string, Set<string>>();
  for (const event of events) recordKupTourCity(citiesByArtist, event);
  return finalizeKupTourCityCounts(citiesByArtist);
}

export function kupTourSignals(cityCount: number): { rawRankScore: number; rawSignalFlags: number } {
  if (!Number.isFinite(cityCount) || cityCount < 2) return { rawRankScore: 0, rawSignalFlags: 0 };
  if (cityCount >= KUP_TOUR_MIN_CITIES) {
    return {
      rawRankScore: roundRankScore(Math.min(KUP_TOUR_SCORE_CAP, Math.log2(cityCount) * KUP_TOUR_LOG_FACTOR)),
      rawSignalFlags: SIGNAL_TOUR,
    };
  }
  return {
    rawRankScore: roundRankScore(Math.log2(cityCount) * KUP_MINI_TOUR_LOG_FACTOR),
    rawSignalFlags: 0,
  };
}

function tourCityCountForEvent(e: KupEvent, tourCityCounts: Map<string, number> | undefined): number {
  if (!tourCityCounts) return 0;
  const artistKey = kupArtistKey(e.Artist?.Name);
  return artistKey ? (tourCityCounts.get(artistKey) ?? 0) : 0;
}

function parseKupNumericPrice(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function isKupSoldOut(ticketsInfo: KupEvent['TicketsInfo']): boolean {
  // KupBilecik catalog marks sold-out rows with both Price and PriceWithFee equal to 0.
  return parseKupNumericPrice(ticketsInfo?.Price) === 0 && parseKupNumericPrice(ticketsInfo?.PriceWithFee) === 0;
}

function resolveKupPrice(ticketsInfo: KupEvent['TicketsInfo'], soldOut: boolean): number | null {
  if (soldOut) return null;
  const parsed = parseKupNumericPrice(ticketsInfo?.Price);
  return parsed !== null && parsed > 0 ? parsed : null;
}

/** Build the candidate for ONE performance row (single time). Rows sharing the same
 *  event-day-venue collapse later via aggregateDayCandidates → showtimes[]. */
export function parseKupEvent(
  e: KupEvent,
  day: string,
  dayStartMs: number,
  opts?: ParseKupEventOptions,
): SeedCandidate[] {
  const title = decodeHtmlEntities((e.Name || '').trim());
  const id = e.Id ?? '';
  const date = (e.Date || '').trim();
  if (!title || id === '' || date.slice(0, 10) !== day) return [];
  const time = date.slice(11, 16); // HH:MM
  if (!/^\d{2}:\d{2}$/.test(time)) return [];
  const h = Number(time.slice(0, 2));
  const mi = Number(time.slice(3, 5));
  const startMs = dayStartMs + (h * 60 + mi) * 60_000;

  const obj = e.Object || {};
  const lat = parseFloatOrNull(obj.Location?.Lat);
  const lng = parseFloatOrNull(obj.Location?.Long);
  const img = (e.Images?.Image || '').trim();
  const soldOut = isKupSoldOut(e.TicketsInfo);
  const price = resolveKupPrice(e.TicketsInfo, soldOut);
  const rowLink = (e.Link || '').trim();
  const tag = kupTagsFor(e.Category, { title, link: rowLink });
  // Every performance is its OWN page (/imprezy/<Id>/), so the post must carry a
  // per-showtime link (kind 'link') — mirroring how cinema carries per-session
  // booking identities. Selecting this time in the app opens THIS performance.
  const showtimeBooking = [{ time, kind: 'link' as const, params: { url: rowLink } }];
  const signals = kupTourSignals(tourCityCountForEvent(e, opts?.tourCityCounts));
  const providerFirstSeenMs = parseKupStartMs(e.Start, opts?.nowMs);

  return [{
    source: ProviderId.KUPBILECIK,
    externalId: `kupbilecik-${id}-${day.replace(/-/g, '')}`,
    title,
    startMs,
    lat,
    lng,
    city: (e.City || '').trim(),
    venue: (obj.Name || '').trim(),
    address: (obj.Address || '').trim(),
    link: rowLink,
    mediaUrl: img,
    // The Mini variant is a 3:2 crop of a 1:1 image; using it as the preview makes
    // the story jump when the full image loads. The full image is small enough.
    thumbUrl: img || null,
    isSoldOut: soldOut,
    price,
    tags: tag ?? undefined,
    times: [time],
    showtimeBooking,
    rawRankScore: signals.rawRankScore,
    rawSignalFlags: signals.rawSignalFlags,
    providerFirstSeenMs,
  }];
}

/** Candidates for one target day from the per-day R2 manifest. The manifest body
 *  is validated, never trusted: a rate-limit block or corrupt copy throws a named
 *  error instead of seeding garbage. An empty array is valid (a day with no events). */
export async function fetchKupDay(ctx: SeedContext): Promise<SeedCandidate[]> {
  const key = `${KUP_CACHE_PREFIX}${ctx.day}.json`;
  const obj = ctx.env.MEDIA ? await ctx.env.MEDIA.get(key).catch(() => null) : null;
  if (!obj) throw new Error(`kupbilecik manifest missing for ${ctx.day} — run the warm (admin POST /admin/seed/kupbilecik/warm or the SEED_CRON)`);
  const rows = parseFeedJson(await obj.text(), 'kupbilecik', (v): v is KupEvent[] => Array.isArray(v));
  const out: SeedCandidate[] = [];
  for (const e of rows || []) out.push(...parseKupEvent(e, ctx.day, ctx.dayStart));
  return aggregateDayCandidates(out);
}

// ---------- nightly warm (runs ON the Worker, streaming) ----------
// The API has no date/page filter and ~10 req/day ceiling; the warm runs once a
// day from the SEED_CRON (and manually via admin POST /admin/seed/kupbilecik/warm).
// It downloads the gzip'd catalog, STREAM-scans events (never holding the ~60 MB
// decompressed JSON in memory), trims each event to the manifest shape and writes
// per-day manifests to R2. fetchOnce discipline: a block/empty/garbage body is an
// error, never data — so a rate-limit lock-out fails loudly instead of silently
// zero-seeding days.

/** Manifest-row shape — must stay EXACTLY what the provider's parseKupEvent reads. */
function trimKupEvent(raw: Record<string, unknown>): KupEvent {
  const obj = (raw.Object || {}) as Record<string, unknown>;
  const cat = (raw.Category || {}) as Record<string, unknown>;
  const sc = (cat.SubCategory || {}) as Record<string, unknown>;
  const img = (raw.Images || {}) as Record<string, unknown>;
  const ti = (raw.TicketsInfo || {}) as Record<string, unknown>;
  const loc = (obj.Location || {}) as Record<string, unknown>;
  const trimmed: KupEvent = {
    Id: raw.Id as number,
    Name: raw.Name as string,
    Date: raw.Date as string,
    City: raw.City as string,
    Category: { Type: cat.Type as string, SubCategory: { Type: sc.Type as string } },
    Images: { Image: img.Image as string, Mini: img.Mini as string },
    TicketsInfo: {
      Price: parseKupNumericPrice(ti.Price),
      PriceWithFee: parseKupNumericPrice(ti.PriceWithFee),
    },
    Object: {
      Name: obj.Name as string,
      Address: obj.Address as string,
      Code: obj.Code as string,
      Location: { Lat: loc.Lat as string | number | null, Long: loc.Long as string | number | null },
    },
    Link: raw.Link as string,
  };
  if (typeof raw.Start === 'string' && raw.Start.trim() !== '') trimmed.Start = raw.Start;
  const artist = raw.Artist as Record<string, unknown> | undefined;
  if (typeof artist?.Name === 'string' && artist.Name.trim() !== '') trimmed.Artist = { Name: artist.Name };
  return trimmed;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_KUP_CHUNK_SIZE = 500;

interface KupScannerState {
  probe: number[];
  inArray: boolean;
  arrayClosed: boolean;
  depth: number;
  inString: boolean;
  escaped: boolean;
  active: boolean;
  objBuf: Uint8Array;
  objLen: number;
  total: number;
  startDay: string;
  endDay: string;
  chunkSize: number;
  streaming: boolean;
  byDay: Map<string, KupEvent[]>;
  pending: KupEvent[];
  decoder: TextDecoder;
}

function pushScannerByte(st: KupScannerState, b: number): void {
  if (st.objLen === st.objBuf.length) {
    const grown = new Uint8Array(st.objBuf.length * 2);
    grown.set(st.objBuf);
    st.objBuf = grown;
  }
  st.objBuf[st.objLen++] = b;
}

function isKupDayInRange(day: string, startDay: string, endDay: string): boolean {
  return ISO_DAY_RE.test(day) && day >= startDay && day <= endDay;
}

function recordKupEvent(st: KupScannerState, day: string, event: KupEvent): boolean {
  if (st.streaming) {
    st.pending.push(event);
    return st.pending.length >= st.chunkSize;
  }
  const list = st.byDay.get(day) ?? [];
  list.push(event);
  st.byDay.set(day, list);
  return false;
}

function closeScannerEvent(st: KupScannerState): boolean {
  const raw = JSON.parse(st.decoder.decode(st.objBuf.subarray(0, st.objLen))) as Record<string, unknown>;
  st.objLen = 0;
  st.active = false;
  st.total += 1;
  const day = String(raw.Date || '').slice(0, 10);
  if (!isKupDayInRange(day, st.startDay, st.endDay)) return false;
  return recordKupEvent(st, day, trimKupEvent(raw));
}

function stepScannerProbe(st: KupScannerState, b: number): boolean {
  st.probe.push(b);
  if (st.probe.length > 32_000) throw new SourceShapeError('kupbilecik', 'events array not found in first 32KB');
  if (!probeHasEventsArray(st.probe)) return false;
  st.inArray = true;
  st.probe.length = 0;
  return false;
}

function stepScannerStringByte(st: KupScannerState, b: number): boolean {
  if (st.escaped) {
    st.escaped = false;
    return false;
  }
  if (b === 0x5c) {
    st.escaped = true;
    return false;
  }
  if (b === 0x22) st.inString = false;
  return false;
}

function stepScannerOpenBrace(st: KupScannerState, b: number): boolean {
  st.depth += 1;
  if (st.depth !== 1) return false;
  st.active = true;
  st.objLen = 0;
  pushScannerByte(st, b);
  return false;
}

function stepScannerCloseBrace(st: KupScannerState): boolean {
  if (st.depth === 0) return false;
  st.depth -= 1;
  return st.depth === 0 ? closeScannerEvent(st) : false;
}

function isArrayGapByte(b: number): boolean {
  return b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x2c;
}

function stepArrayLevelByte(st: KupScannerState, b: number): boolean {
  if (b === 0x7b) return stepScannerOpenBrace(st, b);
  if (b === 0x5d) {
    st.arrayClosed = true;
    return false;
  }
  if (isArrayGapByte(b)) return false;
  throw new SourceShapeError('kupbilecik', 'truncated events array');
}

function stepScannerByte(st: KupScannerState, b: number): boolean {
  if (st.arrayClosed) return false;
  if (!st.inArray) return stepScannerProbe(st, b);
  if (st.depth === 0) return stepArrayLevelByte(st, b);
  if (st.active) pushScannerByte(st, b);
  if (st.inString) return stepScannerStringByte(st, b);
  if (b === 0x22) {
    st.inString = true;
    return false;
  }
  if (b === 0x7b) return stepScannerOpenBrace(st, b);
  if (b === 0x7d) return stepScannerCloseBrace(st);
  return false;
}

function scanBytesUntilFlush(st: KupScannerState, value: Uint8Array, start: number): number {
  let i = start;
  while (i < value.length && !stepScannerByte(st, value[i])) i += 1;
  return i < value.length ? i + 1 : value.length;
}

function validateKupHeadChunk(decoder: TextDecoder, value: Uint8Array): void {
  // Decode only the first 2 KB so block checks never materialize a 60 MB string.
  const head = decoder.decode(value.subarray(0, Math.min(2048, value.length)));
  const blocked = detectBlockedBody(head);
  if (blocked) throw new SourceBlockedError('kupbilecik', `matched "${blocked}"`);
  if (!head.trimStart().startsWith('{')) throw new SourceShapeError('kupbilecik', 'response does not start with a JSON object');
}

async function flushScannerPending(
  st: KupScannerState,
  onChunk: ScanKupOptions['onChunk'],
  force: boolean,
): Promise<void> {
  if (!onChunk || st.pending.length === 0) return;
  if (!force && st.pending.length < st.chunkSize) return;
  const batch = st.pending.splice(0, st.pending.length);
  await onChunk(batch);
}

async function consumeKupChunk(
  st: KupScannerState,
  value: Uint8Array,
  onChunk: ScanKupOptions['onChunk'],
): Promise<void> {
  let pos = 0;
  while (pos < value.length) {
    pos = scanBytesUntilFlush(st, value, pos);
    await flushScannerPending(st, onChunk, false);
  }
}

async function readKupStreamLoop(
  st: KupScannerState,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onChunk: ScanKupOptions['onChunk'],
): Promise<void> {
  let step = await reader.read();
  if (step.done || !step.value) return;
  validateKupHeadChunk(st.decoder, step.value);
  await consumeKupChunk(st, step.value, onChunk);
  step = await reader.read();
  while (!step.done && step.value) {
    await consumeKupChunk(st, step.value, onChunk);
    step = await reader.read();
  }
}

export async function scanKupEvents(
  body: ReadableStream<Uint8Array>,
  daysAhead = CONFIG.seed.window.refillAhead,
  opts?: ScanKupOptions,
): Promise<{ byDay: Map<string, KupEvent[]>; total: number }> {
  const startDay = opts?.startDay ?? todayWarsaw();
  const chunkSize = Math.max(1, opts?.chunkSize ?? DEFAULT_KUP_CHUNK_SIZE);
  const onChunk = opts?.onChunk;
  // Byte-level scanner keeps peak heap near one chunk on the 256 MB VPS box.
  const st: KupScannerState = {
    probe: [],
    inArray: false,
    arrayClosed: false,
    depth: 0,
    inString: false,
    escaped: false,
    active: false,
    objBuf: new Uint8Array(4096),
    objLen: 0,
    total: 0,
    startDay,
    endDay: addDaysWarsaw(startDay, daysAhead),
    chunkSize,
    streaming: Boolean(onChunk),
    byDay: new Map<string, KupEvent[]>(),
    pending: [],
    decoder: new TextDecoder(),
  };

  await readKupStreamLoop(st, body.getReader(), onChunk);
  if (!st.inArray) throw new SourceShapeError('kupbilecik', 'events array not found in body');
  if (!st.arrayClosed || st.depth !== 0 || st.inString) {
    throw new SourceShapeError('kupbilecik', 'truncated events array');
  }
  if (st.total === 0) throw new SourceShapeError('kupbilecik', 'zero events — catalog empty or shape changed');
  await flushScannerPending(st, onChunk, true);
  return { byDay: st.byDay, total: st.total };
}

/** True when `probe` bytes contain `"events"` `:` `[` (whitespace-insensitive). */
function probeHasEventsArray(probe: number[]): boolean {
  const KEY = [0x22, 0x65, 0x76, 0x65, 0x6e, 0x74, 0x73, 0x22]; // "events"
  for (let i = 0; i + KEY.length < probe.length; i++) {
    let k = 0;
    while (k < KEY.length && probe[i + k] === KEY[k]) k++;
    if (k < KEY.length) continue;
    let j = i + KEY.length;
    while (j < probe.length && (probe[j] === 0x20 || probe[j] === 0x09 || probe[j] === 0x0a || probe[j] === 0x0d)) j++;
    if (probe[j] !== 0x3a /* : */) continue;
    j++;
    while (j < probe.length && (probe[j] === 0x20 || probe[j] === 0x09 || probe[j] === 0x0a || probe[j] === 0x0d)) j++;
    if (probe[j] === 0x5b /* [ */) return true;
  }
  return false;
}

/** If the response body is raw gzip (magic 1f 8b) decompress it first — harmless
 *  when the runtime already handed us a decompressed stream. Exported for tests. */
export async function maybeGunzip(stream: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const reader = stream.getReader();
  const first = await reader.read();
  if (first.done || !first.value) return new ReadableStream({ start(c) { c.close(); } });
  const bytes = first.value;
  const isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
    },
    pull(c) {
      return reader.read().then(({ done, value }) => (done ? c.close() : c.enqueue(value)));
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  if (isGzip) return source.pipeThrough(new DecompressionStream('gzip'));
  return source;
}

/**
 * Download the catalog and hand back a (decompressed) byte stream ready for
 * scanKupEvents. Throws loudly on block/empty/shape — never pushes empty
 * manifests as if the catalog were empty.
 *
 * NOTE: kupbilecik's WAF answers 403 to Cloudflare Workers egress (their HTML
 * error page, verified 2026-09-07), so this is called from the VPS warm
 * (`--warm-kup` in executors/vps/index.ts, run by cron on the box) — not from
 * the Worker. The scanner itself is Workers-safe and shared.
 */
export async function fetchKupCatalog(token: string): Promise<ReadableStream<Uint8Array>> {
  // Minimal headers ONLY — kupbilecik 404s the catalog request when "browser"
  // extras are sent (X-Requested-With / Referer / Accept-Language / a
  // text/javascript Accept were verified to flip the response to their 404 page
  // from the VPS box on 2026-09-07; UA + Accept alone returns 200).
  const res = await fetch(KUP_API_URL(token), {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const snippet = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`kupbilecik warm: api -> ${res.status} ${snippet}`);
  }
  if (!res.body) throw new Error('kupbilecik warm: empty body');
  return maybeGunzip(res.body);
}

export const kupbilecikProvider: SeedProvider = {
  id: ProviderId.KUPBILECIK,
  transport: 'fetch',
  fetchCandidates: fetchKupDay,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: ['pl'],
  fetchScope: (ctx) => fetchKupDay(ctx),
};
