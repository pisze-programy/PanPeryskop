import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { api } from '../common';
import {
  matchPreparedBlacklist,
  prepareBlacklistCand,
  prepareBlacklistRule,
  ruleFromRow,
  ruleSources,
  type BlacklistRule,
  type PreparedBlacklistCand,
  type PreparedBlacklistRule,
} from '../../../seed/core/blacklist';
import { ProviderId } from '../../../seed/core/types';
import { parseEventDescription } from '../../../seed/core/eventFormat';
import { CATEGORY_EVENTS, STATUS_APPROVED, STATUS_PENDING } from '../../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../../seed/core/dates';

const apiRoutes = new Hono<{ Bindings: Env }>();

const PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(ProviderId));
export const BLACKLIST_WINDOW_DAYS = 30;
export const BLACKLIST_GROUP_LIMIT = 500;
export const BLACKLIST_SCAN_LIMIT = 2000;
const BLACKLIST_CACHE_TTL_MS = 60_000;
const BLACKLIST_CACHE_MAX_ENTRIES = 4;

export interface MatchRuleInput {
  pattern: string;
  venue: string;
  partnerId: string;
  sources: string;
  matchMode?: string;
}

interface RawPostCandidateRow {
  id: string | null;
  description: string | null;
  partner_id: string | null;
  partner_name: string | null;
  external_id: string | null;
}

interface RawCandidateGroup {
  description: string;
  partnerId: string | null;
  partnerName: string | null;
  source: string;
  count: number;
  ids: string[];
}

export interface GroupedBlacklistCandidate {
  cand: PreparedBlacklistCand;
  count: number;
  ids: string[];
}

export interface BlacklistCandidateIndex {
  all: GroupedBlacklistCandidate[];
  byPartner: Map<string, GroupedBlacklistCandidate[]>;
  byFlatTitle: Map<string, GroupedBlacklistCandidate[]>;
  byToken: Map<string, GroupedBlacklistCandidate[]>;
}

interface CachedCandidateIndex {
  storedAt: number;
  index: BlacklistCandidateIndex;
}

const candidateIndexCache = new Map<string, CachedCandidateIndex>();

export function invalidateBlacklistCandidateCache(_db?: D1Database): void {
  candidateIndexCache.clear();
}

function extractCandidateSource(externalId: string | null): string {
  if (!externalId) return '';
  const dash = externalId.indexOf('-');
  return (dash > 0 ? externalId.slice(0, dash) : externalId).trim();
}

function appendGroupId(ids: string[], id: string | null, includeIds: boolean): void {
  if (includeIds && id) ids.push(id);
}

function addCandidateRowToGroups(
  groups: Map<string, RawCandidateGroup>,
  row: RawPostCandidateRow,
  includeIds: boolean,
): void {
  const description = row.description || '';
  const partnerId = row.partner_id || null;
  const partnerName = row.partner_name || null;
  const source = extractCandidateSource(row.external_id);
  const key = `${description}\0${partnerId ?? ''}\0${partnerName ?? ''}\0${source}`;
  const existing = groups.get(key);
  if (existing) {
    existing.count += 1;
    appendGroupId(existing.ids, row.id, includeIds);
    return;
  }
  const ids: string[] = [];
  appendGroupId(ids, row.id, includeIds);
  groups.set(key, { description, partnerId, partnerName, source, count: 1, ids });
}

function groupedCandidateFromGroup(g: RawCandidateGroup): GroupedBlacklistCandidate {
  const parsed = parseEventDescription(g.description);
  const cand = prepareBlacklistCand({
    title: parsed ? parsed.title : g.description.trim(),
    venue: parsed ? (parsed.loc.split(',')[0] || '').trim() : '',
    partnerId: g.partnerId,
    source: g.source,
  });
  return { cand, count: g.count, ids: g.ids };
}

export async function loadGroupedBlacklistCandidates(
  db: D1Database,
  fromDay: string,
  toDay: string,
  includeIds = false,
): Promise<GroupedBlacklistCandidate[]> {
  // Scan bounded rows in index order and group in JS to avoid SQLite temp B-tree reads.
  const { results } = await db
    .prepare(
      `SELECT id, description, partner_id, partner_name, external_id
       FROM posts
       WHERE category = '${CATEGORY_EVENTS}'
         AND status IN ('${STATUS_APPROVED}', '${STATUS_PENDING}')
         AND event_date >= ? AND event_date <= ?
       ORDER BY event_date ASC
       LIMIT ${BLACKLIST_SCAN_LIMIT}`,
    )
    .bind(fromDay, toDay)
    .all<RawPostCandidateRow>();
  const groups = new Map<string, RawCandidateGroup>();
  for (const row of results ?? []) {
    addCandidateRowToGroups(groups, row, includeIds);
  }
  const top = [...groups.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, BLACKLIST_GROUP_LIMIT);
  return top.map(groupedCandidateFromGroup);
}

