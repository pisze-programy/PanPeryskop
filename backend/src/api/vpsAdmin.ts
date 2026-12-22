import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import {
  MAX_EXTERNAL_ID_LEN,
  POST_TYPE_PHOTO,
  STATUS_APPROVED,
  STATUS_PENDING,
  STATUS_REJECTED,
} from '../core/models';
import { CONFIG } from '../config/index';
import { addDaysWarsaw, todayWarsaw } from '../seed/core/dates';
import { snitchReport } from '../seed/alert';
import { getOrCreateSeedUser } from '../seed/pipeline/queue/state';
import { ORIGIN_PAGES, type OriginPage } from '../travel/webpage';
import { pageKey, putOriginJson, TEMPLATE_VERSION } from '../travel/content';
import { prepareSavePostStmt } from './posts';
import { clearStoriesCache } from './stories';
import { clearEventSummaryCache } from '../admin/queries/events';
import { invalidateBlacklistCandidateCache } from '../admin/dashboard/api/blacklist';
import { extractBearerToken, hasBearerSecret, tokenMatches } from '../core/bearerAuth';

export const vpsAdminRoutes = new Hono<{ Bindings: Env }>();

export const CONTENT_UPLOAD_MAX_PAGES = 15;
export const VIATOR_DEST_MAX_ITEMS = 500;
export const VPS_POSTS_UPSERT_MAX = 40;
export const VPS_POSTS_SIGNALS_MAX = 80;
export const VPS_REPORT_MAX_FAILURES = 50;

const VIATOR_BATCH_CAP = 90;
const PAGE_TTL_MS = 24 * 3_600_000;
const CONTENT_EVENTS_LIMIT = 5000;
const MAX_EVENTS_WINDOW_MS = 370 * 86_400_000;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ORIGIN_ID_RE = /^[a-z0-9_-]{1,64}$/i;
const VALID_BATCH_STATUSES = new Set(['created', 'fetching', 'fetch_done', 'ingesting', 'done', 'failed']);
const VALID_RUN_TYPES = new Set(['cron', 'manual']);

interface AuthContext {
  env: Env;
  req: { header: (name: string) => string | undefined };
}

interface ContentPageRow {
  origin_id: string;
  slug: string;
  generated_at: number;
  updated_at: number;
  template_version: number;
}

interface ContentDocRow {
  slug: string;
  kind: string;
  hash: string;
}

interface UploadPageInput {
  slug: string;
  originId: string;
  kind: string;
  html: string;
  hash: string;
  bytes: number;
}

interface ViatorDestinationInput {
  destination_id: number;
  name: string;
  type: string;
  parent_id: number | null;
  iata_codes: string | null;
  lat: number | null;
  lng: number | null;
  currency: string | null;
  time_zone: string | null;
}

export interface VpsPostPayload {
  externalId: string;
  type?: string;
  lat: number;
  lng: number;
  description: string;
  createdAt: number;
  isSponsored?: boolean;
  linkUrl: string | null;
  isSoldOut?: boolean;
  showtimes?: string | null;
  showtimeBooking?: string | null;
  tags?: string | null;
  status?: string;
  partnerId?: string | null;
  partnerName?: string | null;
  price?: number | null;
  sourceUrl?: string | null;
  externalMediaUrl?: string | null;
  externalThumbUrl?: string | null;
  mediaKey?: string | null;
  thumbKey?: string | null;
  meta?: string | null;
  rankScore?: number;
  signalFlags?: number;
  sourcesCount?: number;
  firstSeenAt?: number | null;
}

export interface SignalUpdateItem {
  id?: string;
  externalId?: string;
  rankScore: number;
  signalFlags: number;
  sourcesCount: number;
  firstSeenAt?: number | null;
}

export interface VpsRejectInput {
  externalId: string;
  reason: string;
  day?: string;
}

export interface FailureInput {
  id?: string;
  day: string;
  provider: string;
  externalId: string;
  title?: string | null;
  reason: string;
  snapshot?: string | Record<string, unknown>;
}

interface ExistingPostRow {
  id: string;
  external_id: string;
  media_key: string | null;
  thumb_key: string | null;
}

async function hasAdminAuth(c: AuthContext): Promise<boolean> {
  return hasBearerSecret(c.req.header('Authorization'), c.env.ADMIN_SECRET);
}

async function hasSeedAuth(c: AuthContext): Promise<boolean> {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) return false;
  if (await tokenMatches(token, c.env.SEED_VPS_TOKEN)) return true;
  return tokenMatches(token, c.env.ADMIN_SECRET);
}

function parseAllStrict<T>(raw: unknown, parseOne: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw)) return null;
  const parsed = raw.map(parseOne);
  if (parsed.some((item) => item === null)) return null;
  return parsed as T[];
}

function isStaleOrigin(row: ContentPageRow | undefined, nowMs: number): boolean {
  if (!row) return true;
  if (Number(row.template_version ?? 0) !== TEMPLATE_VERSION) return true;
  return nowMs - row.updated_at >= PAGE_TTL_MS;
}

function pickNextStaleOrigin(rows: ContentPageRow[], nowMs: number): OriginPage | null {
  const byId = new Map(rows.map((r) => [r.origin_id, r]));
  const stale = ORIGIN_PAGES.filter((o) => isStaleOrigin(byId.get(o.id), nowMs));
  stale.sort((a, b) => (byId.get(a.id)?.updated_at ?? 0) - (byId.get(b.id)?.updated_at ?? 0));
  return stale[0] ?? null;
}

