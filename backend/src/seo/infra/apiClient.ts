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
  fetchImpl?: typeof fetch;
}

export interface FetchHolidayV2SummaryOptions {
  cdnBase?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  warnings?: string[];
}

interface UrlFetchContext {
  timeoutMs: number;
  fetchImpl: typeof fetch;
  warnings: string[];
}

interface FetchContext extends UrlFetchContext {
  apiBase: string;
  holidaysCdnBase: string;
  concurrency: number;
}

interface HolidaysFetchResult {
  manifest: HolidayManifestResponse | null;
  byOrigin: Record<string, HolidayOriginSnapshot>;
  summary: HolidayV2SeoSummary | null;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeRelativeSummaryPath(path: string): boolean {
  const normalized = path.trim().replace(/^\/+/, '');
  if (!normalized.startsWith('v2/seo/')) return false;
  if (normalized.includes('..') || normalized.includes('://')) return false;
  return normalized.endsWith('.json');
}

function resolveV2SummaryPath(manifest: HolidayV2Manifest): string {
  if (typeof manifest.seoSummaryPath === 'string' && isSafeRelativeSummaryPath(manifest.seoSummaryPath)) {
    return manifest.seoSummaryPath.trim().replace(/^\/+/, '');
  }
  return v2SeoSummaryPath(manifest.gen);
}

function isValidV2Manifest(value: unknown): value is HolidayV2Manifest {
  if (!isRecord(value)) return false;
  if (value.v !== 2 || typeof value.enabled !== 'boolean') return false;
  return typeof value.gen === 'string' && value.gen.trim().length > 0;
}

function isValidSeoSlice(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.offerCount !== 'number' || !Number.isFinite(value.offerCount)) return false;
  return Array.isArray(value.months) && Array.isArray(value.topOffers);
}

function isValidV2SeoSummary(value: unknown): value is HolidayV2SeoSummary {
  if (!isRecord(value)) return false;
  if (value.v !== 2) return false;
  if (typeof value.totalOffers !== 'number' || !Number.isFinite(value.totalOffers)) return false;
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) return false;
  if (!Array.isArray(value.activeSources)) return false;
  if (!isValidSeoSlice(value.overall)) return false;
  return isRecord(value.byOrigin) && isRecord(value.byCountry) && isRecord(value.byTheme);
}

export async function fetchHolidayV2SeoSummary(
  options: FetchHolidayV2SummaryOptions = {},
): Promise<HolidayV2SeoSummary | null> {
  const cdnBase = resolveHolidaysCdnBase(options.cdnBase);
  if (!cdnBase) return null;
  const ctx: UrlFetchContext = {
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl ?? fetch,
    warnings: options.warnings ?? [],
  };
  const manifestUrl = `${cdnBase}/manifest.json`;
  const manifest = await fetchJsonUrl<unknown>(ctx, manifestUrl, manifestUrl);
  if (manifest === null) return null;
  if (!isValidV2Manifest(manifest)) {
    ctx.warnings.push(`Invalid holidays v2 manifest payload at ${manifestUrl}`);
    return null;
  }
  if (!manifest.enabled) {
    ctx.warnings.push(`Holidays v2 CDN disabled at ${manifestUrl}`);
    return null;
  }
  const summaryUrl = `${cdnBase}/${resolveV2SummaryPath(manifest)}`;
  const summary = await fetchJsonUrl<unknown>(ctx, summaryUrl, summaryUrl);
  if (summary === null) return null;
  if (!isValidV2SeoSummary(summary)) {
    ctx.warnings.push(`Invalid holidays v2 summary payload at ${summaryUrl}`);
    return null;
  }
  return summary;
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
  if (!manifest || !manifest.enabled || !Array.isArray(manifest.origins)) {
    return { manifest, byOrigin: {}, summary: null };
  }
  const snapshots = await mapConcurrent(manifest.origins, ctx.concurrency, async (origin) => {
    const genQuery = origin.gen ? `?gen=${encodeURIComponent(origin.gen)}` : '';
    const snap = await fetchJson<HolidayOriginSnapshot>(
      ctx,
      `/holidays/origins/${encodeURIComponent(origin.code)}${genQuery}`,
    );
    return { code: origin.code, snap };
  });
  return { manifest, byOrigin: indexOriginSnapshots(snapshots), summary: null };
}

async function fetchHolidaysData(ctx: FetchContext): Promise<HolidaysFetchResult> {
  const summary = await fetchHolidayV2SeoSummary({
    cdnBase: ctx.holidaysCdnBase,
    timeoutMs: ctx.timeoutMs,
    fetchImpl: ctx.fetchImpl,
    warnings: ctx.warnings,
  });
  if (summary) return { manifest: null, byOrigin: {}, summary };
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

export async function loadSiteData(options: LoadSiteDataOptions = {}): Promise<LiveSiteData> {
  const generatedAt = new Date().toISOString();
  if (options.offline) return emptySiteData(generatedAt, 'offline');
  const today = options.today ?? todayWarsaw();
  const ctx: FetchContext = {
    apiBase: (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, ''),
    holidaysCdnBase: resolveHolidaysCdnBase(options.holidaysCdnBase),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    concurrency: options.concurrency ?? DEFAULT_CONCURRENCY,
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
    travelCities,
    travelEvents,
    localHighlightsByCity: local.highlights,
    localSearchByCity: local.search,
    fetchWarnings: ctx.warnings,
  };
}
