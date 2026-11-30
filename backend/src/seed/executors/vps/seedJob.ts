#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import process from 'node:process';
import { nanoid } from 'nanoid';
import { CONFIG } from '../../../config/index';
import { POST_TYPE_PHOTO, STATUS_APPROVED, STATUS_PENDING } from '../../../core/models';
import { presentUrl } from '../../../core/media';
import type { FailureInput, VpsPostPayload, VpsRejectInput } from '../../../api/vpsAdmin';
import { seedDue } from '../../cadence';
import { aggregateDayCandidates } from '../../core/aggregate';
import { blacklistReason, findBlacklist, ruleFromRow, type BlacklistRule } from '../../core/blacklist';
import { parseCandidate } from '../../core/candidate';
import { addDaysWarsaw, eventCreatedAtMs, eventDayEndMs, todayWarsaw, warsawDateOf, warsawMidnightMs } from '../../core/dates';
import { buildDescription, metaJson, showtimeBookingJson, showtimesJson, tagsJson } from '../../core/eventFormat';
import { configureNominatimPace, fallbackSeedGeo, resolveGeo } from '../../core/geo';
import { installNetStats, netSnapshot, setNetSource } from '../../core/netStats';
import { ProviderId, type SeedCandidate, type SeedContext, type SeedProvider, type ShowtimeBooking } from '../../core/types';
import { writeRawRows } from '../../pipeline/queue/raw';
import { SEED_PROVIDERS } from '../../providers';
import { fetchEbiletFeed, parseEbiletProduct } from '../../providers/ebilet';
import { parseEventimRow } from '../../providers/eventim';
import { fetchKupCatalog, parseKupEvent, scanKupEvents } from '../../providers/kupbilecik';
import { maratonypolskieProvider } from '../../providers/maratonypolskie';
import { residentadvisorProvider } from '../../providers/residentadvisor';
import { ticketmasterProvider } from '../../providers/ticketmaster';
import { reconcileDay } from '../../reconcile';
import { VenueSession } from '../../venues/venueStore';
import {
  clearLocalRawPushed,
  DEFAULT_VPS_STATE_DIR,
  getLocalMeta,
  loadVpsEnv,
  markLocalRawPushed,
  openLocalDb,
  setLocalMeta,
  type LocalDbHandle,
} from './localDb';
import { cinemacitySource } from './runners/cinemacity';
import { goingSource } from './runners/going';
import { heliosSource } from './runners/helios';
import { lumaSource } from './runners/luma';
import { meetupSource } from './runners/meetup';
import { multikinoSource } from './runners/multikino';
import { fetchWithRetry, findRepoDir, gcNow, logLoad, resourcesOk, SEED_DIR, type ScopeCtx, type ScopeSource } from './runtime';

export const VPS_UPSERT_BATCH = 35;

const DEFAULT_AWIN_FEED_ID = '99885';
const PROXY_ENV_KEYS = new Set([
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'all_proxy',
  'NODE_USE_ENV_PROXY',
]);
const AWIN_COLUMNS =
  'aw_deep_link,aw_product_id,aw_image_url,merchant_deep_link,Tickets%3Aevent_name,Tickets%3Aevent_date,' +
  'Tickets%3Avenue_name,Tickets%3Avenue_address,Tickets%3Alatitude,Tickets%3Alongitude,Tickets%3Agenre,' +
  'Tickets%3Amin_price,Tickets%3Amax_price,merchant_category,custom_1';
const EBILET_LAST_UPDATED_URL = 'https://api.tradedoubler.com/1.0/productsUnlimited/lastUpdated.json;fid=94944';
const RAW_WRITE_BATCH = 50;
const NOMINATIM_VPS_PACE_MS = 1_500;
const REPORT_FAILURES_CAP = 50;

export type SeedMode = 'proxy' | 'direct' | 'reconcile';

export const PROXY_SOURCES: ScopeSource[] = [
  goingSource,
  heliosSource,
  multikinoSource,
  cinemacitySource,
  lumaSource,
  meetupSource,
];

export const DIRECT_PROVIDER_IDS: ProviderId[] = [
  ProviderId.KUPBILECIK,
  ProviderId.EVENTIM,
  ProviderId.EBILET,
  ProviderId.TICKETMASTER,
  ProviderId.RESIDENTADVISOR,
  ProviderId.MARATONYPOLSKIE,
];

interface SeedRunState {
  batchId: string;
  day: string;
  runType: 'cron' | 'manual';
  providersTotal: number;
  providersDone: number;
  scopesTotal: number;
  scopesDone: number;
  errors: string[];
}

export interface LocalRawWinnerRow {
  id: string;
  day: string;
  batch_id: string;
  provider: string;
  external_id: string;
  title: string;
  raw_venue: string;
  city: string | null;
  canonical_venue_id: string | null;
  lat: number | null;
  lng: number | null;
  start_min: number;
  showtimes: string | null;
  showtime_booking: string | null;
  tags: string | null;
  price_pln: number | null;
  is_sold_out: number;
  media_url: string | null;
  thumb_url: string | null;
  link_url: string | null;
  affiliate_link: string | null;
  partner_id: string | null;
  partner_name: string | null;
  pending_reason: string | null;
  meta: string | null;
  pushed_hash: string | null;
}