async function loadOriginDocMetadata(db: D1Database, originId: string): Promise<{
  hashes: Record<string, string>;
  indexHash: string | null;
  destinations: string[];
}> {
  const [docsRes, indexRow] = await Promise.all([
    db.prepare('SELECT slug, kind, hash FROM content_docs WHERE origin_id = ?').bind(originId).all<ContentDocRow>(),
    db.prepare("SELECT hash FROM content_docs WHERE slug = 'tanie-loty'").first<{ hash: string | null }>(),
  ]);
  const rows = docsRes.results ?? [];
  const hashes = Object.fromEntries(rows.map((row) => [row.slug, row.hash ?? '']));
  const destinations = rows.filter((row) => row.kind === 'destination').map((row) => row.slug).sort();
  return { hashes, indexHash: indexRow?.hash ?? null, destinations };
}

function normalizePageRow(row: ContentPageRow | null): ContentPageRow | null {
  if (!row) return null;
  return {
    origin_id: row.origin_id,
    slug: row.slug,
    generated_at: Number(row.generated_at),
    updated_at: Number(row.updated_at),
    template_version: Number(row.template_version ?? 0),
  };
}

async function probeMediaBucket(media: R2Bucket): Promise<void> {
  if (typeof media.head === 'function') {
    await media.head('plan/_probe');
    return;
  }
  await media.get('plan/_probe');
}

async function isR2Available(media: R2Bucket | undefined): Promise<boolean> {
  if (!media) return false;
  try {
    await probeMediaBucket(media);
    return true;
  } catch {
    return false;
  }
}

function emptyContentState(r2Available: boolean): Record<string, unknown> {
  return {
    originId: null,
    r2Available,
    state: null,
    hashes: {},
    indexHash: null,
    destinations: [],
    templateVersion: TEMPLATE_VERSION,
  };
}

async function readSpecificOriginState(db: D1Database, originId: string): Promise<Record<string, unknown>> {
  const [stateRow, meta] = await Promise.all([
    db
      .prepare('SELECT origin_id, slug, generated_at, updated_at, template_version FROM content_pages WHERE origin_id = ?')
      .bind(originId)
      .first<ContentPageRow>(),
    loadOriginDocMetadata(db, originId),
  ]);
  return {
    originId,
    r2Available: true,
    state: normalizePageRow(stateRow),
    hashes: meta.hashes,
    indexHash: meta.indexHash,
    destinations: meta.destinations,
    templateVersion: TEMPLATE_VERSION,
  };
}

async function readNextStaleOriginState(db: D1Database): Promise<Record<string, unknown>> {
  const { results } = await db
    .prepare('SELECT origin_id, slug, generated_at, updated_at, template_version FROM content_pages')
    .all<ContentPageRow>();
  const rows = (results ?? []).map((r) => normalizePageRow(r)!);
  const next = pickNextStaleOrigin(rows, Date.now());
  if (!next) return emptyContentState(true);
  const state = rows.find((r) => r.origin_id === next.id) ?? null;
  const meta = await loadOriginDocMetadata(db, next.id);
  return {
    originId: next.id,
    r2Available: true,
    state,
    hashes: meta.hashes,
    indexHash: meta.indexHash,
    destinations: meta.destinations,
    templateVersion: TEMPLATE_VERSION,
  };
}

