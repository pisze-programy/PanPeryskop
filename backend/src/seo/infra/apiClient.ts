import { API_HOSTNAME } from '../../config/seo';
import {
  v2SeoSummaryPath,
  type HolidayManifestResponse,
  type HolidayV2Manifest,
  type HolidayV2SeoSummary,
} from '../../config/holidays';
import { addDaysWarsaw, todayWarsaw } from '../../seed/core/dates';
import { buildCatalogue } from '../../travel/catalogue';
import type { CityView } from '../../travel/cities';
import type { TravelEventRow } from '../../travel/reachability';
import type {
  HolidayOriginSnapshot,
  LiveSiteData,
  LocalHighlightsSnapshot,
  LocalSearchSnapshot,
} from '../domain/types';

import {
  DEFAULT_MAX_SUMMARY_AGE_MS,
  isDisabledV2Manifest,
  isSafeRelativeSummaryPath,
  isValidV2Manifest,
  validateV2SeoSummary,
} from './holidayV2Validation';

export { DEFAULT_MAX_SUMMARY_AGE_MS, isSafeRelativeSummaryPath };

export const DEFAULT_API_BASE = `https://${API_HOSTNAME}`;
export const DEFAULT_HOLIDAYS_CDN_BASE = 'https://holidays-cdn.panperyskop.app';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CONCURRENCY = 4;
const EVENTS_PAGE_LIMIT = 500;
const MAX_EVENT_PAGES = 20;
const EVENTS_WINDOW_DAYS = 365;

export interface LoadSiteDataOptions {
  apiBase?: string;
  holidaysCdnBase?: string;
  offline?: boolean;
  timeoutMs?: number;
  concurrency?: number;
  today?: string;
  nowMs?: number;
  maxSummaryAgeMs?: number;
  fetchImpl?: typeof fetch;
}

export interface FetchHolidayV2SummaryOptions {
  cdnBase?: string;
  timeoutMs?: number;
  nowMs?: number;
  maxAgeMs?: number;
  fetchImpl?: typeof fetch;
  warnings?: string[];
}

export type HolidayV2SeoFetchResult =
  | { status: 'ok'; summary: HolidayV2SeoSummary }
  | { status: 'disabled'; disabledMessage: string | null }
  | { status: 'unavailable' };

interface UrlFetchContext {
  timeoutMs: number;
  fetchImpl: typeof fetch;
  warnings: string[];
}

interface FetchContext extends UrlFetchContext {
  apiBase: string;
  holidaysCdnBase: string;
  concurrency: number;
  nowMs: number;
  maxSummaryAgeMs: number;
}

interface HolidaysFetchResult {
  manifest: HolidayManifestResponse | null;
  byOrigin: Record<string, HolidayOriginSnapshot>;
  summary: HolidayV2SeoSummary | null;
  disabled: boolean;
  disabledMessage: string | null;
}

interface TravelCitiesPayload {
  cities?: CityView[];
}

interface TravelEventsPayload {
  events?: TravelEventRow[];
  next_cursor?: string | null;
  has_more?: boolean;
}

export function resolveHolidaysCdnBase(explicitBase?: string): string {
  const raw = explicitBase !== undefined ? explicitBase : process.env.HOLIDAYS_CDN_BASE_URL;
  const candidate = raw !== undefined ? raw.trim() : DEFAULT_HOLIDAYS_CDN_BASE;
  return candidate.replace(/\/+$/, '');
}

function emptySiteData(generatedAt: string, mode: 'live' | 'offline'): LiveSiteData {
  return {
    generatedAt,
    mode,
    holidaysManifest: null,
    holidaysByOrigin: {},
    holidaySummary: null,
    holidaysDisabled: false,
    holidaysDisabledMessage: null,
    travelCities: [],
    travelEvents: [],
    localHighlightsByCity: {},
    localSearchByCity: {},
    fetchWarnings: [],
  };
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function safeFetchUrl(ctx: UrlFetchContext, url: string, label: string): Promise<Response | null> {
  try {
    return await ctx.fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(ctx.timeoutMs),
    });
  } catch (error) {
    ctx.warnings.push(`GET ${label} failed: ${formatError(error)}`);
    return null;
  }
}

