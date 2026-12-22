#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import process from 'node:process';
import { nanoid } from 'nanoid';
import { CONFIG } from '../../../config/index';
import { POST_TYPE_PHOTO, STATUS_APPROVED, STATUS_PENDING } from '../../../core/models';
import { presentUrl } from '../../../core/media';
import type { FailureInput, SignalUpdateItem, VpsPostPayload, VpsRejectInput } from '../../../api/vpsAdmin';
import { snitchReport } from '../../alert';
import { seedDue } from '../../cadence';
import { aggregateDayCandidates } from '../../core/aggregate';
import { blacklistReason, findBlacklist, ruleFromRow, type BlacklistRule } from '../../core/blacklist';
import { parseCandidate } from '../../core/candidate';
import { addDaysWarsaw, eventCreatedAtMs, eventDayEndMs, todayWarsaw, warsawDateOf, warsawMidnightMs } from '../../core/dates';
import { buildDescription, metaJson, showtimeBookingJson, showtimesJson, tagsJson } from '../../core/eventFormat';
import { configureNominatimPace, fallbackSeedGeo, resolveGeo } from '../../core/geo';
import { goingLandingParts } from '../../core/goingTd';
import { isCinemaSource } from '../../core/match';
import { computeCombinedRankScore, mergeSignalFlags, sanitizeSourcesCount } from '../../core/signals';
import { installNetStats, netSnapshot, setNetSource } from '../../core/netStats';
import { ProviderId, type SeedCandidate, type SeedContext, type SeedProvider, type ShowtimeBooking } from '../../core/types';
import { writeRawRows } from '../../pipeline/queue/raw';
import { SEED_PROVIDERS } from '../../providers';
import { fetchEbiletFeed, parseEbiletProduct, parseEbiletProductsInRange } from '../../providers/ebilet';
import { parseEventimRowsInRange } from '../../providers/eventim';
import {
  fetchKupCatalog,
  finalizeKupTourCityCounts,
  kupArtistKey,
  kupTourSignals,
  parseKupEvent,
  recordKupTourCity,
  scanKupEvents,
  type KupEvent,
} from '../../providers/kupbilecik';
import { fetchMpRange } from '../../providers/maratonypolskie';
import { fetchResidentadvisorWindow } from '../../providers/residentadvisor';
import { fetchTicketmasterWindow } from '../../providers/ticketmaster';
import { reconcileDay } from '../../reconcile';
import { VenueSession } from '../../venues/venueStore';
import {
  clearLocalRawPushed,
  createLocalGoingPlaceStore,
  createLocalMpDetailCache,
  DEFAULT_VPS_STATE_DIR,
  effectiveDailyReconcileCap,
  getLocalMeta,
  getReconcilePushedOnUtcDay,
  hasDeferredReconcileWork,
  loadVpsEnv,
  markLocalRawPushed,
  markLocalRawSeen,
  markLocalRawSignalsSynced,
  NO_LIVE_OTHER_DAY_SQL,
  openLocalDb,
  recordCleanCatalogSweep,
  recordReconcilePushCount,
  remainingDailyReconcileBudget,
  setLocalMeta,
  utcDayOf,
  type LocalDbHandle,
  type LocalRawPushMark,
} from './localDb';
import { cinemacitySource } from './runners/cinemacity';
import { goingSource, readGoingTdMap, refreshGoingTdCache } from './runners/going';
import { heliosSource } from './runners/helios';
import { lumaSource } from './runners/luma';
import { meetupSource } from './runners/meetup';
import { multikinoSource } from './runners/multikino';
import { assertDirectNoProxy, PROXY_ENV_KEY_SET } from './proxyGuard';
import {
  createResourceWaitBudget,
  fetchWithRetry,
  findRepoDir,
  gcNow,
  logLoad,
  RESOURCE_WAIT_MAX_MS,
  SEED_DIR,
  waitForResources,
  type ResourceWaitBudget,
  type ResourceWaitOptions,
  type ScopeCtx,
  type ScopeSource,
} from './runtime';
import {
  createWriteBudget,
  D1_WRITE_WEIGHT,
  getReconcileWriteUnitsOnUtcDay,
  recordReconcileWriteUnits,
  rejectChunkWriteUnits,
  signalChunkWriteUnits,
  upsertChunkWriteUnits,
  upsertWriteWeight,
  type UpsertWriteWeight,
  type WriteBudget,
} from './writeBudget';

export const VPS_UPSERT_BATCH = 35;
export const VPS_SIGNALS_BATCH = 80;

const DEFAULT_AWIN_FEED_ID = '99885';
export const AWIN_COLUMNS =
  'aw_deep_link,aw_product_id,aw_image_url,merchant_deep_link,Tickets%3Aevent_name,Tickets%3Aevent_date,' +
  'Tickets%3Avenue_name,Tickets%3Avenue_address,Tickets%3Alatitude,Tickets%3Alongitude,Tickets%3Agenre,' +
  'Tickets%3Amin_price,Tickets%3Amax_price,merchant_category,custom_1,in_stock,stock_status,is_for_sale,pre_order';
const EBILET_LAST_UPDATED_URL = 'https://api.tradedoubler.com/1.0/productsUnlimited/lastUpdated.json;fid=94944';
const RAW_WRITE_BATCH = 50;
const KUP_STREAM_CHUNK = 500;
const NOMINATIM_VPS_PACE_MS = 1_500;
const REPORT_FAILURES_CAP = 50;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type SeedMode = 'proxy' | 'direct' | 'reconcile';

export const PROXY_SOURCES: ScopeSource[] = [
  multikinoSource,
];