function pushMapEntry<V>(map: Map<string, V[]>, key: string, value: V): void {
  if (!key) return;
  const list = map.get(key);
  if (list) {
    list.push(value);
    return;
  }
  map.set(key, [value]);
}

function indexSingleCandidate(index: BlacklistCandidateIndex, item: GroupedBlacklistCandidate): void {
  pushMapEntry(index.byPartner, item.cand.partnerId, item);
  pushMapEntry(index.byFlatTitle, item.cand.flatTitle, item);
  for (const token of item.cand.tokens) {
    pushMapEntry(index.byToken, token, item);
  }
}

export function buildBlacklistCandidateIndex(items: GroupedBlacklistCandidate[]): BlacklistCandidateIndex {
  const index: BlacklistCandidateIndex = {
    all: items,
    byPartner: new Map(),
    byFlatTitle: new Map(),
    byToken: new Map(),
  };
  for (const item of items) {
    indexSingleCandidate(index, item);
  }
  return index;
}

function collectTokenMatches(
  byToken: Map<string, GroupedBlacklistCandidate[]>,
  token: string,
  out: Set<GroupedBlacklistCandidate>,
): void {
  const bucket = byToken.get(token);
  if (!bucket) return;
  for (const item of bucket) out.add(item);
}

function candidatesForCompiledRule(
  index: BlacklistCandidateIndex,
  compiled: PreparedBlacklistRule,
): Iterable<GroupedBlacklistCandidate> {
  if (!compiled.hasPattern && !compiled.hasPartner) return [];
  if (compiled.hasPartner) return index.byPartner.get(compiled.partnerId) ?? [];
  if (compiled.matchMode === 'exact') return index.byFlatTitle.get(compiled.patternFlat) ?? [];
  const narrowed = new Set<GroupedBlacklistCandidate>();
  for (const token of compiled.patternTokens) {
    collectTokenMatches(index.byToken, token, narrowed);
  }
  return narrowed;
}

export function matchIndexedRule(
  index: BlacklistCandidateIndex,
  rule: MatchRuleInput,
): GroupedBlacklistCandidate[] {
  const compiled = prepareBlacklistRule(rule);
  return [...candidatesForCompiledRule(index, compiled)].filter((item) =>
    matchPreparedBlacklist(compiled, item.cand),
  );
}

export function countIndexedRuleMatches(
  index: BlacklistCandidateIndex,
  rule: MatchRuleInput,
): { total: number; bySource: Record<string, number> } {
  const matched = matchIndexedRule(index, rule);
  const bySource: Record<string, number> = {};
  let total = 0;
  for (const item of matched) {
    const key = item.cand.source || '(brak)';
    bySource[key] = (bySource[key] || 0) + item.count;
    total += item.count;
  }
  return { total, bySource };
}

function recordMatchedGroup(
  matched: Map<GroupedBlacklistCandidate, string>,
  item: GroupedBlacklistCandidate,
  ruleId: string,
): void {
  if (!matched.has(item)) matched.set(item, ruleId);
}

function recordRuleMatches(
  index: BlacklistCandidateIndex,
  rule: BlacklistRule,
  matched: Map<GroupedBlacklistCandidate, string>,
): void {
  if (!rule.active) return;
  const hits = matchIndexedRule(index, {
    pattern: rule.pattern,
    venue: rule.venue,
    partnerId: rule.partnerId,
    sources: rule.sources,
    matchMode: rule.matchMode,
  });
  for (const item of hits) {
    recordMatchedGroup(matched, item, rule.id);
  }
}

export function findMatchingBlacklistGroups(
  index: BlacklistCandidateIndex,
  rules: BlacklistRule[],
): Map<GroupedBlacklistCandidate, string> {
  const matched = new Map<GroupedBlacklistCandidate, string>();
  for (const rule of rules) {
    recordRuleMatches(index, rule, matched);
  }
  return matched;
}

function evictOldestCandidateKey(key: string): void {
  if (candidateIndexCache.size < BLACKLIST_CACHE_MAX_ENTRIES || candidateIndexCache.has(key)) return;
  const oldest = candidateIndexCache.keys().next().value;
  if (oldest !== undefined) candidateIndexCache.delete(oldest);
}

export async function loadCachedBlacklistCandidateIndex(
  db: D1Database,
  fromDay: string,
  toDay: string,
): Promise<BlacklistCandidateIndex> {
  const key = `${fromDay}\0${toDay}`;
  const now = Date.now();
  const hit = candidateIndexCache.get(key);
  if (hit && now - hit.storedAt < BLACKLIST_CACHE_TTL_MS) {
    return hit.index;
  }
  const items = await loadGroupedBlacklistCandidates(db, fromDay, toDay, true);
  const index = buildBlacklistCandidateIndex(items);
  evictOldestCandidateKey(key);
  candidateIndexCache.set(key, { storedAt: now, index });
  return index;
}