async function safeParseJson<T>(response: Response, ctx: UrlFetchContext, label: string): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    ctx.warnings.push(`GET ${label} failed: ${formatError(error)}`);
    return null;
  }
}

async function fetchJsonUrl<T>(ctx: UrlFetchContext, url: string, label: string): Promise<T | null> {
  const response = await safeFetchUrl(ctx, url, label);
  if (!response) return null;
  if (!response.ok) {
    ctx.warnings.push(`GET ${label} returned HTTP ${response.status}`);
    return null;
  }
  return safeParseJson<T>(response, ctx, label);
}

async function fetchJson<T>(ctx: FetchContext, path: string): Promise<T | null> {
  return fetchJsonUrl<T>(ctx, `${ctx.apiBase}${path}`, path);
}

function resolveV2SummaryPath(manifest: HolidayV2Manifest): string {
  if (typeof manifest.seoSummaryPath === 'string' && isSafeRelativeSummaryPath(manifest.seoSummaryPath)) {
    const trimmed = manifest.seoSummaryPath.trim();
    return trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  }
  return v2SeoSummaryPath(manifest.gen);
}

function normalizeDisabledMessage(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function fetchHolidayV2SeoSummaryResult(
  options: FetchHolidayV2SummaryOptions = {},
): Promise<HolidayV2SeoFetchResult> {
  const cdnBase = resolveHolidaysCdnBase(options.cdnBase);
  if (!cdnBase) return { status: 'unavailable' };
  const ctx: UrlFetchContext = {
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl ?? fetch,
    warnings: options.warnings ?? [],
  };
  const manifestUrl = `${cdnBase}/manifest.json`;
  const manifest = await fetchJsonUrl<unknown>(ctx, manifestUrl, manifestUrl);
  if (manifest === null) return { status: 'unavailable' };
  if (isDisabledV2Manifest(manifest)) {
    ctx.warnings.push(`Holidays v2 CDN disabled at ${manifestUrl}`);
    return { status: 'disabled', disabledMessage: normalizeDisabledMessage(manifest.disabledMessage) };
  }
  if (!isValidV2Manifest(manifest)) {
    ctx.warnings.push(`Invalid holidays v2 manifest payload at ${manifestUrl}`);
    return { status: 'unavailable' };
  }
  const summaryUrl = `${cdnBase}/${resolveV2SummaryPath(manifest)}`;
  const rawSummary = await fetchJsonUrl<unknown>(ctx, summaryUrl, summaryUrl);
  if (rawSummary === null) return { status: 'unavailable' };
  const validation = validateV2SeoSummary(
    rawSummary,
    manifest.gen,
    options.nowMs ?? Date.now(),
    options.maxAgeMs ?? DEFAULT_MAX_SUMMARY_AGE_MS,
  );
  if (!validation.ok) {
    ctx.warnings.push(`Invalid holidays v2 summary payload at ${summaryUrl} (${validation.reason})`);
    return { status: 'unavailable' };
  }
  return { status: 'ok', summary: validation.summary };
}

export async function fetchHolidayV2SeoSummary(
  options: FetchHolidayV2SummaryOptions = {},
): Promise<HolidayV2SeoSummary | null> {
  const result = await fetchHolidayV2SeoSummaryResult(options);
  return result.status === 'ok' ? result.summary : null;
}

async function runWorker<T, R>(
  items: readonly T[],
  state: { nextIndex: number },
  results: R[],
  worker: (item: T) => Promise<R>,
): Promise<void> {
  while (state.nextIndex < items.length) {
    const index = state.nextIndex;
    state.nextIndex++;
    results[index] = await worker(items[index]);
  }
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const state = { nextIndex: 0 };
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: workerCount }, () => runWorker(items, state, results, worker));
  await Promise.all(workers);
  return results;
}

function storeOriginSnapshot(
  entry: { code: string; snap: HolidayOriginSnapshot | null },
  byOrigin: Record<string, HolidayOriginSnapshot>,
): void {
  if (entry.snap && Array.isArray(entry.snap.offers)) byOrigin[entry.code] = entry.snap;
}