export interface PreparedPostPush {
  rawId: string;
  hash: string;
  post: VpsPostPayload;
}

interface DisplacedRow {
  id: string;
  external_id: string;
  reason: string | null;
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function postPayloadHash(post: VpsPostPayload): string {
  return createHash('sha1').update(JSON.stringify(post)).digest('hex');
}

function log(msg: string): void {
  console.log(`[seed-job] ${new Date().toISOString()} ${msg}`);
}

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function seedWindowDays(today: string): string[] {
  return Array.from({ length: CONFIG.seed.window.refillAhead + 1 }, (_, i) => addDaysWarsaw(today, i));
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function needsImageFor(providerId: ProviderId): boolean {
  return SEED_PROVIDERS.find((p) => p.id === providerId)?.needsImage !== false;
}

function addCandidateToDayMap(map: Map<string, SeedCandidate[]>, day: string, cand: SeedCandidate): void {
  const list = map.get(day);
  if (list) {
    list.push(cand);
    return;
  }
  map.set(day, [cand]);
}

function groupValidatedByDay(
  rawList: SeedCandidate[],
  provider: ProviderId,
  fallbackDay: string,
  allowed: Set<string>,
): { byDay: Map<string, SeedCandidate[]>; rejected: number; outOfWindow: number } {
  const byDay = new Map<string, SeedCandidate[]>();
  const needsImage = needsImageFor(provider);
  let rejected = 0;
  let outOfWindow = 0;
  rawList.forEach((raw, idx) => {
    const res = parseCandidate(raw, provider, idx, needsImage);
    if (!res.ok) {
      rejected += 1;
      return;
    }
    const day = res.cand.startMs > 0 ? warsawDateOf(res.cand.startMs) : fallbackDay;
    if (!allowed.has(day)) {
      outOfWindow += 1;
      return;
    }
    addCandidateToDayMap(byDay, day, res.cand);
  });
  return { byDay, rejected, outOfWindow };
}

async function stageCandidatesLocal(
  db: D1Database,
  venueSession: VenueSession,
  batchId: string,
  unitId: string,
  provider: ProviderId,
  candidates: SeedCandidate[],
  fallbackDay: string,
  allowed: Set<string>,
): Promise<number> {
  const { byDay } = groupValidatedByDay(candidates, provider, fallbackDay, allowed);
  let written = 0;
  for (const [day, list] of byDay) {
    written += await writeRawRows(db, { day, batchId, unitId, provider, candidates: list }, RAW_WRITE_BATCH, venueSession);
  }
  return written;
}

function parseRunStateJson(raw: string | null): SeedRunState | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SeedRunState;
  } catch {
    return null;
  }
}

function loadRunState(handle: LocalDbHandle, today: string, force: boolean): SeedRunState {
  const existing = parseRunStateJson(getLocalMeta(handle.sqlite, `seed_run:${today}`));
  if (existing) return existing;
  return {
    batchId: nanoid(24),
    day: today,
    runType: force ? 'manual' : 'cron',
    providersTotal: 0,
    providersDone: 0,
    scopesTotal: 0,
    scopesDone: 0,
    errors: [],
  };
}

function saveRunState(handle: LocalDbHandle, state: SeedRunState): void {
  setLocalMeta(handle.sqlite, `seed_run:${state.day}`, JSON.stringify(state));
}