async function loadActiveCandidateIndex(db: D1Database): Promise<BlacklistCandidateIndex> {
  const today = todayWarsaw();
  const maxDay = addDaysWarsaw(today, BLACKLIST_WINDOW_DAYS);
  return loadCachedBlacklistCandidateIndex(db, today, maxDay);
}

async function loadRules(db: D1Database): Promise<BlacklistRule[]> {
  const { results } = await db
    .prepare('SELECT id, pattern, venue, partner_id, partner_name, sources, match_mode, active FROM event_blacklist')
    .all<{ id: string; pattern: string | null; venue: string | null; partner_id: string | null; partner_name: string | null; sources: string | null; match_mode: string | null; active: number | null }>();
  return (results ?? []).map((r) => ({ id: r.id, active: r.active !== 0, ...ruleFromRow(r) }));
}

function parseBody(body: { pattern?: unknown; venue?: unknown; partner_id?: unknown; partner_name?: unknown; sources?: unknown; match_mode?: unknown; note?: unknown }) {
  const pattern = typeof body.pattern === 'string' ? body.pattern.trim() : '';
  const venue = typeof body.venue === 'string' ? body.venue.trim() : '';
  const partnerId = typeof body.partner_id === 'string' ? body.partner_id.trim() : '';
  const partnerName = typeof body.partner_name === 'string' ? body.partner_name.trim() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const matchMode = body.match_mode === 'exact' ? 'exact' : 'fuzzy';
  const raw = typeof body.sources === 'string' ? body.sources : Array.isArray(body.sources) ? body.sources.join(',') : '';
  const list = ruleSources(raw);
  const bad = list.filter((s) => !PROVIDER_IDS.has(s));
  if (bad.length > 0) throw new Error(`Nieznane źródło: ${bad.join(', ')}`);
  const sources = list.join(',');
  if (!pattern && !partnerId) throw new Error('Wymagany wzorzec tytułu lub organizator');
  if (pattern.length > 200 || partnerId.length > 50 || partnerName.length > 200) throw new Error('Za długi wzorzec');
  return { pattern, venue, partnerId, partnerName, sources, matchMode, note };
}

apiRoutes.get('/blacklist', (c) => api(c, async (env) => {
  const [rules, candIndex] = await Promise.all([
    loadRules(env.DB),
    loadActiveCandidateIndex(env.DB),
  ]);
  const withCounts = rules.map((r) => ({
    ...r,
    ...countIndexedRuleMatches(candIndex, { pattern: r.pattern, venue: r.venue, partnerId: r.partnerId, sources: r.sources, matchMode: r.matchMode }),
    sourceList: ruleSources(r.sources),
  }));
  return { rules: withCounts };
}));

apiRoutes.post('/blacklist/preview', (c) => api(c, async (env) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const rule = parseBody(body);
  const candIndex = await loadActiveCandidateIndex(env.DB);
  return countIndexedRuleMatches(candIndex, { pattern: rule.pattern, venue: rule.venue, partnerId: rule.partnerId, sources: rule.sources, matchMode: rule.matchMode });
}));

apiRoutes.post('/blacklist', (c) => api(c, async (env) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const rule = parseBody(body);
  const id = nanoid(16);
  await env.DB.prepare(
    'INSERT INTO event_blacklist (id, pattern, venue, partner_id, partner_name, sources, match_mode, note, active, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
  ).bind(id, rule.pattern, rule.venue || null, rule.partnerId || null, rule.partnerName || null, rule.sources || null, rule.matchMode, rule.note || null, Date.now(), 'admin').run();
  invalidateBlacklistCandidateCache(env.DB);
  const candIndex = await loadActiveCandidateIndex(env.DB);
  return { ok: true, id, ...countIndexedRuleMatches(candIndex, { pattern: rule.pattern, venue: rule.venue, partnerId: rule.partnerId, sources: rule.sources, matchMode: rule.matchMode }) };
}));

apiRoutes.delete('/blacklist/:id', (c) => api(c, async (env) => {
  const id = c.req.param('id');
  await env.DB.prepare('DELETE FROM event_blacklist WHERE id = ?').bind(id).run();
  invalidateBlacklistCandidateCache(env.DB);
  return { ok: true, id };
}));

apiRoutes.post('/blacklist/:id/toggle', (c) => api(c, async (env) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ active?: unknown }>().catch(() => ({})) as { active?: unknown };
  const active = body.active === true ? 1 : 0;
  await env.DB.prepare('UPDATE event_blacklist SET active = ? WHERE id = ?').bind(active, id).run();
  invalidateBlacklistCandidateCache(env.DB);
  return { ok: true, id, active: body.active === true };
}));

export function registerApiBlacklist(parent: Hono<{ Bindings: Env }>): void {
  parent.route('/', apiRoutes);
}