function indexOriginSnapshots(
  snapshots: ReadonlyArray<{ code: string; snap: HolidayOriginSnapshot | null }>,
): Record<string, HolidayOriginSnapshot> {
  const byOrigin: Record<string, HolidayOriginSnapshot> = {};
  snapshots.forEach((entry) => storeOriginSnapshot(entry, byOrigin));
  return byOrigin;
}

async function fetchLegacyV1HolidaysData(ctx: FetchContext): Promise<HolidaysFetchResult> {
  const manifest = await fetchJson<HolidayManifestResponse>(ctx, '/holidays/manifest');
  if (!manifest || !Array.isArray(manifest.origins)) {
    return { manifest, byOrigin: {}, summary: null, disabled: false, disabledMessage: null };
  }
  if (!manifest.enabled) {
    return {
      manifest,
      byOrigin: {},
      summary: null,
      disabled: true,
      disabledMessage: normalizeDisabledMessage(manifest.disabledMessage),
    };
  }
  const snapshots = await mapConcurrent(manifest.origins, ctx.concurrency, async (origin) => {
    const genQuery = origin.gen ? `?gen=${encodeURIComponent(origin.gen)}` : '';
    const snap = await fetchJson<HolidayOriginSnapshot>(
      ctx,
      `/holidays/origins/${encodeURIComponent(origin.code)}${genQuery}`,
    );
    return { code: origin.code, snap };
  });
  return {
    manifest,
    byOrigin: indexOriginSnapshots(snapshots),
    summary: null,
    disabled: false,
    disabledMessage: null,
  };
}

async function fetchHolidaysData(ctx: FetchContext): Promise<HolidaysFetchResult> {
  const result = await fetchHolidayV2SeoSummaryResult({
    cdnBase: ctx.holidaysCdnBase,
    timeoutMs: ctx.timeoutMs,
    nowMs: ctx.nowMs,
    maxAgeMs: ctx.maxSummaryAgeMs,
    fetchImpl: ctx.fetchImpl,
    warnings: ctx.warnings,
  });
  if (result.status === 'ok') {
    return { manifest: null, byOrigin: {}, summary: result.summary, disabled: false, disabledMessage: null };
  }
  if (result.status === 'disabled') {
    return {
      manifest: null,
      byOrigin: {},
      summary: null,
      disabled: true,
      disabledMessage: result.disabledMessage,
    };
  }
  return fetchLegacyV1HolidaysData(ctx);
}

async function fetchTravelCities(ctx: FetchContext, today: string): Promise<CityView[]> {
  const payload = await fetchJson<TravelCitiesPayload>(ctx, `/travel/cities?day=${encodeURIComponent(today)}`);
  return Array.isArray(payload?.cities) ? payload.cities : [];
}

async function fetchTravelEventsPage(
  ctx: FetchContext,
  fromDay: string,
  toDay: string,
  cursor: string | null,
): Promise<TravelEventsPayload | null> {
  const cursorPart = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const path = `/travel/events?from=${encodeURIComponent(fromDay)}&to=${encodeURIComponent(toDay)}&limit=${EVENTS_PAGE_LIMIT}${cursorPart}`;
  return fetchJson<TravelEventsPayload>(ctx, path);
}

async function collectTravelEventPages(
  ctx: FetchContext,
  fromDay: string,
  toDay: string,
  cursor: string | null,
  remainingPages: number,
  acc: TravelEventRow[],
): Promise<TravelEventRow[]> {
  if (remainingPages <= 0) return acc;
  const payload = await fetchTravelEventsPage(ctx, fromDay, toDay, cursor);
  if (!payload || !Array.isArray(payload.events)) return acc;
  acc.push(...payload.events);
  if (!payload.has_more || !payload.next_cursor) return acc;
  if (remainingPages === 1) {
    ctx.warnings.push(`GET /travel/events hit pagination cap (${MAX_EVENT_PAGES} pages)`);
    return acc;
  }
  return collectTravelEventPages(ctx, fromDay, toDay, payload.next_cursor, remainingPages - 1, acc);
}

async function fetchTravelEvents(ctx: FetchContext, today: string): Promise<TravelEventRow[]> {
  const toDay = addDaysWarsaw(today, EVENTS_WINDOW_DAYS);
  return collectTravelEventPages(ctx, today, toDay, null, MAX_EVENT_PAGES, []);
}