vpsAdminRoutes.get('/content/state', async (c) => {
  if (!(await hasAdminAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const rawOrigin = c.req.query('origin')?.trim() ?? '';
  if (rawOrigin !== '' && !ORIGIN_ID_RE.test(rawOrigin)) return c.json({ error: 'Invalid origin' }, 400);
  if (!(await isR2Available(c.env.MEDIA))) return c.json(emptyContentState(false));
  if (rawOrigin === '') return c.json(await readNextStaleOriginState(c.env.DB));
  return c.json(await readSpecificOriginState(c.env.DB, rawOrigin));
});

vpsAdminRoutes.get('/content/events', async (c) => {
  if (!(await hasAdminAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const from = c.req.query('from')?.trim() || todayWarsaw();
  const to = c.req.query('to')?.trim() || addDaysWarsaw(from, 110);
  if (!ISO_DAY_RE.test(from) || !ISO_DAY_RE.test(to)) {
    return c.json({ error: 'from and to must be YYYY-MM-DD' }, 400);
  }
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T23:59:59Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs || toMs - fromMs > MAX_EVENTS_WINDOW_MS) {
    return c.json({ error: 'Invalid date window' }, 400);
  }
  const { results } = await c.env.DB
    .prepare(
      `SELECT provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta
         FROM travel_events
        WHERE start_ms >= ? AND start_ms <= ?
        ORDER BY start_ms
        LIMIT ?`,
    )
    .bind(fromMs, toMs, CONTENT_EVENTS_LIMIT)
    .all();
  return c.json({ from, to, events: results ?? [] });
});

function parseUploadPage(raw: unknown): UploadPageInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.slug !== 'string' || !o.slug || o.slug.includes('..') || o.slug.startsWith('/')) return null;
  if (typeof o.originId !== 'string' || !o.originId) return null;
  if (typeof o.kind !== 'string' || !o.kind) return null;
  if (typeof o.html !== 'string') return null;
  if (typeof o.hash !== 'string' || !o.hash) return null;
  const bytes = typeof o.bytes === 'number' && Number.isFinite(o.bytes) && o.bytes >= 0
    ? Math.floor(o.bytes)
    : o.html.length;
  return { slug: o.slug, originId: o.originId, kind: o.kind, html: o.html, hash: o.hash, bytes };
}

function prepareContentDocStmt(db: D1Database, page: UploadPageInput, nowMs: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO content_docs (slug, origin_id, kind, bytes, hash, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         origin_id = excluded.origin_id,
         kind = excluded.kind,
         bytes = excluded.bytes,
         updated_at = CASE WHEN content_docs.hash = excluded.hash THEN content_docs.updated_at ELSE excluded.updated_at END,
         hash = excluded.hash`,
    )
    .bind(page.slug, page.originId, page.kind, page.bytes, page.hash, nowMs);
}

async function uploadPagesToR2(
  media: R2Bucket | undefined,
  pages: UploadPageInput[],
  nowMs: number,
): Promise<boolean> {
  if (!media) return false;
  try {
    await Promise.all(
      pages.map((page) =>
        media.put(pageKey(page.slug), page.html, {
          httpMetadata: { contentType: 'text/html; charset=utf-8' },
          customMetadata: { v: String(nowMs), h: page.hash, tv: String(TEMPLATE_VERSION) },
        }),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

async function writeOriginJsonSafe(env: Env, originId: string, json: string | null): Promise<boolean> {
  if (!env.MEDIA) return false;
  if (!json) return isR2Available(env.MEDIA);
  try {
    await putOriginJson(env, originId, json);
    return true;
  } catch {
    return false;
  }
}

vpsAdminRoutes.post('/content/upload', async (c) => {
  if (!(await hasAdminAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req.json<{ pages?: unknown }>().catch(() => null);
  if (!body || !Array.isArray(body.pages)) return c.json({ error: 'pages[] required' }, 400);
  if (body.pages.length === 0) return c.json({ error: 'pages[] must not be empty' }, 400);
  if (body.pages.length > CONTENT_UPLOAD_MAX_PAGES) {
    return c.json({ error: `max ${CONTENT_UPLOAD_MAX_PAGES} pages per request` }, 400);
  }
  const pages = parseAllStrict(body.pages, parseUploadPage);
  if (!pages) return c.json({ error: 'Invalid page item' }, 400);

  const nowMs = Date.now();
  const uploaded = await uploadPagesToR2(c.env.MEDIA, pages, nowMs);
  if (!uploaded) return c.json({ error: 'Media storage unavailable' }, 503);
  await c.env.DB.batch(pages.map((page) => prepareContentDocStmt(c.env.DB, page, nowMs)));
  return c.json({ ok: true, uploaded: pages.length });
});

vpsAdminRoutes.post('/content/finish', async (c) => {
  if (!(await hasAdminAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req
    .json<{ originId?: unknown; slug?: unknown; json?: unknown; templateVersion?: unknown }>()
    .catch(() => null);
  if (!body || typeof body.originId !== 'string' || !ORIGIN_ID_RE.test(body.originId)) {
    return c.json({ error: 'Invalid originId' }, 400);
  }
  if (typeof body.slug !== 'string' || !body.slug || body.slug.includes('..')) {
    return c.json({ error: 'Invalid slug' }, 400);
  }
  const templateVersion = typeof body.templateVersion === 'number' && Number.isFinite(body.templateVersion)
    ? Math.max(0, Math.floor(body.templateVersion))
    : TEMPLATE_VERSION;
  const json = typeof body.json === 'string' && body.json.length > 0 ? body.json : null;
  const stored = await writeOriginJsonSafe(c.env, body.originId, json);
  if (!stored) return c.json({ error: 'Media storage unavailable' }, 503);

  const nowMs = Date.now();
  await c.env.DB
    .prepare(
      `INSERT INTO content_pages (origin_id, slug, generated_at, updated_at, template_version)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(origin_id) DO UPDATE SET
         slug = excluded.slug,
         generated_at = excluded.generated_at,
         updated_at = excluded.updated_at,
         template_version = excluded.template_version`,
    )
    .bind(body.originId, body.slug, nowMs, nowMs, templateVersion)
    .run();
  return c.json({ ok: true, originId: body.originId, slug: body.slug, wroteJson: json !== null });
});

function parseFiniteInt(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) ? n : null;
}

function parseFiniteNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function normalizeIataCodes(iataCodes: unknown, iata: unknown): string | null {
  if (Array.isArray(iataCodes)) {
    const clean = iataCodes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    return clean.length > 0 ? JSON.stringify(clean) : null;
  }
  if (typeof iataCodes === 'string' && iataCodes.trim().length > 0) return iataCodes.trim();
  if (Array.isArray(iata)) {
    const clean = iata.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    return clean.length > 0 ? JSON.stringify(clean) : null;
  }
  if (typeof iata !== 'string' || iata.trim().length === 0) return null;
  const trimmed = iata.trim();
  return trimmed.startsWith('[') ? trimmed : JSON.stringify([trimmed]);
}

function parseViatorItem(raw: unknown): ViatorDestinationInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const destinationId = parseFiniteInt(o.destination_id);
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (destinationId === null || !name) return null;
  const iataCodes = normalizeIataCodes(o.iata_codes, o.iata);
  const type = typeof o.type === 'string' ? o.type : iataCodes ? 'CITY' : '';
  return {
    destination_id: destinationId,
    name,
    type,
    parent_id: parseFiniteInt(o.parent_id),
    iata_codes: iataCodes,
    lat: parseFiniteNum(o.lat),
    lng: parseFiniteNum(o.lng),
    currency: typeof o.currency === 'string' && o.currency ? o.currency : null,
    time_zone: typeof o.time_zone === 'string' && o.time_zone ? o.time_zone : null,
  };
}

function prepareViatorStmt(db: D1Database, d: ViatorDestinationInput, ts: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO viator_destinations
         (destination_id, name, type, parent_id, iata_codes, lat, lng, currency, time_zone, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(destination_id) DO UPDATE SET
         name = excluded.name, type = excluded.type, parent_id = excluded.parent_id,
         iata_codes = excluded.iata_codes, lat = excluded.lat, lng = excluded.lng,
         currency = excluded.currency, time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
    )
    .bind(d.destination_id, d.name, d.type, d.parent_id, d.iata_codes, d.lat, d.lng, d.currency, d.time_zone, ts);
}

async function runStatementChunks(db: D1Database, stmts: D1PreparedStatement[], chunkSize: number): Promise<void> {
  for (let i = 0; i < stmts.length; i += chunkSize) {
    await db.batch(stmts.slice(i, i + chunkSize));
  }
}

async function pruneViatorByIds(db: D1Database, validIds: number[]): Promise<number> {
  if (validIds.length === 0) return 0;
  if (validIds.length <= VIATOR_BATCH_CAP) {
    const ph = validIds.map(() => '?').join(',');
    const res = await db
      .prepare(`DELETE FROM viator_destinations WHERE destination_id NOT IN (${ph})`)
      .bind(...validIds)
      .run();
    return Number(res.meta?.changes ?? 0);
  }
  const keep = new Set(validIds);
  const { results } = await db.prepare('SELECT destination_id FROM viator_destinations').all<{ destination_id: number }>();
  const stale = (results ?? []).map((r) => r.destination_id).filter((id) => !keep.has(id));
  if (stale.length === 0) return 0;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < stale.length; i += VIATOR_BATCH_CAP) {
    const chunk = stale.slice(i, i + VIATOR_BATCH_CAP);
    const ph = chunk.map(() => '?').join(',');
    stmts.push(db.prepare(`DELETE FROM viator_destinations WHERE destination_id IN (${ph})`).bind(...chunk));
  }
  await db.batch(stmts);
  return stale.length;
}

function parseValidIdList(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map(parseFiniteInt).filter((id): id is number => id !== null);
}

type ViatorPruneOutcome = { ok: true; pruned: number } | { ok: false; error: string };

async function pruneViatorByTimestamp(db: D1Database, explicitSyncTs: number | null): Promise<ViatorPruneOutcome> {
  if (explicitSyncTs === null) return { ok: false, error: 'syncTs required for timestamp prune' };
  const hasFresh = await db
    .prepare('SELECT 1 AS ok FROM viator_destinations WHERE updated_at >= ? LIMIT 1')
    .bind(explicitSyncTs)
    .first();
  if (!hasFresh) return { ok: false, error: 'no destinations at syncTs; refusing to prune' };
  const res = await db.prepare('DELETE FROM viator_destinations WHERE updated_at < ?').bind(explicitSyncTs).run();
  return { ok: true, pruned: Number(res.meta?.changes ?? 0) };
}

async function pruneViatorIfRequested(
  db: D1Database,
  pruneMissing: unknown,
  rawValidIds: unknown,
  explicitSyncTs: number | null,
): Promise<ViatorPruneOutcome> {
  if (pruneMissing !== true) return { ok: true, pruned: 0 };
  const validIds = parseValidIdList(rawValidIds);
  if (validIds !== null) return { ok: true, pruned: await pruneViatorByIds(db, validIds) };
  return pruneViatorByTimestamp(db, explicitSyncTs);
}

vpsAdminRoutes.post('/travel/viator/destinations', async (c) => {
  if (!(await hasAdminAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req
    .json<{ items?: unknown; pruneMissing?: unknown; validIds?: unknown; syncTs?: unknown }>()
    .catch(() => null);
  if (!body || !Array.isArray(body.items)) return c.json({ error: 'items[] required' }, 400);
  if (body.items.length > VIATOR_DEST_MAX_ITEMS) {
    return c.json({ error: `max ${VIATOR_DEST_MAX_ITEMS} items per request` }, 400);
  }
  const items = parseAllStrict(body.items, parseViatorItem);
  if (!items) return c.json({ error: 'Invalid destination item' }, 400);

  const explicitSyncTs = typeof body.syncTs === 'number' && Number.isFinite(body.syncTs) ? Math.floor(body.syncTs) : null;
  const upsertTs = explicitSyncTs ?? Date.now();
  const stmts = items.map((item) => prepareViatorStmt(c.env.DB, item, upsertTs));
  await runStatementChunks(c.env.DB, stmts, VIATOR_BATCH_CAP);
  const prune = await pruneViatorIfRequested(c.env.DB, body.pruneMissing, body.validIds, explicitSyncTs);
  if (!prune.ok) return c.json({ error: prune.error }, 400);
  return c.json({ ok: true, upserted: items.length, pruned: prune.pruned });
});

vpsAdminRoutes.get('/seed/blacklist/active', async (c) => {
  if (!(await hasSeedAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const { results } = await c.env.DB
    .prepare('SELECT id, pattern, venue, partner_id, partner_name, sources, match_mode FROM event_blacklist WHERE active = 1')
    .all();
  return c.json({ rules: results ?? [] });
});

function optNullableString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function parsePostStatus(v: unknown): string {
  return v === STATUS_PENDING ? STATUS_PENDING : STATUS_APPROVED;
}

type OptionalParseResult<T> = { ok: true; value: T } | { ok: false };

function parseRankScore(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < 0 || v > 100) return null;
  return v;
}

function parseSignalFlags(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
  return v;
}

function parseSourcesCount(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return null;
  return v;
}

function parseOptionalRankScore(v: unknown): OptionalParseResult<number | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  const parsed = parseRankScore(v);
  return parsed === null ? { ok: false } : { ok: true, value: parsed };
}

function parseOptionalSignalFlags(v: unknown): OptionalParseResult<number | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  const parsed = parseSignalFlags(v);
  return parsed === null ? { ok: false } : { ok: true, value: parsed };
}

function parseOptionalSourcesCount(v: unknown): OptionalParseResult<number | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  const parsed = parseSourcesCount(v);
  return parsed === null ? { ok: false } : { ok: true, value: parsed };
}

function parseOptionalFirstSeenAt(v: unknown): OptionalParseResult<number | null | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  if (v === null) return { ok: true, value: null };
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return { ok: false };
  return { ok: true, value: Math.floor(v) };
}

function parseOptionalLookupKey(v: unknown): OptionalParseResult<string | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v !== 'string') return { ok: false };
  const trimmed = v.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  if (trimmed.length > MAX_EXTERNAL_ID_LEN) return { ok: false };
  return { ok: true, value: trimmed };
}

function parseVpsPost(raw: unknown): VpsPostPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const externalId = typeof o.externalId === 'string' ? o.externalId.trim() : '';
  if (!externalId || externalId.length > MAX_EXTERNAL_ID_LEN) return null;
  const lat = parseFiniteNum(o.lat);
  const lng = parseFiniteNum(o.lng);
  const createdAt = parseFiniteNum(o.createdAt);
  if (lat === null || lng === null || createdAt === null) return null;
  if (typeof o.description !== 'string' || o.description.length === 0) return null;
  const rankScore = parseOptionalRankScore(o.rankScore);
  const signalFlags = parseOptionalSignalFlags(o.signalFlags);
  const sourcesCount = parseOptionalSourcesCount(o.sourcesCount);
  const firstSeenAt = parseOptionalFirstSeenAt(o.firstSeenAt);
  if (!rankScore.ok || !signalFlags.ok || !sourcesCount.ok || !firstSeenAt.ok) return null;
  return {
    externalId,
    type: typeof o.type === 'string' && o.type ? o.type : POST_TYPE_PHOTO,
    lat,
    lng,
    description: o.description,
    createdAt: Math.floor(createdAt),
    isSponsored: o.isSponsored !== false,
    linkUrl: optNullableString(o.linkUrl),
    isSoldOut: o.isSoldOut === true,
    showtimes: optNullableString(o.showtimes),
    showtimeBooking: optNullableString(o.showtimeBooking),
    tags: optNullableString(o.tags),
    status: parsePostStatus(o.status),
    partnerId: optNullableString(o.partnerId),
    partnerName: optNullableString(o.partnerName),
    price: parseFiniteNum(o.price),
    sourceUrl: optNullableString(o.sourceUrl),
    externalMediaUrl: optNullableString(o.externalMediaUrl),
    externalThumbUrl: optNullableString(o.externalThumbUrl),
    mediaKey: optNullableString(o.mediaKey),
    thumbKey: optNullableString(o.thumbKey),
    meta: optNullableString(o.meta),
    rankScore: rankScore.value,
    signalFlags: signalFlags.value,
    sourcesCount: sourcesCount.value,
    firstSeenAt: firstSeenAt.value,
  };
}

function dedupePostsByExternalId(raw: unknown): VpsPostPayload[] | null {
  const parsed = parseAllStrict(raw, parseVpsPost);
  if (!parsed) return null;
  return [...new Map(parsed.map((item) => [item.externalId, item])).values()];
}

function parseOptionalIsoDay(v: unknown): OptionalParseResult<string | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v !== 'string' || !ISO_DAY_RE.test(v)) return { ok: false };
  return { ok: true, value: v };
}

function parseRejectInput(raw: unknown): VpsRejectInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const externalId = typeof o.externalId === 'string' ? o.externalId.trim() : '';
  const reason = typeof o.reason === 'string' ? o.reason.trim() : '';
  if (!externalId || externalId.length > MAX_EXTERNAL_ID_LEN) return null;
  const day = parseOptionalIsoDay(o.day);
  if (!day.ok) return null;
  return { externalId, reason: reason || 'higher-priority provider wins dedupe', day: day.value };
}

function parseRejectInputs(raw: unknown): VpsRejectInput[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > VPS_POSTS_UPSERT_MAX) return null;
  return parseAllStrict(raw, parseRejectInput);
}

async function prefetchSeedAndExisting(
  db: D1Database,
  externalIds: string[],
): Promise<{ userId: string; existingByExt: Map<string, ExistingPostRow> }> {
  if (externalIds.length === 0) {
    const user = await getOrCreateSeedUser(db);
    return { userId: user.id, existingByExt: new Map() };
  }
  const userStmt = db.prepare('SELECT id FROM users WHERE device_id = ?').bind(CONFIG.seed.deviceId);
  const ph = externalIds.map(() => '?').join(',');
  const postsStmt = db
    .prepare(`SELECT id, external_id, media_key, thumb_key FROM posts WHERE external_id IN (${ph})`)
    .bind(...externalIds);
  // Batch user and post lookup into one D1 subrequest to stay within two queries total.
  const [userRes, postsRes] = await db.batch([userStmt, postsStmt]);
  const userRow = (userRes.results?.[0] ?? null) as { id: string } | null;
  const userId = userRow ? userRow.id : (await getOrCreateSeedUser(db)).id;
  const rows = (postsRes.results ?? []) as ExistingPostRow[];
  return { userId, existingByExt: new Map(rows.map((r) => [r.external_id, r])) };
}

function buildUpsertStatement(
  db: D1Database,
  userId: string,
  post: VpsPostPayload,
  existing: ExistingPostRow | undefined,
  nowMs: number,
): { stmt: D1PreparedStatement; isUpdate: boolean } {
  const isUpdate = existing !== undefined;
  const firstSeenAt = isUpdate ? (post.firstSeenAt ?? null) : (post.firstSeenAt ?? nowMs);
  const stmt = prepareSavePostStmt(db, {
    userId,
    postId: existing ? existing.id : nanoid(24),
    type: post.type ?? POST_TYPE_PHOTO,
    lat: post.lat,
    lng: post.lng,
    description: post.description,
    mediaKey: post.mediaKey ?? existing?.media_key ?? null,
    thumbKey: post.thumbKey ?? existing?.thumb_key ?? null,
    createdAt: post.createdAt,
    isSponsored: post.isSponsored !== false,
    linkUrl: post.linkUrl,
    externalId: post.externalId,
    isUpdate,
    isSoldOut: post.isSoldOut === true,
    showtimes: post.showtimes ?? null,
    showtimeBooking: post.showtimeBooking ?? null,
    tags: post.tags ?? null,
    status: post.status ?? STATUS_APPROVED,
    partnerId: post.partnerId ?? null,
    partnerName: post.partnerName ?? null,
    price: post.price ?? null,
    sourceUrl: post.sourceUrl ?? null,
    externalMediaUrl: post.externalMediaUrl ?? null,
    externalThumbUrl: post.externalThumbUrl ?? null,
    meta: post.meta ?? null,
    rankScore: post.rankScore,
    signalFlags: post.signalFlags,
    sourcesCount: post.sourcesCount,
    firstSeenAt,
  });
  return { stmt, isUpdate };
}

function buildRejectStmt(db: D1Database, item: VpsRejectInput): D1PreparedStatement {
  if (item.day) {
    return db
      .prepare(
        `UPDATE posts
            SET status = '${STATUS_REJECTED}', rejection_reason = ?
          WHERE external_id = ?
            AND event_date = ?
            AND status <> '${STATUS_REJECTED}'
            AND geo_locked = 0 AND tags_locked = 0 AND time_locked = 0 AND sold_out_locked = 0`,
      )
      .bind(item.reason, item.externalId, item.day);
  }
  return db
    .prepare(
      `UPDATE posts
          SET status = '${STATUS_REJECTED}', rejection_reason = ?
        WHERE external_id = ?
          AND status <> '${STATUS_REJECTED}'
          AND geo_locked = 0 AND tags_locked = 0 AND time_locked = 0 AND sold_out_locked = 0`,
    )
    .bind(item.reason, item.externalId);
}

vpsAdminRoutes.post('/seed/posts/upsert', async (c) => {
  if (!(await hasSeedAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req.json<{ posts?: unknown; rejects?: unknown }>().catch(() => null);
  if (!body || !Array.isArray(body.posts)) return c.json({ error: 'posts[] required' }, 400);
  if (body.posts.length > VPS_POSTS_UPSERT_MAX) {
    return c.json({ error: `max ${VPS_POSTS_UPSERT_MAX} posts per request` }, 400);
  }
  const posts = dedupePostsByExternalId(body.posts);
  const rejects = parseRejectInputs(body.rejects);
  if (!posts || !rejects) return c.json({ error: 'Invalid post payload' }, 400);
  if (posts.length === 0 && rejects.length === 0) {
    return c.json({ ok: true, inserted: 0, updated: 0, rejected: 0, total: 0 });
  }

  const nowMs = Date.now();
  const { userId, existingByExt } = await prefetchSeedAndExisting(
    c.env.DB,
    posts.map((p) => p.externalId),
  );
  const built = posts.map((post) => buildUpsertStatement(c.env.DB, userId, post, existingByExt.get(post.externalId), nowMs));
  const rejectStmts = rejects.map((item) => buildRejectStmt(c.env.DB, item));
  const results = await c.env.DB.batch([...built.map((b) => b.stmt), ...rejectStmts]);

  const updated = built.filter((b) => b.isUpdate).length;
  const inserted = built.length - updated;
  const rejectResults = results.slice(built.length);
  const rejected = rejectResults.reduce((sum, r) => sum + Number(r.meta?.changes ?? 0), 0);
  clearStoriesCache();
  clearEventSummaryCache();
  invalidateBlacklistCandidateCache(c.env.DB);
  return c.json({ ok: true, inserted, updated, rejected, total: posts.length });
});

function parseSignalUpdateItem(raw: unknown): SignalUpdateItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = parseOptionalLookupKey(o.id);
  const externalId = parseOptionalLookupKey(o.externalId);
  if (!id.ok || !externalId.ok) return null;
  if (!id.value && !externalId.value) return null;
  const rankScore = parseRankScore(o.rankScore);
  const signalFlags = parseSignalFlags(o.signalFlags);
  const sourcesCount = parseSourcesCount(o.sourcesCount);
  const firstSeenAt = parseOptionalFirstSeenAt(o.firstSeenAt);
  if (rankScore === null || signalFlags === null || sourcesCount === null || !firstSeenAt.ok) return null;
  return {
    id: id.value,
    externalId: externalId.value,
    rankScore,
    signalFlags,
    sourcesCount,
    firstSeenAt: firstSeenAt.value ?? null,
  };
}

const SIGNAL_UPDATE_BY_ID_SQL = `UPDATE posts
   SET rank_score = ?,
       signal_flags = ?,
       sources_count = ?,
       first_seen_at = COALESCE(first_seen_at, ?)
 WHERE id = ?
   AND (
     rank_score <> ?
     OR signal_flags <> ?
     OR sources_count <> ?
     OR (first_seen_at IS NULL AND ? IS NOT NULL)
   )`;

const SIGNAL_UPDATE_BY_EXTERNAL_ID_SQL = `UPDATE posts
   SET rank_score = ?,
       signal_flags = ?,
       sources_count = ?,
       first_seen_at = COALESCE(first_seen_at, ?)
 WHERE external_id = ?
   AND (
     rank_score <> ?
     OR signal_flags <> ?
     OR sources_count <> ?
     OR (first_seen_at IS NULL AND ? IS NOT NULL)
   )`;

// Update only unindexed columns so SQLite skips secondary index maintenance.
function buildSignalUpdateStmt(db: D1Database, item: SignalUpdateItem): D1PreparedStatement {
  const firstSeenAt = item.firstSeenAt ?? null;
  const sql = item.id ? SIGNAL_UPDATE_BY_ID_SQL : SIGNAL_UPDATE_BY_EXTERNAL_ID_SQL;
  const lookup = item.id ?? item.externalId!;
  return db
    .prepare(sql)
    .bind(
      item.rankScore,
      item.signalFlags,
      item.sourcesCount,
      firstSeenAt,
      lookup,
      item.rankScore,
      item.signalFlags,
      item.sourcesCount,
      firstSeenAt,
    );
}

vpsAdminRoutes.post('/seed/posts/signals', async (c) => {
  if (!(await hasSeedAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req.json<{ items?: unknown }>().catch(() => null);
  if (!body || !Array.isArray(body.items)) return c.json({ error: 'items[] required' }, 400);
  if (body.items.length === 0) return c.json({ error: 'items[] must not be empty' }, 400);
  if (body.items.length > VPS_POSTS_SIGNALS_MAX) {
    return c.json({ error: `max ${VPS_POSTS_SIGNALS_MAX} items per request` }, 400);
  }
  const items = parseAllStrict(body.items, parseSignalUpdateItem);
  if (!items) return c.json({ error: 'Invalid signal item' }, 400);

  const results = await c.env.DB.batch(items.map((item) => buildSignalUpdateStmt(c.env.DB, item)));
  const updated = results.reduce((sum, r) => sum + Number(r.meta?.changes ?? 0), 0);
  const unchanged = Math.max(0, items.length - updated);
  const rowsWritten = results.reduce(
    (sum, r) => sum + Number((r.meta as { rows_written?: number } | undefined)?.rows_written ?? 0),
    0,
  );
  if (updated > 0) clearStoriesCache();
  return c.json({ ok: true, updated, unchanged, rowsWritten });
});

function parseNonNegInt(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.floor(v));
}

function parseFailureItem(raw: unknown): FailureInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const day = typeof o.day === 'string' && ISO_DAY_RE.test(o.day) ? o.day : '';
  const provider = typeof o.provider === 'string' ? o.provider.trim() : '';
  const externalId = typeof o.externalId === 'string' ? o.externalId.trim() : '';
  const reason = typeof o.reason === 'string' ? o.reason.trim() : '';
  if (!day || !provider || !externalId || !reason) return null;
  const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `${day}:${provider}:${externalId}`;
  const snapshot = typeof o.snapshot === 'string'
    ? o.snapshot
    : o.snapshot && typeof o.snapshot === 'object'
      ? JSON.stringify(o.snapshot)
      : '{}';
  return {
    id,
    day,
    provider,
    externalId,
    title: typeof o.title === 'string' ? o.title : null,
    reason,
    snapshot,
  };
}

function parseFailureList(raw: unknown): FailureInput[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > VPS_REPORT_MAX_FAILURES) return null;
  return parseAllStrict(raw, parseFailureItem);
}

function prepareFailureStmt(db: D1Database, batchId: string, f: FailureInput, nowMs: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO reconciliation_failures
         (id, day, batch_id, provider, external_id, title, reason, snapshot, reviewed, retry_flag, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`,
    )
    .bind(f.id, f.day, batchId, f.provider, f.externalId, f.title ?? null, f.reason, f.snapshot ?? '{}', nowMs);
}

interface SeedBatchAlertInput {
  batchId: string;
  day: string;
  runType: string;
  providersDone: number;
  providersTotal: number;
  scopesDone: number;
  scopesTotal: number;
  cadenceMarked: boolean;
  reason: string | null;
}

async function alertFailedSeedBatch(env: Env, info: SeedBatchAlertInput): Promise<void> {
  const suffix = info.reason ? ` (${info.reason})` : '';
  const message =
    `VPS seed failed for ${info.day}: providers ${info.providersDone}/${info.providersTotal}, ` +
    `scopes ${info.scopesDone}/${info.scopesTotal}${suffix}`;
  await snitchReport(env, 'panperyskop/seed/vps-batch', 'failed', {
    notify: 'on-error',
    message,
    data: {
      batchId: info.batchId,
      day: info.day,
      runType: info.runType,
      providersDone: info.providersDone,
      providersTotal: info.providersTotal,
      scopesDone: info.scopesDone,
      scopesTotal: info.scopesTotal,
      cadenceMarked: info.cadenceMarked,
      reason: info.reason,
    },
  });
}

vpsAdminRoutes.post('/seed/report', async (c) => {
  if (!(await hasSeedAuth(c))) return c.json({ error: 'Forbidden' }, 403);
  const body = await c.req
    .json<{
      batchId?: unknown;
      day?: unknown;
      runType?: unknown;
      status?: unknown;
      providersTotal?: unknown;
      providersDone?: unknown;
      scopesTotal?: unknown;
      scopesDone?: unknown;
      reason?: unknown;
      failures?: unknown;
      markCadenceDay?: unknown;
    }>()
    .catch(() => null);
  if (!body || typeof body.batchId !== 'string' || !body.batchId.trim()) {
    return c.json({ error: 'batchId required' }, 400);
  }
  if (typeof body.day !== 'string' || !ISO_DAY_RE.test(body.day)) {
    return c.json({ error: 'day=YYYY-MM-DD required' }, 400);
  }
  const runType = typeof body.runType === 'string' && VALID_RUN_TYPES.has(body.runType) ? body.runType : 'cron';
  const status = typeof body.status === 'string' && VALID_BATCH_STATUSES.has(body.status) ? body.status : 'done';
  const failures = parseFailureList(body.failures);
  if (!failures) return c.json({ error: `Invalid failures (max ${VPS_REPORT_MAX_FAILURES})` }, 400);
  const markCadenceDay = typeof body.markCadenceDay === 'string' && ISO_DAY_RE.test(body.markCadenceDay)
    ? body.markCadenceDay
    : null;
  if (body.markCadenceDay !== undefined && markCadenceDay === null) {
    return c.json({ error: 'markCadenceDay must be YYYY-MM-DD' }, 400);
  }

  const nowMs = Date.now();
  const batchId = body.batchId.trim();
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
  const providersTotal = parseNonNegInt(body.providersTotal);
  const providersDone = parseNonNegInt(body.providersDone);
  const scopesTotal = parseNonNegInt(body.scopesTotal);
  const scopesDone = parseNonNegInt(body.scopesDone);
  const stmts: D1PreparedStatement[] = [
    c.env.DB
      .prepare(
        `INSERT INTO seed_batches
           (id, day, run_type, status, providers_total, providers_done, scopes_total, scopes_done, reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           providers_total = excluded.providers_total,
           providers_done = excluded.providers_done,
           scopes_total = excluded.scopes_total,
           scopes_done = excluded.scopes_done,
           reason = excluded.reason,
           updated_at = excluded.updated_at`,
      )
      .bind(
        batchId,
        body.day,
        runType,
        status,
        providersTotal,
        providersDone,
        scopesTotal,
        scopesDone,
        reason,
        nowMs,
        nowMs,
      ),
    ...failures.map((f) => prepareFailureStmt(c.env.DB, batchId, f, nowMs)),
  ];
  if (markCadenceDay) {
    stmts.push(
      c.env.DB
        .prepare("INSERT INTO seed_cadence (key, value) VALUES ('last_seed_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(markCadenceDay),
    );
  }
  await c.env.DB.batch(stmts);
  if (status === 'failed') {
    await alertFailedSeedBatch(c.env, {
      batchId,
      day: body.day,
      runType,
      providersDone,
      providersTotal,
      scopesDone,
      scopesTotal,
      cadenceMarked: markCadenceDay !== null,
      reason,
    });
  }
  return c.json({
    ok: true,
    batchId,
    failuresRecorded: failures.length,
    cadenceMarked: markCadenceDay !== null,
  });
});