export const DIRECT_SOURCES: ScopeSource[] = [
  goingSource,
  heliosSource,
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

export interface SeedRunState {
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
  post_id?: string | null;
  pushed_hash: string | null;
  pushed_at?: number | null;
  raw_rank_score?: number | null;
  raw_signal_flags?: number | null;
  sources_count?: number | null;
  first_seen_at?: number | null;
  signals_hash?: string | null;
}

export interface SignalSourceRow {
  id: string;
  provider: string;
  external_id: string;
  showtimes: string | null;
  raw_rank_score?: number | null;
  raw_signal_flags?: number | null;
  sources_count?: number | null;
  first_seen_at?: number | null;
  signals_hash?: string | null;
}

export interface PreparedPostPush {
  rawId: string;
  hash: string;
  signalsHash: string;
  writeWeight: UpsertWriteWeight;
  post: VpsPostPayload;
}

export interface PreparedSignalUpdate {
  rawId: string;
  signalsHash: string;
  item: SignalUpdateItem;
}

interface DisplacedRow {
  id: string;
  day: string;
  external_id: string;
  reason: string | null;
}

function toRejectInput(row: DisplacedRow): VpsRejectInput {
  return {
    externalId: row.external_id,
    reason: row.reason || 'higher-priority provider wins dedupe',
    day: row.day,
  };
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function postPayloadHash(post: VpsPostPayload): string {
  // Exclude signal columns so rank updates route to /posts/signals instead of full posts/upsert rewrites.
  const {
    rankScore: _rankScore,
    signalFlags: _signalFlags,
    sourcesCount: _sourcesCount,
    firstSeenAt: _firstSeenAt,
    ...contentFields
  } = post;
  return createHash('sha1').update(JSON.stringify(contentFields)).digest('hex');
}

export function signalsPayloadHash(
  signals: Pick<SignalUpdateItem, 'rankScore' | 'signalFlags' | 'sourcesCount' | 'firstSeenAt'>,
): string {
  return createHash('sha1')
    .update(JSON.stringify([signals.rankScore, signals.signalFlags, signals.sourcesCount, signals.firstSeenAt ?? null]))
    .digest('hex');
}

function cleanFirstSeenMs(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
}

function isDefaultSignals(item: SignalUpdateItem): boolean {
  return item.rankScore === 0 && item.signalFlags === 0 && item.sourcesCount === 1 && (item.firstSeenAt ?? null) === null;
}

export function computeRowSignals(row: SignalSourceRow): SignalUpdateItem {
  if (isCinemaSource(row.provider as ProviderId)) {
    return { externalId: row.external_id, rankScore: 0, signalFlags: 0, sourcesCount: 1, firstSeenAt: null };
  }
  const rawScore = typeof row.raw_rank_score === 'number' && Number.isFinite(row.raw_rank_score) ? row.raw_rank_score : 0;
  const sourcesCount = sanitizeSourcesCount(row.sources_count);
  const signalFlags = mergeSignalFlags(row.raw_signal_flags, sourcesCount);
  const showtimesCount = Math.max(1, parseJsonArray<string>(row.showtimes).length);
  const rankScore = computeCombinedRankScore(rawScore, signalFlags, sourcesCount, showtimesCount);
  return {
    externalId: row.external_id,
    rankScore,
    signalFlags,
    sourcesCount,
    firstSeenAt: cleanFirstSeenMs(row.first_seen_at),
  };
}

function needsSignalSync(row: SignalSourceRow, item: SignalUpdateItem, nextHash: string): boolean {
  if (isCinemaSource(row.provider as ProviderId)) return false;
  if (row.signals_hash === nextHash) return false;
  if (row.signals_hash === null || row.signals_hash === undefined) return !isDefaultSignals(item);
  return true;
}

function log(msg: string): void {
  console.log(`[seed-job] ${new Date().toISOString()} ${msg}`);
}

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

export interface DayBounds {
  fromDay: string;
  toDay: string;
}

export interface SeenRawKey {
  day: string;
  externalId: string;
}

function seedWindowDays(today: string): string[] {
  return Array.from({ length: CONFIG.seed.window.refillAhead + 1 }, (_, i) => addDaysWarsaw(today, i));
}

export function catalogWindowBounds(today: string): DayBounds {
  return { fromDay: today, toDay: addDaysWarsaw(today, CONFIG.seed.catalogHorizonDays) };
}

export function providerHorizonBounds(provider: ProviderId, today: string): { days: string[]; bounds: DayBounds } {
  if (isCinemaSource(provider)) {
    const days = seedWindowDays(today);
    return { days, bounds: { fromDay: days[0], toDay: days[days.length - 1] } };
  }
  const bounds = catalogWindowBounds(today);
  return { days: [bounds.fromDay, bounds.toDay], bounds };
}

function isDayWithinBounds(day: string, bounds: DayBounds): boolean {
  return ISO_DAY_RE.test(day) && day >= bounds.fromDay && day <= bounds.toDay;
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

function classifyRawCandidate(
  raw: SeedCandidate,
  idx: number,
  provider: ProviderId,
  needsImage: boolean,
  fallbackDay: string,
  bounds: DayBounds,
  byDay: Map<string, SeedCandidate[]>,
  seen: SeenRawKey[],
): 'ok' | 'rejected' | 'out' {
  const res = parseCandidate(raw, provider, idx, needsImage);
  if (!res.ok) return 'rejected';
  const day = res.cand.startMs > 0 ? warsawDateOf(res.cand.startMs) : fallbackDay;
  if (!isDayWithinBounds(day, bounds)) return 'out';
  addCandidateToDayMap(byDay, day, res.cand);
  seen.push({ day, externalId: res.cand.externalId });
  return 'ok';
}

function groupValidatedByDay(
  rawList: SeedCandidate[],
  provider: ProviderId,
  fallbackDay: string,
  bounds: DayBounds,
): { byDay: Map<string, SeedCandidate[]>; seen: SeenRawKey[]; rejected: number; outOfWindow: number } {
  const byDay = new Map<string, SeedCandidate[]>();
  const seen: SeenRawKey[] = [];
  const needsImage = needsImageFor(provider);
  let rejected = 0;
  let outOfWindow = 0;
  rawList.forEach((raw, idx) => {
    const outcome = classifyRawCandidate(raw, idx, provider, needsImage, fallbackDay, bounds, byDay, seen);
    if (outcome === 'rejected') rejected += 1;
    if (outcome === 'out') outOfWindow += 1;
  });
  return { byDay, seen, rejected, outOfWindow };
}

async function stageCandidatesLocal(
  db: D1Database,
  venueSession: VenueSession,
  batchId: string,
  unitId: string,
  provider: ProviderId,
  candidates: SeedCandidate[],
  fallbackDay: string,
  bounds: DayBounds,
): Promise<{ written: number; seen: SeenRawKey[] }> {
  const { byDay, seen } = groupValidatedByDay(candidates, provider, fallbackDay, bounds);
  let written = 0;
  for (const [day, list] of byDay) {
    written += await writeRawRows(db, { day, batchId, unitId, provider, candidates: list }, RAW_WRITE_BATCH, venueSession);
  }
  return { written, seen };
}

async function stageBucketedByDay(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  batchId: string,
  sweepId: string,
  provider: ProviderId,
  byDay: Map<string, SeedCandidate[]>,
  bounds: DayBounds,
): Promise<{ written: number; seenCount: number }> {
  let written = 0;
  let seenCount = 0;
  for (const [day, cands] of byDay) {
    const res = await stageCandidatesLocal(handle.d1, venueSession, batchId, `${provider}:${day}`, provider, cands, day, bounds);
    markLocalRawSeen(handle.sqlite, provider, sweepId, res.seen);
    written += res.written;
    seenCount += res.seen.length;
  }
  return { written, seenCount };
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

export function ensureNoProxyForDirect(mode: SeedMode): void {
  if (mode === 'proxy') return;
  assertDirectNoProxy(`seed-job --mode=${mode}`);
}

function setProcessEnvIfAllowed(key: string, val: string, allowProxy: boolean): void {
  if (!allowProxy && PROXY_ENV_KEY_SET.has(key)) return;
  if (process.env[key] === undefined) process.env[key] = val;
}

export function applyVpsEnvToProcess(env: Record<string, string>, mode: SeedMode): void {
  const allowProxy = mode === 'proxy';
  for (const [key, val] of Object.entries(env)) {
    setProcessEnvIfAllowed(key, val, allowProxy);
  }
}

export interface ScopeRunOptions {
  modeLabel?: 'proxy' | 'direct';
  resourceBudget?: ResourceWaitBudget;
  resourceOpts?: ResourceWaitOptions;
}

async function acquireScopeResources(
  phase: string,
  budget: ResourceWaitBudget,
  opts?: ResourceWaitOptions,
): Promise<boolean> {
  const maxWaitMs = Math.min(opts?.maxWaitMs ?? RESOURCE_WAIT_MAX_MS, budget.remainingMs);
  const gate = await waitForResources(phase, { ...opts, maxWaitMs });
  budget.remainingMs = Math.max(0, budget.remainingMs - gate.waitedMs);
  return gate.ok;
}

async function runSingleScope(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  src: ScopeSource,
  scope: string,
  ctx: ScopeCtx,
  bounds: DayBounds,
  sweepId: string,
  state: SeedRunState,
  modeLabel: 'proxy' | 'direct',
  resourceBudget: ResourceWaitBudget,
  resourceOpts?: ResourceWaitOptions,
): Promise<{ ok: boolean; seen: number }> {
  if (!(await acquireScopeResources(`${modeLabel}:${src.source}/${scope}`, resourceBudget, resourceOpts))) {
    state.errors.push(`${src.source}/${scope}: resources tight`);
    return { ok: false, seen: 0 };
  }
  try {
    const candidates = await fetchWithRetry(src, scope, ctx);
    const res = await stageCandidatesLocal(
      handle.d1,
      venueSession,
      state.batchId,
      `${src.source}:${scope}`,
      src.source,
      candidates,
      ctx.days[0],
      bounds,
    );
    markLocalRawSeen(handle.sqlite, src.source, sweepId, res.seen);
    log(`${modeLabel} ${src.source}/${scope}: fetched=${candidates.length} staged=${res.written}`);
    state.scopesDone += 1;
    return { ok: true, seen: res.seen.length };
  } catch (err) {
    const msg = `${src.source}/${scope}: ${(err as Error).message}`;
    console.error(`[seed-job] ${msg}`);
    state.errors.push(msg);
    return { ok: false, seen: 0 };
  }
}

export async function runScopeSource(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  src: ScopeSource,
  today: string,
  stateDir: string,
  state: SeedRunState,
  opts?: ScopeRunOptions,
): Promise<void> {
  const modeLabel = opts?.modeLabel ?? 'proxy';
  const resourceBudget = opts?.resourceBudget ?? createResourceWaitBudget();
  setNetSource(src.source);
  const scopes = src.scopes();
  const { days, bounds } = providerHorizonBounds(src.source, today);
  const sweepId = `${state.batchId}:${nanoid(8)}`;
  state.providersTotal += 1;
  state.scopesTotal += scopes.length;
  const ctx: ScopeCtx = {
    days,
    windowStart: warsawMidnightMs(bounds.fromDay),
    windowEnd: eventDayEndMs(bounds.toDay),
    cp: { target: bounds.fromDay, completed: false, completedAt: 0, scopes: {}, geo: {} },
    goingPlaceStore: createLocalGoingPlaceStore(handle.sqlite),
    stateDir,
  };
  let failed = 0;
  let totalSeen = 0;
  for (const scope of scopes) {
    const res = await runSingleScope(
      handle,
      venueSession,
      src,
      scope,
      ctx,
      bounds,
      sweepId,
      state,
      modeLabel,
      resourceBudget,
      opts?.resourceOpts,
    );
    failed += res.ok ? 0 : 1;
    totalSeen += res.seen;
  }
  if (failed === 0) state.providersDone += 1;
  if (failed === 0 && totalSeen > 0) {
    const sweep = recordCleanCatalogSweep(handle.sqlite, src.source, sweepId, bounds.fromDay, bounds.toDay);
    log(`${modeLabel} ${src.source} sweep: seen=${totalSeen} missed=${sweep.missed} removed=${sweep.removed}`);
  }
  gcNow(`${modeLabel}:${src.source}`);
}

async function runProxyMode(
  handle: LocalDbHandle,
  stateDir: string,
  today: string,
  providerFilter: string | null,
  state: SeedRunState,
): Promise<void> {
  mkdirSync(SEED_DIR, { recursive: true });
  installNetStats();
  const venueSession = new VenueSession(handle.d1);
  const resourceBudget = createResourceWaitBudget();
  const sources = providerFilter ? PROXY_SOURCES.filter((s) => s.source === providerFilter) : PROXY_SOURCES;
  for (const src of sources) {
    await runScopeSource(handle, venueSession, src, today, stateDir, state, {
      modeLabel: 'proxy',
      resourceBudget,
    });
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

interface KupCollectState {
  dayStarts: Map<string, number>;
  rawByDay: Map<string, SeedCandidate[]>;
  citiesByArtist: Map<string, Set<string>>;
  artistByExternalId: Map<string, string>;
  nowMs: number;
}

function cachedKupDayStart(dayStarts: Map<string, number>, day: string): number {
  const existing = dayStarts.get(day);
  if (existing !== undefined) return existing;
  const computed = warsawMidnightMs(day);
  dayStarts.set(day, computed);
  return computed;
}

function appendKupChunkEvent(ev: KupEvent, st: KupCollectState): void {
  recordKupTourCity(st.citiesByArtist, ev);
  const day = String(ev.Date || '').slice(0, 10);
  if (!ISO_DAY_RE.test(day)) return;
  const parsed = parseKupEvent(ev, day, cachedKupDayStart(st.dayStarts, day), { nowMs: st.nowMs });
  if (parsed.length === 0) return;
  const artistKey = kupArtistKey(ev.Artist?.Name);
  if (artistKey) st.artistByExternalId.set(parsed[0].externalId, artistKey);
  const list = st.rawByDay.get(day);
  if (list) {
    list.push(...parsed);
    return;
  }
  st.rawByDay.set(day, parsed);
}

function appendKupChunk(events: KupEvent[], st: KupCollectState): void {
  for (const ev of events) appendKupChunkEvent(ev, st);
}

function applyKupTourSignalToCandidate(
  cand: SeedCandidate,
  artistByExternalId: Map<string, string>,
  tourCityCounts: Map<string, number>,
): void {
  const artistKey = artistByExternalId.get(cand.externalId);
  if (!artistKey) return;
  const signals = kupTourSignals(tourCityCounts.get(artistKey) ?? 0);
  cand.rawRankScore = signals.rawRankScore;
  cand.rawSignalFlags = signals.rawSignalFlags;
}

function applyKupTourSignalsToList(
  list: SeedCandidate[],
  artistByExternalId: Map<string, string>,
  tourCityCounts: Map<string, number>,
): void {
  for (const cand of list) applyKupTourSignalToCandidate(cand, artistByExternalId, tourCityCounts);
}

export async function collectKupCandidatesByDay(
  stream: ReadableStream<Uint8Array>,
  startDay: string,
  horizonDays: number = CONFIG.seed.catalogHorizonDays,
  chunkSize: number = KUP_STREAM_CHUNK,
  nowMs = Date.now(),
): Promise<Map<string, SeedCandidate[]>> {
  const st: KupCollectState = {
    dayStarts: new Map<string, number>(),
    rawByDay: new Map<string, SeedCandidate[]>(),
    citiesByArtist: new Map<string, Set<string>>(),
    artistByExternalId: new Map<string, string>(),
    nowMs,
  };
  await scanKupEvents(stream, horizonDays, {
    startDay,
    chunkSize,
    onChunk: (chunkEvents) => {
      appendKupChunk(chunkEvents, st);
    },
  });
  const tourCityCounts = finalizeKupTourCityCounts(st.citiesByArtist);
  const aggregated = new Map<string, SeedCandidate[]>();
  for (const [day, list] of st.rawByDay) {
    applyKupTourSignalsToList(list, st.artistByExternalId, tourCityCounts);
    aggregated.set(day, aggregateDayCandidates(list));
  }
  return aggregated;
}

async function runDirectKupbilecik(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const token = env.KUPBILECIK_API_TOKEN;
  if (!token) throw new Error('KUPBILECIK_API_TOKEN missing');
  const byDay = await collectKupCandidatesByDay(await fetchKupCatalog(token), bounds.fromDay);
  return stageBucketedByDay(handle, venueSession, batchId, sweepId, ProviderId.KUPBILECIK, byDay, bounds);
}

async function runDirectEventim(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const key = env.AWIN_FEED_KEY;
  if (!key) throw new Error('AWIN_FEED_KEY missing');
  const feedId = (env.AWIN_FEED_ID || DEFAULT_AWIN_FEED_ID).trim() || DEFAULT_AWIN_FEED_ID;
  const rows = await fetchAwinRowsDirect(handle, stateDir, key, feedId);
  const byDay = parseEventimRowsInRange(rows, bounds.fromDay, bounds.toDay);
  return stageBucketedByDay(handle, venueSession, batchId, sweepId, ProviderId.EVENTIM, byDay, bounds);
}

async function runDirectEbilet(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const token = env.EBILET_TD_TOKEN;
  if (!token) throw new Error('EBILET_TD_TOKEN missing');
  const products = await loadEbiletProductsDirect(handle, stateDir, token);
  const byDay = parseEbiletProductsInRange(products, bounds.fromDay, bounds.toDay);
  return stageBucketedByDay(handle, venueSession, batchId, sweepId, ProviderId.EBILET, byDay, bounds);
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

async function stageDirectCandidates(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  provider: ProviderId,
  cands: SeedCandidate[],
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const res = await stageCandidatesLocal(
    handle.d1,
    venueSession,
    batchId,
    `${provider}:window`,
    provider,
    cands,
    bounds.fromDay,
    bounds,
  );
  markLocalRawSeen(handle.sqlite, provider, sweepId, res.seen);
  return { written: res.written, seenCount: res.seen.length };
}

async function runDirectTicketmaster(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const ctx = buildProviderSeedCtx(handle, env, bounds.fromDay);
  const cands = await fetchTicketmasterWindow(ctx, { horizonDays: CONFIG.seed.catalogHorizonDays });
  return stageDirectCandidates(handle, venueSession, ProviderId.TICKETMASTER, cands, bounds, batchId, sweepId);
}

async function runDirectResidentadvisor(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const ctx = buildProviderSeedCtx(handle, env, bounds.fromDay);
  const cands = await fetchResidentadvisorWindow(ctx, { horizonDays: CONFIG.seed.catalogHorizonDays });
  return stageDirectCandidates(handle, venueSession, ProviderId.RESIDENTADVISOR, cands, bounds, batchId, sweepId);
}

async function runDirectMaratony(
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  const ctx = buildProviderSeedCtx(handle, env, bounds.fromDay);
  const detailCache = createLocalMpDetailCache(handle.sqlite);
  const cands = await fetchMpRange(ctx, {
    fromDay: bounds.fromDay,
    toDay: bounds.toDay,
    detailCache,
    venueSession,
  });
  return stageDirectCandidates(handle, venueSession, ProviderId.MARATONYPOLSKIE, cands, bounds, batchId, sweepId);
}

async function executeDirectProvider(
  id: ProviderId,
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  bounds: DayBounds,
  batchId: string,
  sweepId: string,
): Promise<{ written: number; seenCount: number }> {
  if (id === ProviderId.KUPBILECIK) return runDirectKupbilecik(handle, venueSession, env, bounds, batchId, sweepId);
  if (id === ProviderId.EVENTIM) return runDirectEventim(handle, venueSession, env, stateDir, bounds, batchId, sweepId);
  if (id === ProviderId.EBILET) return runDirectEbilet(handle, venueSession, env, stateDir, bounds, batchId, sweepId);
  if (id === ProviderId.TICKETMASTER) return runDirectTicketmaster(handle, venueSession, env, bounds, batchId, sweepId);
  if (id === ProviderId.RESIDENTADVISOR) return runDirectResidentadvisor(handle, venueSession, env, bounds, batchId, sweepId);
  return runDirectMaratony(handle, venueSession, env, bounds, batchId, sweepId);
}

function logDirectSweepResult(
  handle: LocalDbHandle,
  id: ProviderId,
  sweepId: string,
  bounds: DayBounds,
  res: { written: number; seenCount: number },
): void {
  if (res.seenCount === 0) {
    log(`direct ${id}: staged=${res.written} seen=0`);
    return;
  }
  const sweep = recordCleanCatalogSweep(handle.sqlite, id, sweepId, bounds.fromDay, bounds.toDay);
  log(`direct ${id}: staged=${res.written} seen=${res.seenCount} missed=${sweep.missed} removed=${sweep.removed}`);
}

async function runOneDirectProvider(
  id: ProviderId,
  handle: LocalDbHandle,
  venueSession: VenueSession,
  env: Record<string, string>,
  stateDir: string,
  bounds: DayBounds,
  state: SeedRunState,
): Promise<void> {
  const sweepId = `${state.batchId}:${nanoid(8)}`;
  state.providersTotal += 1;
  state.scopesTotal += 1;
  try {
    const res = await executeDirectProvider(id, handle, venueSession, env, stateDir, bounds, state.batchId, sweepId);
    state.providersDone += 1;
    state.scopesDone += 1;
    logDirectSweepResult(handle, id, sweepId, bounds, res);
  } catch (err) {
    const msg = `${id}: ${(err as Error).message}`;
    console.error(`[seed-job] ${msg}`);
    state.errors.push(msg);
  }
  gcNow(`direct:${id}`);
}

async function refreshGoingTdDirect(env: Record<string, string>, stateDir: string): Promise<void> {
  const token = env.EBILET_TD_TOKEN || env.GOING_TD_TOKEN || '';
  if (!token) return;
  try {
    const res = await refreshGoingTdCache(token, stateDir);
    log(`direct going-td: refreshed=${res.refreshed} products=${res.products} matched=${res.matched}`);
  } catch (err) {
    console.warn(`[seed-job] direct going-td failed (${(err as Error).message})`);
  }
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
  if (!providerFilter || providerFilter === ProviderId.GOING) {
    await refreshGoingTdDirect(env, stateDir);
  }
  const bounds = catalogWindowBounds(today);
  const venueSession = new VenueSession(handle.d1);
  const ids = providerFilter ? DIRECT_PROVIDER_IDS.filter((id) => id === providerFilter) : DIRECT_PROVIDER_IDS;
  for (const id of ids) {
    await runOneDirectProvider(id, handle, venueSession, env, stateDir, bounds, state);
  }
  const resourceBudget = createResourceWaitBudget();
  const sources = providerFilter ? DIRECT_SOURCES.filter((s) => s.source === providerFilter) : DIRECT_SOURCES;
  for (const src of sources) {
    await runScopeSource(handle, venueSession, src, today, stateDir, state, {
      modeLabel: 'direct',
      resourceBudget,
    });
  }
  log(
    `direct mode done: providers=${state.providersDone}/${state.providersTotal} scopes=${state.scopesDone}/${state.scopesTotal} errors=${state.errors.length}`,
  );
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
    return { lat: fb.lat, lng: fb.lng, geoPending: fb.lat === 0 && fb.lng === 0 };
  }
  return { lat: 0, lng: 0, geoPending: true };
}

function fallbackGoingAffiliate(row: LocalRawWinnerRow, goingTdMap?: Record<string, string>): string | null {
  if (row.affiliate_link) return row.affiliate_link;
  if (row.provider !== ProviderId.GOING || !goingTdMap || !row.link_url) return null;
  const parts = goingLandingParts(row.link_url);
  return parts ? (goingTdMap[parts.key] ?? null) : null;
}

async function resolveLinkForWinner(
  provider: SeedProvider | undefined,
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  lat: number,
  lng: number,
  dayStart: number,
  affiliateLink: string | null,
): Promise<string> {
  const link = row.link_url ?? '';
  if (!provider?.resolveLink) return affiliateLink || link;
  try {
    const ctx = buildProviderSeedCtx(handle, env, row.day);
    const enrichedRow = affiliateLink ? { ...row, affiliate_link: affiliateLink } : row;
    return await provider.resolveLink(ctx, rowToCandidate(enrichedRow, dayStart, lat, lng, link));
  } catch {
    return affiliateLink || link;
  }
}

export async function buildPostFromWinner(
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  providerMap: Map<string, SeedProvider>,
  venueSession: VenueSession,
  goingTdMap?: Record<string, string>,
): Promise<VpsPostPayload> {
  const dayStart = warsawMidnightMs(row.day);
  const { lat, lng, geoPending } = await resolveWinnerCoordsLocal(handle.d1, row, venueSession);
  const provider = providerMap.get(row.provider);
  const affiliateLink = fallbackGoingAffiliate(row, goingTdMap);
  const linkUrl = await resolveLinkForWinner(provider, handle, env, row, lat, lng, dayStart, affiliateLink);
  const cand = rowToCandidate(affiliateLink ? { ...row, affiliate_link: affiliateLink } : row, dayStart, lat, lng, linkUrl);
  const hasPendingReason = row.pending_reason !== null && row.pending_reason !== '';
  const status = hasPendingReason || geoPending || provider?.pendingByDefault ? STATUS_PENDING : STATUS_APPROVED;
  const signals = computeRowSignals(row);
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
    sourceUrl: affiliateLink && row.link_url && linkUrl !== row.link_url ? row.link_url : null,
    externalMediaUrl: presentUrl(row.media_url),
    externalThumbUrl: presentUrl(row.thumb_url),
    meta: metaJson(cand),
    rankScore: signals.rankScore,
    signalFlags: signals.signalFlags,
    sourcesCount: signals.sourcesCount,
    firstSeenAt: signals.firstSeenAt,
  };
}

export type ReconcileProviderFilter = 'all' | 'non-cinema' | 'cinema';

export interface ReconcileDayOptions {
  maxPushes?: number;
  writeBudget?: WriteBudget;
  goingTdMap?: Record<string, string>;
  providerFilter?: ReconcileProviderFilter;
  skipReconcile?: boolean;
}

export function matchesProviderFilter(provider: string, filter: ReconcileProviderFilter = 'all'): boolean {
  if (filter === 'all') return true;
  const cinema = isCinemaSource(provider as ProviderId);
  return filter === 'cinema' ? cinema : !cinema;
}

function recordUnchangedWinner(
  row: LocalRawWinnerRow,
  hash: string,
  signals: SignalUpdateItem,
  nextSignalsHash: string,
  unchangedIds: LocalRawPushMark[],
  signalUpdates: PreparedSignalUpdate[],
): void {
  if (needsSignalSync(row, signals, nextSignalsHash)) {
    unchangedIds.push({ id: row.id, pushedHash: hash });
    signalUpdates.push({ rawId: row.id, signalsHash: nextSignalsHash, item: signals });
    return;
  }
  unchangedIds.push({ id: row.id, pushedHash: hash, signalsHash: nextSignalsHash });
}

function maybeAppendSignalUpdate(
  row: SignalSourceRow,
  filter: ReconcileProviderFilter,
  seenIds: Set<string>,
  out: PreparedSignalUpdate[],
): void {
  if (seenIds.has(row.id) || !matchesProviderFilter(row.provider, filter)) return;
  const item = computeRowSignals(row);
  const nextHash = signalsPayloadHash(item);
  if (!needsSignalSync(row, item, nextHash)) return;
  seenIds.add(row.id);
  out.push({ rawId: row.id, signalsHash: nextHash, item });
}

function collectDoneSignalUpdatesForDay(
  handle: LocalDbHandle,
  day: string,
  filter: ReconcileProviderFilter,
  seenIds: Set<string>,
  signalUpdates: PreparedSignalUpdate[],
): void {
  const rows = handle.sqlite
    .prepare(
      `SELECT id, provider, external_id, showtimes, raw_rank_score, raw_signal_flags,
              sources_count, first_seen_at, signals_hash
         FROM local_raw
        WHERE day = ? AND status = 'done' AND pushed_hash IS NOT NULL
        ORDER BY id ASC`,
    )
    .all(day) as unknown as SignalSourceRow[];
  for (const row of rows) maybeAppendSignalUpdate(row, filter, seenIds, signalUpdates);
}

function collectRemainingDoneSignalUpdates(
  handle: LocalDbHandle,
  today: string,
  seenIds: Set<string>,
  signalUpdates: PreparedSignalUpdate[],
): void {
  const stmt = handle.sqlite.prepare(
    `SELECT id, provider, external_id, showtimes, raw_rank_score, raw_signal_flags,
            sources_count, first_seen_at, signals_hash
       FROM local_raw
      WHERE day >= ? AND status = 'done' AND pushed_hash IS NOT NULL
      ORDER BY day ASC, id ASC`,
  );
  for (const row of stmt.iterate(today)) {
    maybeAppendSignalUpdate(row as unknown as SignalSourceRow, 'non-cinema', seenIds, signalUpdates);
  }
}

function isPushCountCapped(pushes: PreparedPostPush[], maxPushes: number | undefined): boolean {
  return maxPushes !== undefined && pushes.length >= maxPushes;
}

function hasAnyUpsertBudget(budget: WriteBudget | undefined): boolean {
  if (!budget) return true;
  return budget.canConsume(D1_WRITE_WEIGHT.insert);
}

function reserveUpsertBudget(budget: WriteBudget | undefined, weight: UpsertWriteWeight): boolean {
  if (!budget) return true;
  return budget.consume(weight, 1);
}

async function processWinnerRow(
  handle: LocalDbHandle,
  env: Record<string, string>,
  row: LocalRawWinnerRow,
  blacklistRules: BlacklistRule[],
  providerMap: Map<string, SeedProvider>,
  venueSession: VenueSession,
  pushes: PreparedPostPush[],
  unchangedIds: LocalRawPushMark[],
  signalUpdates: PreparedSignalUpdate[],
  opts: ReconcileDayOptions,
  alreadyCapped: boolean,
): Promise<boolean> {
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
    return false;
  }
  if (alreadyCapped || isPushCountCapped(pushes, opts.maxPushes) || !hasAnyUpsertBudget(opts.writeBudget)) {
    return true;
  }
  const post = await buildPostFromWinner(handle, env, row, providerMap, venueSession, opts.goingTdMap);
  const hash = postPayloadHash(post);
  const signals = computeRowSignals(row);
  const nextSignalsHash = signalsPayloadHash(signals);
  if (row.pushed_hash === hash) {
    recordUnchangedWinner(row, hash, signals, nextSignalsHash, unchangedIds, signalUpdates);
    return false;
  }
  const writeWeight = upsertWriteWeight(row);
  if (!reserveUpsertBudget(opts.writeBudget, writeWeight)) return true;
  pushes.push({ rawId: row.id, hash, signalsHash: nextSignalsHash, writeWeight, post });
  return false;
}

export async function reconcileDayAndPreparePushes(
  handle: LocalDbHandle,
  env: Record<string, string>,
  day: string,
  batchId: string,
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
  opts: ReconcileDayOptions = {},
): Promise<{
  pushes: PreparedPostPush[];
  signalUpdates: PreparedSignalUpdate[];
  rejects: VpsRejectInput[];
  displacedIds: string[];
  unchanged: number;
  capped: boolean;
}> {
  if (!opts.skipReconcile) await reconcileDay(handle.d1, day, batchId);

  const filter = opts.providerFilter ?? 'all';
  const winners = handle.sqlite
    .prepare(`SELECT * FROM local_raw WHERE day = ? AND status = 'winner' ORDER BY id ASC`)
    .all(day) as unknown as LocalRawWinnerRow[];
  const filteredWinners = winners.filter((row) => matchesProviderFilter(row.provider, filter));
  const providerMap = new Map<string, SeedProvider>(SEED_PROVIDERS.map((p) => [p.id, p]));
  const pushes: PreparedPostPush[] = [];
  const unchangedIds: LocalRawPushMark[] = [];
  const signalUpdates: PreparedSignalUpdate[] = [];
  let capped = false;
  for (const row of filteredWinners) {
    const hitCap = await processWinnerRow(
      handle, env, row, blacklistRules, providerMap, venueSession, pushes, unchangedIds, signalUpdates, opts, capped,
    );
    capped = capped || hitCap;
  }
  const seenSignalIds = new Set(signalUpdates.map((u) => u.rawId));
  collectDoneSignalUpdatesForDay(handle, day, filter, seenSignalIds, signalUpdates);
  markLocalRawPushed(handle.sqlite, unchangedIds);

  const displaced = handle.sqlite
    .prepare(
      `SELECT id, day, external_id, reason FROM local_raw
        WHERE day = ? AND status IN ('duplicate', 'removed') AND pushed_hash IS NOT NULL
          AND ${NO_LIVE_OTHER_DAY_SQL}`,
    )
    .all(day) as unknown as DisplacedRow[];
  const rejects: VpsRejectInput[] = displaced.map(toRejectInput);
  return { pushes, signalUpdates, rejects, displacedIds: displaced.map((r) => r.id), unchanged: unchangedIds.length, capped };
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
  markCadenceDay?: string,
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

async function postSignalsBatch(
  base: string,
  token: string,
  items: SignalUpdateItem[],
): Promise<{ updated: number; unchanged: number; rowsWritten?: number }> {
  const res = await fetch(`${base}/admin/seed/posts/signals`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`posts/signals -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { updated: number; unchanged: number; rowsWritten?: number };
}

export async function pushSignalsInBatches(
  handle: LocalDbHandle,
  base: string,
  token: string,
  updates: PreparedSignalUpdate[],
  onChunk?: (units: number) => void,
): Promise<{ updated: number; unchanged: number; rowsWritten: number }> {
  let updated = 0;
  let unchanged = 0;
  let rowsWritten = 0;
  for (const chunk of chunkArray(updates, VPS_SIGNALS_BATCH)) {
    const res = await postSignalsBatch(base, token, chunk.map((u) => u.item));
    markLocalRawSignalsSynced(handle.sqlite, chunk.map((u) => ({ id: u.rawId, signalsHash: u.signalsHash })));
    onChunk?.(signalChunkWriteUnits(chunk.length, res));
    updated += res.updated;
    unchanged += res.unchanged;
    rowsWritten += res.rowsWritten ?? 0;
  }
  return { updated, unchanged, rowsWritten };
}

function nextUpsertFits(
  item: PreparedPostPush | undefined,
  cost: number,
  remainingUnits: number,
  conservative: boolean,
): number | null {
  if (!item) return null;
  const weight = conservative ? D1_WRITE_WEIGHT.update : item.writeWeight;
  return cost + weight <= remainingUnits ? weight : null;
}

function takeFittingUpsertChunk(
  pushes: PreparedPostPush[],
  startIdx: number,
  maxBatch: number,
  remainingUnits: number,
  conservative: boolean,
): PreparedPostPush[] {
  const chunk: PreparedPostPush[] = [];
  let cost = 0;
  let weight = nextUpsertFits(pushes[startIdx], cost, remainingUnits, conservative);
  while (chunk.length < maxBatch && weight !== null) {
    chunk.push(pushes[startIdx + chunk.length]);
    cost += weight;
    weight = nextUpsertFits(pushes[startIdx + chunk.length], cost, remainingUnits, conservative);
  }
  return chunk;
}

function hasUnexpectedServerUpdates(chunk: PreparedPostPush[], updated: number | undefined): boolean {
  if (typeof updated !== 'number') return false;
  const plannedUpdates = chunk.filter((item) => item.writeWeight === D1_WRITE_WEIGHT.update).length;
  return updated > plannedUpdates;
}

async function pushPushesInBatches(
  handle: LocalDbHandle,
  base: string,
  token: string,
  pushes: PreparedPostPush[],
  utcDay: string,
  dailyCap: number,
  commitBudget: WriteBudget,
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  let startIdx = 0;
  let conservative = false;
  let chunk = takeFittingUpsertChunk(pushes, startIdx, VPS_UPSERT_BATCH, commitBudget.remainingUnits, conservative);
  while (chunk.length > 0) {
    const res = await postUpsertBatch(base, token, chunk.map((c) => c.post), []);
    markLocalRawPushed(handle.sqlite, chunk.map((c) => ({ id: c.rawId, pushedHash: c.hash, signalsHash: c.signalsHash })));
    const units = upsertChunkWriteUnits(chunk.map((c) => c.writeWeight), res);
    // Record weighted units before push count so a fresh UTC day does not apply the legacy fallback.
    recordReconcileWriteUnits(handle.sqlite, utcDay, units);
    recordReconcilePushCount(handle.sqlite, utcDay, chunk.length, dailyCap);
    commitBudget.recordActual(units);
    conservative = conservative || hasUnexpectedServerUpdates(chunk, res.updated);
    inserted += res.inserted;
    updated += res.updated;
    startIdx += chunk.length;
    chunk = takeFittingUpsertChunk(pushes, startIdx, VPS_UPSERT_BATCH, commitBudget.remainingUnits, conservative);
  }
  return { inserted, updated };
}

export async function pushRejectsInBatches(
  handle: LocalDbHandle,
  base: string,
  token: string,
  rejects: VpsRejectInput[],
  displacedIds: string[],
  onChunk?: (units: number) => void,
): Promise<number> {
  if (rejects.length !== displacedIds.length) {
    throw new Error('rejects and displacedIds length mismatch');
  }
  let rejected = 0;
  for (let i = 0; i < rejects.length; i += VPS_UPSERT_BATCH) {
    const chunk = rejects.slice(i, i + VPS_UPSERT_BATCH);
    const chunkIds = displacedIds.slice(i, i + VPS_UPSERT_BATCH);
    const res = await postUpsertBatch(base, token, [], chunk);
    clearLocalRawPushed(handle.sqlite, chunkIds);
    onChunk?.(rejectChunkWriteUnits(chunk.length, res));
    rejected += res.rejected;
  }
  return rejected;
}

const CINEMA_PROVIDER_IDS = Object.values(ProviderId).filter((id) => isCinemaSource(id));

function providerSqlClause(filter: ReconcileProviderFilter): { sql: string; params: string[] } {
  if (filter === 'all') return { sql: '', params: [] };
  const placeholders = CINEMA_PROVIDER_IDS.map(() => '?').join(', ');
  const op = filter === 'cinema' ? 'IN' : 'NOT IN';
  return { sql: ` AND provider ${op} (${placeholders})`, params: [...CINEMA_PROVIDER_IDS] };
}

export function listPendingDaysForFilter(
  handle: LocalDbHandle,
  today: string,
  filter: ReconcileProviderFilter,
  maxDay?: string,
): string[] {
  const maxClause = maxDay ? ' AND day <= ?' : '';
  const maxParams = maxDay ? [maxDay] : [];
  const providerFilter = providerSqlClause(filter);
  const rows = handle.sqlite
    .prepare(
      `SELECT DISTINCT day FROM local_raw
        WHERE day >= ?${maxClause} AND status IN ('raw', 'winner')${providerFilter.sql}
        ORDER BY day ASC`,
    )
    .all(today, ...maxParams, ...providerFilter.params) as Array<{ day: string }>;
  return rows.map((r) => r.day);
}

export function listPendingRejects(handle: LocalDbHandle, today: string): { rejects: VpsRejectInput[]; displacedIds: string[] } {
  const rows = handle.sqlite
    .prepare(
      `SELECT id, day, external_id, reason FROM local_raw
        WHERE day >= ? AND status IN ('duplicate', 'removed') AND pushed_hash IS NOT NULL
          AND ${NO_LIVE_OTHER_DAY_SQL}
        ORDER BY day ASC`,
    )
    .all(today) as unknown as DisplacedRow[];
  return {
    rejects: rows.map(toRejectInput),
    displacedIds: rows.map((r) => r.id),
  };
}

function countDeferredWinners(handle: LocalDbHandle, today: string): number {
  const row = handle.sqlite
    .prepare(`SELECT COUNT(*) AS n FROM local_raw WHERE day >= ? AND status IN ('raw', 'winner')`)
    .get(today) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

function parsePositiveIntArg(argv: string[], name: string, fallback: number): number {
  const raw = argValue(argv, name);
  if (raw === null) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`--${name} must be a positive integer, got "${raw}"`);
  }
  return parsed;
}

export function parseMaxPushArg(argv: string[]): number {
  return parsePositiveIntArg(argv, 'max-push', CONFIG.seed.defaultMaxPush);
}

export function parseMaxWriteUnitsArg(argv: string[]): number {
  return parsePositiveIntArg(argv, 'max-write-units', CONFIG.seed.defaultMaxWriteUnits);
}

export const EXPECTED_SEED_PROVIDERS =
  PROXY_SOURCES.length + DIRECT_SOURCES.length + DIRECT_PROVIDER_IDS.length;
export const MIN_CADENCE_PROVIDER_PCT = 75;
export const MIN_CADENCE_SCOPE_PCT = 80;

export type CadenceRunState = Pick<SeedRunState, 'day' | 'providersDone'> &
  Partial<Pick<SeedRunState, 'providersTotal' | 'scopesTotal' | 'scopesDone'>>;

function meetsCompletionPct(done: number, total: number | undefined, minPct: number): boolean {
  if (total === undefined || total <= 0) return true;
  return done * 100 >= total * minPct;
}

export function shouldAdvanceCadenceDay(
  markCadenceDay: string | undefined,
  state: CadenceRunState,
  today: string,
): markCadenceDay is string {
  if (!markCadenceDay || state.day !== today || state.providersDone <= 0) return false;
  const providerDenominator =
    state.providersTotal === undefined ? undefined : Math.max(state.providersTotal, EXPECTED_SEED_PROVIDERS);
  if (!meetsCompletionPct(state.providersDone, providerDenominator, MIN_CADENCE_PROVIDER_PCT)) return false;
  return meetsCompletionPct(state.scopesDone ?? 0, state.scopesTotal, MIN_CADENCE_SCOPE_PCT);
}

async function recordCappedReconcileSkip(
  handle: LocalDbHandle,
  base: string,
  token: string,
  today: string,
  utcDay: string,
  effectiveCap: number,
  effectiveWriteLimit: number,
  state: SeedRunState,
  markCadenceDay?: string,
): Promise<void> {
  const pushedToday = getReconcilePushedOnUtcDay(handle, utcDay);
  const writeUnitsToday = getReconcileWriteUnitsOnUtcDay(handle, utcDay);
  log(
    `daily reconcile cap reached (pushedToday=${pushedToday}/${effectiveCap} writeUnits=${writeUnitsToday}/${effectiveWriteLimit} on ${utcDay} UTC) — skip reconcile push`,
  );
  if (!shouldAdvanceCadenceDay(markCadenceDay, state, today)) return;
  await postSeedReport(base, token, state, [], markCadenceDay);
  setLocalMeta(handle.sqlite, 'last_seed_day', markCadenceDay);
}

interface DrainPassContext {
  handle: LocalDbHandle;
  env: Record<string, string>;
  batchId: string;
  blacklistRules: BlacklistRule[];
  venueSession: VenueSession;
  goingTdMap: Record<string, string> | undefined;
  pushBudget: number;
  writeBudget: WriteBudget;
  capped: boolean;
  reconciledDays: Set<string>;
  allPushes: PreparedPostPush[];
  allSignalUpdates: PreparedSignalUpdate[];
  seenSignalIds: Set<string>;
  unchanged: number;
}

function appendSingleSignalUpdate(
  entry: PreparedSignalUpdate,
  seenIds: Set<string>,
  target: PreparedSignalUpdate[],
): void {
  if (seenIds.has(entry.rawId)) return;
  seenIds.add(entry.rawId);
  target.push(entry);
}

function appendUniqueSignalUpdates(
  incoming: PreparedSignalUpdate[],
  seenIds: Set<string>,
  target: PreparedSignalUpdate[],
): void {
  for (const entry of incoming) appendSingleSignalUpdate(entry, seenIds, target);
}

function hasDrainCapacity(ctx: DrainPassContext): boolean {
  return ctx.allPushes.length < ctx.pushBudget && !ctx.capped && ctx.writeBudget.canConsume(D1_WRITE_WEIGHT.insert);
}

async function drainReconcilePass(
  ctx: DrainPassContext,
  filter: ReconcileProviderFilter,
  fromDay: string,
  maxDay?: string,
): Promise<void> {
  if (!hasDrainCapacity(ctx)) return;
  const days = listPendingDaysForFilter(ctx.handle, fromDay, filter, maxDay);
  let idx = 0;
  while (idx < days.length && hasDrainCapacity(ctx)) {
    const day = days[idx];
    const dayRes = await reconcileDayAndPreparePushes(ctx.handle, ctx.env, day, ctx.batchId, ctx.blacklistRules, ctx.venueSession, {
      maxPushes: ctx.pushBudget - ctx.allPushes.length,
      writeBudget: ctx.writeBudget,
      goingTdMap: ctx.goingTdMap,
      providerFilter: filter,
      skipReconcile: ctx.reconciledDays.has(day),
    });
    ctx.reconciledDays.add(day);
    ctx.allPushes.push(...dayRes.pushes);
    appendUniqueSignalUpdates(dayRes.signalUpdates, ctx.seenSignalIds, ctx.allSignalUpdates);
    ctx.unchanged += dayRes.unchanged;
    ctx.capped = ctx.capped || dayRes.capped;
    idx += 1;
  }
}

function recordCommittedWriteUnits(
  handle: LocalDbHandle,
  utcDay: string,
  budget: WriteBudget,
  units: number,
): void {
  budget.recordActual(units);
  recordReconcileWriteUnits(handle.sqlite, utcDay, units);
}

function sliceRejectsForBudget(
  pending: { rejects: VpsRejectInput[]; displacedIds: string[] },
  budget: WriteBudget,
): { rejects: VpsRejectInput[]; displacedIds: string[]; deferredCount: number } {
  const maxCount = budget.remainingFor(D1_WRITE_WEIGHT.reject);
  return {
    rejects: pending.rejects.slice(0, maxCount),
    displacedIds: pending.displacedIds.slice(0, maxCount),
    deferredCount: Math.max(0, pending.rejects.length - maxCount),
  };
}

async function pushBudgetedRejects(
  handle: LocalDbHandle,
  base: string,
  token: string,
  today: string,
  utcDay: string,
  budget: WriteBudget,
): Promise<{ rejected: number; deferredRejects: number }> {
  const pending = listPendingRejects(handle, today);
  const sliced = sliceRejectsForBudget(pending, budget);
  const rejected = await pushRejectsInBatches(handle, base, token, sliced.rejects, sliced.displacedIds, (units) =>
    recordCommittedWriteUnits(handle, utcDay, budget, units),
  );
  return { rejected, deferredRejects: sliced.deferredCount };
}

async function pushBudgetedSignals(
  handle: LocalDbHandle,
  base: string,
  token: string,
  today: string,
  utcDay: string,
  seenSignalIds: Set<string>,
  allSignalUpdates: PreparedSignalUpdate[],
  budget: WriteBudget,
): Promise<{ updated: number; total: number; deferredSignals: number }> {
  collectRemainingDoneSignalUpdates(handle, today, seenSignalIds, allSignalUpdates);
  const sliced = budget.sliceFor(allSignalUpdates, D1_WRITE_WEIGHT.signal);
  const totals = await pushSignalsInBatches(handle, base, token, sliced.allowed, (units) =>
    recordCommittedWriteUnits(handle, utcDay, budget, units),
  );
  return { updated: totals.updated, total: allSignalUpdates.length, deferredSignals: sliced.deferred.length };
}

async function runReconcileMode(
  handle: LocalDbHandle,
  env: Record<string, string>,
  stateDir: string,
  base: string,
  token: string,
  today: string,
  maxPush: number,
  maxWriteUnits: number,
  utcDay: string,
  ignoreDailyCap: boolean,
  state: SeedRunState,
  markCadenceDay?: string,
): Promise<void> {
  const cadenceDayToMark = shouldAdvanceCadenceDay(markCadenceDay, state, today) ? markCadenceDay : undefined;
  if (markCadenceDay && !cadenceDayToMark) {
    log(
      `withholding cadence advance for ${today}: providersDone=${state.providersDone}/${state.providersTotal} scopesDone=${state.scopesDone}/${state.scopesTotal}`,
    );
  }
  const effectiveCap = ignoreDailyCap ? maxPush : effectiveDailyReconcileCap(handle, maxPush, utcDay);
  const pushBudget = ignoreDailyCap ? maxPush : remainingDailyReconcileBudget(handle, maxPush, utcDay);
  const startWriteUnits = ignoreDailyCap ? 0 : getReconcileWriteUnitsOnUtcDay(handle, utcDay);
  const planningBudget = createWriteBudget(maxWriteUnits, startWriteUnits);
  const commitBudget = createWriteBudget(maxWriteUnits, startWriteUnits);
  const effectiveWriteLimit = commitBudget.limitUnits;
  if (!ignoreDailyCap && (pushBudget <= 0 || commitBudget.remainingUnits <= 0)) {
    await recordCappedReconcileSkip(
      handle,
      base,
      token,
      today,
      utcDay,
      effectiveCap,
      effectiveWriteLimit,
      state,
      cadenceDayToMark,
    );
    return;
  }

  configureNominatimPace(NOMINATIM_VPS_PACE_MS);
  const blacklistRules = await fetchActiveBlacklist(base, token);
  const venueSession = new VenueSession(handle.d1);
  const goingTdMap = readGoingTdMap(stateDir);
  const ctx: DrainPassContext = {
    handle,
    env,
    batchId: state.batchId,
    blacklistRules,
    venueSession,
    goingTdMap,
    pushBudget,
    writeBudget: planningBudget,
    capped: false,
    reconciledDays: new Set<string>(),
    allPushes: [],
    allSignalUpdates: [],
    seenSignalIds: new Set<string>(),
    unchanged: 0,
  };
  // Keep today..today+2 complete before prioritizing +365d non-cinema over distant cinema screenings.
  await drainReconcilePass(ctx, 'all', today, addDaysWarsaw(today, 2));
  const afterNearDay = addDaysWarsaw(today, 3);
  await drainReconcilePass(ctx, 'non-cinema', afterNearDay);
  await drainReconcilePass(ctx, 'cinema', afterNearDay);

  const pushTotals = await pushPushesInBatches(handle, base, token, ctx.allPushes, utcDay, effectiveCap, commitBudget);
  if (ctx.allPushes.length === 0 && !ignoreDailyCap) {
    recordReconcileWriteUnits(handle.sqlite, utcDay, 0);
    recordReconcilePushCount(handle.sqlite, utcDay, 0, effectiveCap);
  }
  const rejectRes = await pushBudgetedRejects(handle, base, token, today, utcDay, commitBudget);
  const signalRes = await pushBudgetedSignals(
    handle,
    base,
    token,
    today,
    utcDay,
    ctx.seenSignalIds,
    ctx.allSignalUpdates,
    commitBudget,
  );
  const deferred = countDeferredWinners(handle, today);
  const failures = await loadBatchFailures(handle, state.batchId);
  await postSeedReport(base, token, state, failures, cadenceDayToMark);
  if (cadenceDayToMark) setLocalMeta(handle.sqlite, 'last_seed_day', cadenceDayToMark);
  const pushedToday = getReconcilePushedOnUtcDay(handle, utcDay);
  const writeUnitsToday = getReconcileWriteUnitsOnUtcDay(handle, utcDay);
  log(
    `reconcile done: inserted=${pushTotals.inserted} updated=${pushTotals.updated} unchanged=${ctx.unchanged} signals=${signalRes.updated}/${signalRes.total} rejected=${rejectRes.rejected} deferred=${deferred} deferredRejects=${rejectRes.deferredRejects} deferredSignals=${signalRes.deferredSignals} pushedToday=${pushedToday}/${effectiveCap} writeUnits=${writeUnitsToday}/${effectiveWriteLimit} failures=${failures.length}`,
  );
}

function parseMode(argv: string[]): SeedMode {
  const raw = argValue(argv, 'mode');
  if (raw === 'proxy' || raw === 'direct' || raw === 'reconcile') return raw;
  throw new Error(
    'usage: seed-job.mjs --mode=proxy|direct|reconcile [--force] [--day=YYYY-MM-DD] [--max-push=8000] [--max-write-units=60000] [--ignore-daily-cap]',
  );
}

function safeRealpath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

export function isMainModule(metaUrl: string, argv1 = process.argv[1]): boolean {
  if (!argv1) return false;
  return safeRealpath(argv1) === safeRealpath(fileURLToPath(metaUrl));
}

export interface RunModeOptions {
  mode: SeedMode;
  env: Record<string, string>;
  base: string;
  token: string;
  adminSecret: string;
  stateDir: string;
  force: boolean;
  today: string;
  providerFilter: string | null;
  maxPush: number;
  maxWriteUnits?: number;
  utcDay?: string;
  ignoreDailyCap?: boolean;
}

interface CadenceDecision {
  run: boolean;
  deferredOnly: boolean;
  markCadenceDay?: string;
}

async function resolveCadenceDecision(handle: LocalDbHandle, opts: RunModeOptions): Promise<CadenceDecision> {
  if (opts.force) return { run: true, deferredOnly: false, markCadenceDay: opts.today };
  const isDue = await isSeedDayDue(handle, opts.base, opts.adminSecret, opts.today);
  if (isDue) return { run: true, deferredOnly: false, markCadenceDay: opts.today };
  if (opts.mode === 'reconcile' && hasDeferredReconcileWork(handle, opts.today)) {
    return { run: true, deferredOnly: true, markCadenceDay: undefined };
  }
  return { run: false, deferredOnly: false, markCadenceDay: undefined };
}

export async function runModeWithHandle(handle: LocalDbHandle, opts: RunModeOptions): Promise<void> {
  const cadence = await resolveCadenceDecision(handle, opts);
  if (!cadence.run) {
    log(`not a seed day (${opts.today}) — skip --mode=${opts.mode}`);
    return;
  }
  if (cadence.deferredOnly) {
    log(`non-seed day (${opts.today}) — draining deferred reconcile work`);
  }
  const state = loadRunState(handle, opts.today, opts.force);
  if (opts.mode === 'proxy') await runProxyMode(handle, opts.stateDir, opts.today, opts.providerFilter, state);
  if (opts.mode === 'direct') await runDirectMode(handle, opts.env, opts.stateDir, opts.today, opts.providerFilter, state);
  if (opts.mode === 'reconcile') {
    await runReconcileMode(
      handle,
      opts.env,
      opts.stateDir,
      opts.base,
      opts.token,
      opts.today,
      opts.maxPush,
      opts.maxWriteUnits ?? CONFIG.seed.defaultMaxWriteUnits,
      opts.utcDay ?? utcDayOf(),
      opts.ignoreDailyCap === true,
      state,
      cadence.markCadenceDay,
    );
  }
  saveRunState(handle, state);
}

async function reportFatalSeedJobError(
  env: Record<string, string>,
  mode: SeedMode,
  today: string,
  err: unknown,
): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await snitchReport(
    { SNITCH_URL: env.SNITCH_URL, SNITCH_TOKEN: env.SNITCH_TOKEN },
    'panperyskop/seed/vps-job',
    'failed',
    {
      notify: 'on-error',
      message: `VPS seed-job --mode=${mode} crashed on ${today}: ${message}`,
      data: { mode, day: today, error: message },
    },
  );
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
  const ignoreDailyCap = argv.includes('--ignore-daily-cap');
  const today = argValue(argv, 'day') || todayWarsaw();
  const providerFilter = argValue(argv, 'provider');
  const maxPush = parseMaxPushArg(argv);
  const maxWriteUnits = parseMaxWriteUnitsArg(argv);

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
      maxPush,
      maxWriteUnits,
      utcDay: utcDayOf(),
      ignoreDailyCap,
    });
  } catch (err) {
    await reportFatalSeedJobError(env, mode, today, err);
    throw err;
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