interface CityLocalTask {
  cityId: string;
  kind: 'highlights' | 'search';
}

function buildLocalCityTasks(generatedAt: string): CityLocalTask[] {
  const cities = buildCatalogue(generatedAt).cities;
  return cities.flatMap((city) => [
    { cityId: city.id, kind: 'highlights' as const },
    { cityId: city.id, kind: 'search' as const },
  ]);
}

async function fetchLocalCityTask(
  ctx: FetchContext,
  task: CityLocalTask,
): Promise<{ task: CityLocalTask; payload: LocalHighlightsSnapshot | LocalSearchSnapshot | null }> {
  const endpoint = task.kind === 'highlights' ? '/stories/highlights' : '/stories/search-index';
  const payload = await fetchJson<LocalHighlightsSnapshot | LocalSearchSnapshot>(
    ctx,
    `${endpoint}?city=${encodeURIComponent(task.cityId)}`,
  );
  return { task, payload };
}

function storeLocalTaskResult(
  result: { task: CityLocalTask; payload: LocalHighlightsSnapshot | LocalSearchSnapshot | null },
  highlights: Record<string, LocalHighlightsSnapshot>,
  search: Record<string, LocalSearchSnapshot>,
): void {
  if (!result.payload) return;
  if (result.task.kind === 'highlights') {
    highlights[result.task.cityId] = result.payload as LocalHighlightsSnapshot;
    return;
  }
  search[result.task.cityId] = result.payload as LocalSearchSnapshot;
}

async function fetchLocalCitySnapshots(
  ctx: FetchContext,
  generatedAt: string,
): Promise<{
  highlights: Record<string, LocalHighlightsSnapshot>;
  search: Record<string, LocalSearchSnapshot>;
}> {
  const tasks = buildLocalCityTasks(generatedAt);
  const results = await mapConcurrent(tasks, ctx.concurrency, (task) => fetchLocalCityTask(ctx, task));
  const highlights: Record<string, LocalHighlightsSnapshot> = {};
  const search: Record<string, LocalSearchSnapshot> = {};
  for (const result of results) {
    storeLocalTaskResult(result, highlights, search);
  }
  return { highlights, search };
}

function parseTodayEndMs(today: string | undefined): number | null {
  if (!today) return null;
  const parsed = Date.parse(`${today}T23:59:59.999Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveReferenceNowMs(options: LoadSiteDataOptions): number {
  if (options.nowMs !== undefined) return options.nowMs;
  return parseTodayEndMs(options.today) ?? Date.now();
}

export async function loadSiteData(options: LoadSiteDataOptions = {}): Promise<LiveSiteData> {
  const generatedAt = new Date().toISOString();
  if (options.offline) return emptySiteData(generatedAt, 'offline');
  const today = options.today ?? todayWarsaw();
  const ctx: FetchContext = {
    apiBase: (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, ''),
    holidaysCdnBase: resolveHolidaysCdnBase(options.holidaysCdnBase),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    concurrency: options.concurrency ?? DEFAULT_CONCURRENCY,
    nowMs: resolveReferenceNowMs(options),
    maxSummaryAgeMs: options.maxSummaryAgeMs ?? DEFAULT_MAX_SUMMARY_AGE_MS,
    fetchImpl: options.fetchImpl ?? fetch,
    warnings: [],
  };
  const [holidays, travelCities, travelEvents, local] = await Promise.all([
    fetchHolidaysData(ctx),
    fetchTravelCities(ctx, today),
    fetchTravelEvents(ctx, today),
    fetchLocalCitySnapshots(ctx, generatedAt),
  ]);
  return {
    generatedAt,
    mode: 'live',
    holidaysManifest: holidays.manifest,
    holidaysByOrigin: holidays.byOrigin,
    holidaySummary: holidays.summary,
    holidaysDisabled: holidays.disabled,
    holidaysDisabledMessage: holidays.disabledMessage,
    travelCities,
    travelEvents,
    localHighlightsByCity: local.highlights,
    localSearchByCity: local.search,
    fetchWarnings: ctx.warnings,
  };
}