async function readRemoteCadenceDay(base: string, adminSecret: string): Promise<string | null | undefined> {
  const res = await fetch(`${base}/admin/seed/cadence`, {
    headers: { Authorization: `Bearer ${adminSecret}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return undefined;
  const body = (await res.json()) as { lastSeedDay?: string | null };
  return body.lastSeedDay ?? null;
}

async function fetchRemoteLastSeedDay(base: string, adminSecret: string): Promise<string | null | undefined> {
  if (!adminSecret) return undefined;
  try {
    return await readRemoteCadenceDay(base, adminSecret);
  } catch {
    return undefined;
  }
}

async function isSeedDayDue(handle: LocalDbHandle, base: string, adminSecret: string, today: string): Promise<boolean> {
  const remote = await fetchRemoteLastSeedDay(base, adminSecret);
  const lastDay = remote !== undefined ? remote : getLocalMeta(handle.sqlite, 'last_seed_day');
  return seedDue(lastDay, today);
}

function ensureNoProxyForDirect(mode: SeedMode): void {
  if (mode === 'proxy') return;
  if (!process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) return;
  throw new Error(`proxy env is set during --mode=${mode}; launch via no-proxy.sh`);
}

function setProcessEnvIfAllowed(key: string, val: string, allowProxy: boolean): void {
  if (!allowProxy && PROXY_ENV_KEYS.has(key)) return;
  if (process.env[key] === undefined) process.env[key] = val;
}

export function applyVpsEnvToProcess(env: Record<string, string>, mode: SeedMode): void {
  const allowProxy = mode === 'proxy';
  for (const [key, val] of Object.entries(env)) {
    setProcessEnvIfAllowed(key, val, allowProxy);
  }
}

async function runSingleProxyScope(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  src: ScopeSource,
  scope: string,
  ctx: ScopeCtx,
  allowed: Set<string>,
  state: SeedRunState,
): Promise<boolean> {
  if (!resourcesOk(`proxy:${src.source}/${scope}`)) {
    state.errors.push(`${src.source}/${scope}: resources tight`);
    return false;
  }
  try {
    const candidates = await fetchWithRetry(src, scope, ctx);
    const written = await stageCandidatesLocal(
      handle.d1,
      venueSession,
      state.batchId,
      `${src.source}:${scope}`,
      src.source,
      candidates,
      ctx.days[0],
      allowed,
    );
    log(`proxy ${src.source}/${scope}: fetched=${candidates.length} staged=${written}`);
    state.scopesDone += 1;
    return true;
  } catch (err) {
    const msg = `${src.source}/${scope}: ${(err as Error).message}`;
    console.error(`[seed-job] ${msg}`);
    state.errors.push(msg);
    return false;
  }
}

async function runProxySource(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  src: ScopeSource,
  days: string[],
  allowed: Set<string>,
  state: SeedRunState,
): Promise<void> {
  setNetSource(src.source);
  const scopes = src.scopes();
  state.providersTotal += 1;
  state.scopesTotal += scopes.length;
  const ctx: ScopeCtx = {
    days,
    windowStart: warsawMidnightMs(days[0]),
    windowEnd: eventDayEndMs(days[days.length - 1]),
    cp: { target: days[0], completed: false, completedAt: 0, scopes: {}, geo: {} },
  };
  let failed = 0;
  for (const scope of scopes) {
    const ok = await runSingleProxyScope(handle, venueSession, src, scope, ctx, allowed, state);
    failed += ok ? 0 : 1;
  }
  if (failed === 0) state.providersDone += 1;
  gcNow(`proxy:${src.source}`);
}

async function runProxyMode(
  handle: LocalDbHandle,
  today: string,
  providerFilter: string | null,
  state: SeedRunState,
): Promise<void> {
  mkdirSync(SEED_DIR, { recursive: true });
  installNetStats();
  const days = seedWindowDays(today);
  const allowed = new Set(days);
  const venueSession = new VenueSession(handle.d1);
  const sources = providerFilter ? PROXY_SOURCES.filter((s) => s.source === providerFilter) : PROXY_SOURCES;
  for (const src of sources) {
    await runProxySource(handle, venueSession, src, days, allowed, state);
  }
  logLoad('net', JSON.stringify(netSnapshot()));
  log(`proxy mode done: scopes=${state.scopesDone}/${state.scopesTotal} errors=${state.errors.length}`);
}

interface CsvScanState {
  rows: string[][];
  cur: string[];
  field: string;
  inQuotes: boolean;
  skipNext: boolean;
}

function flushCsvRow(st: CsvScanState): void {
  st.cur.push(st.field);
  st.field = '';
  if (st.cur.some((cell) => cell.trim() !== '')) st.rows.push(st.cur);
  st.cur = [];
}

function stepQuotedCsvChar(st: CsvScanState, ch: string, next: string | undefined): void {
  if (ch !== '"') {
    st.field += ch;
    return;
  }
  if (next === '"') {
    st.field += '"';
    st.skipNext = true;
    return;
  }
  st.inQuotes = false;
}

function stepPlainCsvChar(st: CsvScanState, ch: string, next: string | undefined): void {
  if (ch === '"') {
    st.inQuotes = true;
    return;
  }
  if (ch === ',') {
    st.cur.push(st.field);
    st.field = '';
    return;
  }
  if (ch === '\r') {
    st.skipNext = next === '\n';
    flushCsvRow(st);
    return;
  }
  if (ch === '\n') {
    flushCsvRow(st);
    return;
  }
  st.field += ch;
}

function stepCsvChar(st: CsvScanState, text: string, idx: number): void {
  if (st.skipNext) {
    st.skipNext = false;
    return;
  }
  const ch = text[idx];
  const next = text[idx + 1];
  if (st.inQuotes) {
    stepQuotedCsvChar(st, ch, next);
    return;
  }
  stepPlainCsvChar(st, ch, next);
}

function mapCsvRowToObject(header: string[], row: string[]): Record<string, string> {
  const obj: Record<string, string> = {};
  header.forEach((col, i) => {
    if (col) obj[col] = (row[i] ?? '').trim();
  });
  return obj;
}

export function parseCsvObjects(text: string): Record<string, string>[] {
  const st: CsvScanState = { rows: [], cur: [], field: '', inQuotes: false, skipNext: false };
  for (let i = 0; i < text.length; i++) {
    stepCsvChar(st, text, i);
  }
  if (st.field !== '' || st.cur.length > 0) flushCsvRow(st);
  const header = st.rows[0] ?? [];
  return st.rows.slice(1).map((row) => mapCsvRowToObject(header, row));
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, filePath);
}

function readJsonCache<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function fetchAwinRowsDirect(
  handle: LocalDbHandle,
  stateDir: string,
  key: string,
  feedId: string,
): Promise<Record<string, string>[]> {
  const cacheFile = join(stateDir, 'awin-eventim.json');
  const listRes = await fetch(`https://productdata.awin.com/datafeed/list/apikey/${encodeURIComponent(key)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!listRes.ok) throw new Error(`awin feed list -> ${listRes.status}`);
  const list = parseCsvObjects(await listRes.text());
  const row = list.find((r) => (r['Feed ID'] || '').trim() === feedId);
  if (!row) throw new Error(`awin feed ${feedId} missing from list`);
  const lastImported = (row['Last Imported'] || '').trim();
  const cachedVersion = getLocalMeta(handle.sqlite, 'awin_last_imported');
  const cached = cachedVersion === lastImported ? readJsonCache<Record<string, string>[]>(cacheFile) : null;
  if (cached) return cached;

  const dlUrl =
    `https://productdata.awin.com/datafeed/download/apikey/${encodeURIComponent(key)}` +
    `/language/pl/fid/${feedId}/rid/0/hasEnhancedFeeds/0/columns/${AWIN_COLUMNS}/format/csv/delimiter/%2C/compression/gzip/adultcontent/1/`;
  const dl = await fetch(dlUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(120_000) });
  if (!dl.ok) throw new Error(`awin feed download -> ${dl.status}`);
  const buf = new Uint8Array(await dl.arrayBuffer());
  const isGzip = buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const text = isGzip ? gunzipSync(buf).toString('utf8') : new TextDecoder().decode(buf);
  const events = parseCsvObjects(text);
  writeJsonAtomic(cacheFile, events);
  setLocalMeta(handle.sqlite, 'awin_last_imported', lastImported);
  return events;
}

async function readEbiletVersion(token: string): Promise<string | null> {
  const res = await fetch(`${EBILET_LAST_UPDATED_URL}?token=${encodeURIComponent(token)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { lastUpdatedTime?: string };
  return typeof body.lastUpdatedTime === 'string' ? body.lastUpdatedTime : null;
}

async function fetchEbiletVersion(token: string): Promise<string | null> {
  try {
    return await readEbiletVersion(token);
  } catch {
    return null;
  }
}

async function loadEbiletProductsDirect(
  handle: LocalDbHandle,
  stateDir: string,
  token: string,
): Promise<Parameters<typeof parseEbiletProduct>[0][]> {
  const cacheFile = join(stateDir, 'ebilet-feed.json');
  const cachedVersion = getLocalMeta(handle.sqlite, 'ebilet_last_updated');
  const remoteVersion = await fetchEbiletVersion(token);
  const cached = readJsonCache<{ products?: Parameters<typeof parseEbiletProduct>[0][] }>(cacheFile);
  if (cached?.products && (remoteVersion === null || cachedVersion === remoteVersion)) {
    return cached.products;
  }
  const feed = await fetchEbiletFeed(token);
  writeJsonAtomic(cacheFile, feed);
  if (remoteVersion) setLocalMeta(handle.sqlite, 'ebilet_last_updated', remoteVersion);
  return feed.products;
}

async function runDirectKupbilecik(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  const token = env.KUPBILECIK_API_TOKEN;
  if (!token) throw new Error('KUPBILECIK_API_TOKEN missing');
  const { byDay } = await scanKupEvents(await fetchKupCatalog(token), CONFIG.seed.window.refillAhead);
  let written = 0;
  for (const day of days) {
    const dayStart = warsawMidnightMs(day);
    const rawEvents = byDay.get(day) ?? [];
    const parsed = rawEvents.flatMap((ev) => parseKupEvent(ev, day, dayStart));
    const cands = aggregateDayCandidates(parsed);
    written += await stageCandidatesLocal(
      handle.d1,
      venueSession,
      batchId,
      `kupbilecik:${day}`,
      ProviderId.KUPBILECIK,
      cands,
      day,
      allowed,
    );
  }
  return written;
}

async function runDirectEventim(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  const key = env.AWIN_FEED_KEY;
  if (!key) throw new Error('AWIN_FEED_KEY missing');
  const feedId = (env.AWIN_FEED_ID || DEFAULT_AWIN_FEED_ID).trim() || DEFAULT_AWIN_FEED_ID;
  const rows = await fetchAwinRowsDirect(handle, stateDir, key, feedId);
  let written = 0;
  for (const day of days) {
    const dayStart = warsawMidnightMs(day);
    const parsed = rows.flatMap((row) => parseEventimRow(row, day, dayStart));
    const cands = aggregateDayCandidates(parsed);
    written += await stageCandidatesLocal(
      handle.d1,
      venueSession,
      batchId,
      `eventim:${day}`,
      ProviderId.EVENTIM,
      cands,
      day,
      allowed,
    );
  }
  return written;
}

async function runDirectEbilet(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  const token = env.EBILET_TD_TOKEN;
  if (!token) throw new Error('EBILET_TD_TOKEN missing');
  const products = await loadEbiletProductsDirect(handle, stateDir, token);
  let written = 0;
  for (const day of days) {
    const dayStart = warsawMidnightMs(day);
    const parsed = products.flatMap((p) => parseEbiletProduct(p, day, dayStart));
    const cands = aggregateDayCandidates(parsed);
    written += await stageCandidatesLocal(
      handle.d1,
      venueSession,
      batchId,
      `ebilet:${day}`,
      ProviderId.EBILET,
      cands,
      day,
      allowed,
    );
  }
  return written;
}

function buildProviderSeedCtx(handle: LocalDbHandle, env: Record<string, string>, day: string): SeedContext {
  return {
    env: {
      DB: handle.d1,
      TICKETMASTER_CONSUMER_KEY: env.TICKETMASTER_CONSUMER_KEY,
      MARATONYPOLSKIE_COOKIE: env.MARATONYPOLSKIE_COOKIE,
      SNITCH_URL: env.SNITCH_URL,
      SNITCH_TOKEN: env.SNITCH_TOKEN,
    } as unknown as Env,
    day,
    dayStart: warsawMidnightMs(day),
    dayEnd: eventDayEndMs(day),
    createdAt: eventCreatedAtMs(day),
    recordBrowserMs: () => {},
  };
}

async function runDirectWindowProvider(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  provider: SeedProvider,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  const ctx = buildProviderSeedCtx(handle, env, days[0]);
  const cands = await provider.fetchScope(ctx, provider.scopes[0]);
  return stageCandidatesLocal(handle.d1, venueSession, batchId, `${provider.id}:window`, provider.id, cands, days[0], allowed);
}

async function runDirectMaratony(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  let written = 0;
  for (const day of days) {
    const ctx = buildProviderSeedCtx(handle, env, day);
    const cands = await maratonypolskieProvider.fetchScope(ctx, 'all');
    written += await stageCandidatesLocal(
      handle.d1,
      venueSession,
      batchId,
      `maratonypolskie:${day}`,
      ProviderId.MARATONYPOLSKIE,
      cands,
      day,
      allowed,
    );
  }
  return written;
}

async function executeDirectProvider(
  id: ProviderId,
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  days: string[],
  allowed: Set<string>,
  batchId: string,
): Promise<number> {
  if (id === ProviderId.KUPBILECIK) return runDirectKupbilecik(handle, venueSession, env, days, allowed, batchId);
  if (id === ProviderId.EVENTIM) return runDirectEventim(handle, venueSession, env, stateDir, days, allowed, batchId);
  if (id === ProviderId.EBILET) return runDirectEbilet(handle, venueSession, env, stateDir, days, allowed, batchId);
  if (id === ProviderId.TICKETMASTER) {
    return runDirectWindowProvider(handle, venueSession, env, ticketmasterProvider, days, allowed, batchId);
  }
  if (id === ProviderId.RESIDENTADVISOR) {
    return runDirectWindowProvider(handle, venueSession, env, residentadvisorProvider, days, allowed, batchId);
  }
  return runDirectMaratony(handle, venueSession, env, days, allowed, batchId);
}

async function runOneDirectProvider(
  id: ProviderId,
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  days: string[],
  allowed: Set<string>,
  state: SeedRunState,
): Promise<void> {
  state.providersTotal += 1;
  state.scopesTotal += 1;
  try {
    const written = await executeDirectProvider(id, handle, venueSession, env, stateDir, days, allowed, state.batchId);
    state.providersDone += 1;
    state.scopesDone += 1;
    log(`direct ${id}: staged=${written}`);
  } catch (err) {
    const msg = `${id}: ${(err as Error).message}`;
    console.error(`[seed-job] ${msg}`);
    state.errors.push(msg);
  }
  gcNow(`direct:${id}`);
}

async function runDirectMode(
  handle: LocalDbHandle,
  env: Record<string, string>,
  stateDir: string,
  today: string,
  providerFilter: string | null,
  state: SeedRunState,
): Promise<void> {
  configureNominatimPace(NOMINATIM_VPS_PACE_MS);
  const days = seedWindowDays(today);
  const allowed = new Set(days);
  const venueSession = new VenueSession(handle.d1);
  const ids = providerFilter ? DIRECT_PROVIDER_IDS.filter((id) => id === providerFilter) : DIRECT_PROVIDER_IDS;
  for (const id of ids) {
    await runOneDirectProvider(id, handle, venueSession, env, stateDir, days, allowed, state);
  }
  log(`direct mode done: providers=${state.providersDone}/${state.providersTotal} errors=${state.errors.length}`);
}

function rowToCandidate(row: LocalRawWinnerRow, dayStart: number, lat: number, lng: number, link: string): SeedCandidate {
  const times = parseJsonArray<string>(row.showtimes);
  return {
    source: row.provider as ProviderId,
    externalId: row.external_id,
    title: row.title,
    startMs: dayStart + row.start_min * 60_000,
    lat,
    lng,
    city: row.city ?? '',
    venue: row.raw_venue,
    address: '',
    link,
    mediaUrl: row.media_url ?? '',
    thumbUrl: row.thumb_url,
    isSoldOut: row.is_sold_out === 1,
    times: times.length > 0 ? times : undefined,
    showtimeBooking: parseJsonArray<ShowtimeBooking>(row.showtime_booking),
    tags: parseJsonArray<string>(row.tags),
    meta: row.meta,
    partnerId: row.partner_id ?? undefined,
    partnerName: row.partner_name ?? undefined,
    price: row.price_pln,
    affiliateLink: row.affiliate_link ?? undefined,
  };
}

async function lookupCanonicalGeo(
  venueSession: VenueSession,
  venueId: string | null,
): Promise<{ lat: number; lng: number } | null> {
  if (!venueId) return null;
  return venueSession.lookupGeoById(venueId);
}

async function resolveWinnerCoordsLocal(
  db: D1Database,
  row: LocalRawWinnerRow,
  venueSession: VenueSession,
): Promise<{ lat: number; lng: number; geoPending: boolean }> {
  if (typeof row.lat === 'number' && typeof row.lng === 'number') {
    return { lat: row.lat, lng: row.lng, geoPending: false };
  }
  const canonical = await lookupCanonicalGeo(venueSession, row.canonical_venue_id);
  if (canonical) return { ...canonical, geoPending: false };
  const resolved = await resolveGeo({
    name: row.raw_venue,
    city: row.city ?? undefined,
    db,
    venueSession,
    provider: row.provider,
  });
  if (resolved) return { lat: resolved.lat, lng: resolved.lng, geoPending: false };
  if (row.city) {
    const fb = fallbackSeedGeo(row.city);
    return { lat: fb.lat, lng: fb.lng, geoPending: false };
  }
  return { lat: 0, lng: 0, geoPending: true };
}

async function resolveLinkForWinner(
  provider: SeedProvider | undefined,
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  lat: number,
  lng: number,
  dayStart: number,
): Promise<string> {
  const link = row.link_url ?? '';
  if (!provider?.resolveLink) return row.affiliate_link || link;
  try {
    const ctx = buildProviderSeedCtx(handle, env, row.day);
    return await provider.resolveLink(ctx, rowToCandidate(row, dayStart, lat, lng, link));
  } catch {
    return row.affiliate_link || link;
  }
}

export async function buildPostFromWinner(
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  providerMap: Map<string, SeedProvider>,
  venueSession: VenueSession,
): Promise<VpsPostPayload> {
  const dayStart = warsawMidnightMs(row.day);
  const { lat, lng, geoPending } = await resolveWinnerCoordsLocal(handle.d1, row, venueSession);
  const provider = providerMap.get(row.provider);
  const linkUrl = await resolveLinkForWinner(provider, handle, env, row, lat, lng, dayStart);
  const cand = rowToCandidate(row, dayStart, lat, lng, linkUrl);
  const hasPendingReason = row.pending_reason !== null && row.pending_reason !== '';
  const status = hasPendingReason || geoPending || provider?.pendingByDefault ? STATUS_PENDING : STATUS_APPROVED;
  return {
    externalId: row.external_id,
    type: POST_TYPE_PHOTO,
    lat,
    lng,
    description: buildDescription(cand),
    createdAt: eventCreatedAtMs(row.day),
    isSponsored: true,
    linkUrl: linkUrl || null,
    isSoldOut: row.is_sold_out === 1,
    showtimes: showtimesJson(cand),
    showtimeBooking: showtimeBookingJson(cand),
    tags: tagsJson(cand),
    status,
    partnerId: row.partner_id,
    partnerName: row.partner_name,
    price: row.price_pln,
    sourceUrl: row.affiliate_link && row.link_url && linkUrl !== row.link_url ? row.link_url : null,
    externalMediaUrl: presentUrl(row.media_url),
    externalThumbUrl: presentUrl(row.thumb_url),
    meta: metaJson(cand),
  };
}

async function processWinnerRow(
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  blacklistRules: BlacklistRule[],
  providerMap: Map<string, SeedProvider>,
  venueSession: VenueSession,
  pushes: PreparedPostPush[],
  unchangedIds: { id: string; pushedHash: string }[],
): Promise<void> {
  const bl = findBlacklist(blacklistRules, {
    title: row.title,
    venue: row.raw_venue,
    partnerId: row.partner_id,
    source: row.provider,
  });
  if (bl) {
    handle.sqlite
      .prepare(`UPDATE local_raw SET status = 'duplicate', reason = ?, updated_at = ? WHERE id = ?`)
      .run(blacklistReason(bl), Date.now(), row.id);
    return;
  }
  const post = await buildPostFromWinner(handle, env, row, providerMap, venueSession);
  const hash = postPayloadHash(post);
  if (row.pushed_hash === hash) {
    unchangedIds.push({ id: row.id, pushedHash: hash });
    return;
  }
  pushes.push({ rawId: row.id, hash, post });
}

export async function reconcileDayAndPreparePushes(
  handle: LocalDbHandle,
  env: Record<string, string>,
  day: string,
  batchId: string,
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ pushes: PreparedPostPush[]; rejects: VpsRejectInput[]; displacedIds: string[]; unchanged: number }> {
  await reconcileDay(handle.d1, day, batchId);

  const winners = handle.sqlite
    .prepare(`SELECT * FROM local_raw WHERE day = ? AND status = 'winner'`)
    .all(day) as unknown as LocalRawWinnerRow[];
  const providerMap = new Map<string, SeedProvider>(SEED_PROVIDERS.map((p) => [p.id, p]));
  const pushes: PreparedPostPush[] = [];
  const unchangedIds: { id: string; pushedHash: string }[] = [];
  for (const row of winners) {
    await processWinnerRow(handle, env, row, blacklistRules, providerMap, venueSession, pushes, unchangedIds);
  }
  markLocalRawPushed(handle.sqlite, unchangedIds);

  const displaced = handle.sqlite
    .prepare(`SELECT id, external_id, reason FROM local_raw WHERE day = ? AND status = 'duplicate' AND pushed_hash IS NOT NULL`)
    .all(day) as unknown as DisplacedRow[];
  const rejects: VpsRejectInput[] = displaced.map((r) => ({
    externalId: r.external_id,
    reason: r.reason || 'higher-priority provider wins dedupe',
  }));
  return { pushes, rejects, displacedIds: displaced.map((r) => r.id), unchanged: unchangedIds.length };
}

async function fetchActiveBlacklist(base: string, token: string): Promise<BlacklistRule[]> {
  const res = await fetch(`${base}/admin/seed/blacklist/active`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`blacklist -> ${res.status}`);
  const body = (await res.json()) as {
    rules?: Array<{
      id: string;
      pattern?: string | null;
      venue?: string | null;
      partner_id?: string | null;
      partner_name?: string | null;
      sources?: string | null;
      match_mode?: string | null;
    }>;
  };
  return (body.rules ?? []).map((r) => ({ id: r.id, active: true, ...ruleFromRow(r) }));
}

async function postUpsertBatch(
  base: string,
  token: string,
  posts: VpsPostPayload[],
  rejects: VpsRejectInput[],
): Promise<{ inserted: number; updated: number; rejected: number }> {
  const res = await fetch(`${base}/admin/seed/posts/upsert`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ posts, rejects }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`posts/upsert -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { inserted: number; updated: number; rejected: number };
}

async function loadBatchFailures(handle: LocalDbHandle, batchId: string): Promise<FailureInput[]> {
  const rows = handle.sqlite
    .prepare(
      `SELECT id, day, provider, external_id, title, reason, snapshot
         FROM local_reconciliation_failures
        WHERE batch_id = ?
        ORDER BY created_at DESC
        LIMIT ?`,
    )
    .all(batchId, REPORT_FAILURES_CAP) as Array<{
    id: string;
    day: string;
    provider: string;
    external_id: string;
    title: string | null;
    reason: string;
    snapshot: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    day: r.day,
    provider: r.provider,
    externalId: r.external_id,
    title: r.title,
    reason: r.reason,
    snapshot: r.snapshot,
  }));
}

async function postSeedReport(
  base: string,
  token: string,
  state: SeedRunState,
  failures: FailureInput[],
  markCadenceDay: string,
): Promise<void> {
  const status = state.errors.length > 0 ? 'failed' : 'done';
  const reason = state.errors.length > 0 ? state.errors.slice(0, 5).join('; ').slice(0, 500) : undefined;
  const res = await fetch(`${base}/admin/seed/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      batchId: state.batchId,
      day: state.day,
      runType: state.runType,
      status,
      providersTotal: state.providersTotal,
      providersDone: state.providersDone,
      scopesTotal: state.scopesTotal,
      scopesDone: state.scopesDone,
      reason,
      failures,
      markCadenceDay,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`seed/report -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function pushPushesInBatches(
  handle: LocalDbHandle,
  base: string,
  token: string,
  pushes: PreparedPostPush[],
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (const chunk of chunkArray(pushes, VPS_UPSERT_BATCH)) {
    const res = await postUpsertBatch(base, token, chunk.map((c) => c.post), []);
    markLocalRawPushed(handle.sqlite, chunk.map((c) => ({ id: c.rawId, pushedHash: c.hash })));
    inserted += res.inserted;
    updated += res.updated;
  }
  return { inserted, updated };
}

async function pushRejectsInBatches(
  handle: LocalDbHandle,
  base: string,
  token: string,
  rejects: VpsRejectInput[],
  displacedIds: string[],
): Promise<number> {
  let rejected = 0;
  for (const chunk of chunkArray(rejects, VPS_UPSERT_BATCH)) {
    const res = await postUpsertBatch(base, token, [], chunk);
    rejected += res.rejected;
  }
  clearLocalRawPushed(handle.sqlite, displacedIds);
  return rejected;
}

async function runReconcileMode(
  handle: LocalDbHandle,
  env: Record<string, string>,
  base: string,
  token: string,
  today: string,
  state: SeedRunState,
): Promise<void> {
  configureNominatimPace(NOMINATIM_VPS_PACE_MS);
  const blacklistRules = await fetchActiveBlacklist(base, token);
  const venueSession = new VenueSession(handle.d1);
  const days = seedWindowDays(today);

  const allPushes: PreparedPostPush[] = [];
  const allRejects: VpsRejectInput[] = [];
  const allDisplacedIds: string[] = [];
  let unchanged = 0;
  for (const day of days) {
    const dayRes = await reconcileDayAndPreparePushes(handle, env, day, state.batchId, blacklistRules, venueSession);
    allPushes.push(...dayRes.pushes);
    allRejects.push(...dayRes.rejects);
    allDisplacedIds.push(...dayRes.displacedIds);
    unchanged += dayRes.unchanged;
  }

  const pushTotals = await pushPushesInBatches(handle, base, token, allPushes);
  const rejected = await pushRejectsInBatches(handle, base, token, allRejects, allDisplacedIds);
  const failures = await loadBatchFailures(handle, state.batchId);
  await postSeedReport(base, token, state, failures, today);
  setLocalMeta(handle.sqlite, 'last_seed_day', today);
  log(
    `reconcile done: inserted=${pushTotals.inserted} updated=${pushTotals.updated} unchanged=${unchanged} rejected=${rejected} failures=${failures.length}`,
  );
}

function parseMode(argv: string[]): SeedMode {
  const raw = argValue(argv, 'mode');
  if (raw === 'proxy' || raw === 'direct' || raw === 'reconcile') return raw;
  throw new Error('usage: seed-job.mjs --mode=proxy|direct|reconcile [--force] [--day=YYYY-MM-DD]');
}

function isMainModule(metaUrl: string): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  return resolve(arg) === resolve(fileURLToPath(metaUrl));
}

async function runModeWithHandle(
  handle: LocalDbHandle,
  opts: {
    mode: SeedMode;
    env: Record<string, string>;
    base: string;
    token: string;
    adminSecret: string;
    stateDir: string;
    force: boolean;
    today: string;
    providerFilter: string | null;
  },
): Promise<void> {
  if (!opts.force && !(await isSeedDayDue(handle, opts.base, opts.adminSecret, opts.today))) {
    log(`not a seed day (${opts.today}) — skip --mode=${opts.mode}`);
    return;
  }
  const state = loadRunState(handle, opts.today, opts.force);
  if (opts.mode === 'proxy') await runProxyMode(handle, opts.today, opts.providerFilter, state);
  if (opts.mode === 'direct') await runDirectMode(handle, opts.env, opts.stateDir, opts.today, opts.providerFilter, state);
  if (opts.mode === 'reconcile') await runReconcileMode(handle, opts.env, opts.base, opts.token, opts.today, state);
  saveRunState(handle, state);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const mode = parseMode(argv);
  ensureNoProxyForDirect(mode);

  const repoDir = findRepoDir(dirname(fileURLToPath(import.meta.url)));
  const env = loadVpsEnv(join(repoDir, 'admin', 'vps', '.env'));
  applyVpsEnvToProcess(env, mode);

  const base = env.BASE_URL || 'https://api.panperyskop.app';
  const token = env.SEED_VPS_TOKEN || env.ADMIN_SECRET || '';
  const adminSecret = env.ADMIN_SECRET || '';
  const stateDir = argValue(argv, 'state-dir') || env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;
  const force = argv.includes('--force');
  const today = argValue(argv, 'day') || todayWarsaw();
  const providerFilter = argValue(argv, 'provider');

  if (mode === 'reconcile' && !token) {
    throw new Error('SEED_VPS_TOKEN or ADMIN_SECRET missing');
  }

  const handle = openLocalDb(join(stateDir, 'state.sqlite'));
  try {
    await runModeWithHandle(handle, {
      mode,
      env,
      base,
      token,
      adminSecret,
      stateDir,
      force,
      today,
      providerFilter,
    });
  } finally {
    handle.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(`[seed-job] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
