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

export interface MatchRuleInput {
  pattern: string;
  venue: string;
  partnerId: string;
  sources: string;
  matchMode?: string;
}

interface RawGroupedPostRow {
  id?: string | null;
  ids?: string | null;
  description: string | null;
  partner_id?: string | null;
  partner_name?: string | null;
  external_id?: string | null;
  source?: string | null;
  cnt?: number | null;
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

function resolveGroupSource(r: RawGroupedPostRow): string {
  if (typeof r.source === 'string') return r.source.trim();
  return ((r.external_id || '').split('-')[0] || '').trim();
}

function resolveGroupIds(r: RawGroupedPostRow): string[] {
  if (typeof r.ids === 'string' && r.ids.length > 0) return r.ids.split('\n').filter(Boolean);
  if (typeof r.id === 'string' && r.id.length > 0) return [r.id];
  return [];
}

function groupedCandidateFromRow(r: RawGroupedPostRow): GroupedBlacklistCandidate {
  const desc = r.description || '';
  const parsed = parseEventDescription(desc);
  const cand = prepareBlacklistCand({
    title: parsed ? parsed.title : desc.trim(),
    venue: parsed ? (parsed.loc.split(',')[0] || '').trim() : '',
    partnerId: r.partner_id || null,
    source: resolveGroupSource(r),
  });
  const count = typeof r.cnt === 'number' && Number.isFinite(r.cnt) ? r.cnt : 1;
  return { cand, count, ids: resolveGroupIds(r) };
}

export async function loadGroupedBlacklistCandidates(
  db: D1Database,
  fromDay: string,
  toDay: string,
  includeIds = false,
): Promise<GroupedBlacklistCandidate[]> {
  const idsCol = includeIds ? 'GROUP_CONCAT(id, char(10)) AS ids,' : '';
  // Group identical active-window events in SQL so Worker JS stays under 10 ms CPU.
  const { results } = await db
    .prepare(
      `SELECT description, partner_id, partner_name,
              CASE WHEN instr(external_id, '-') > 0 THEN substr(external_id, 1, instr(external_id, '-') - 1) ELSE COALESCE(external_id, '') END AS source,
              ${idsCol}
              COUNT(*) AS cnt
       FROM posts
       WHERE category = '${CATEGORY_EVENTS}'
         AND status IN ('${STATUS_APPROVED}', '${STATUS_PENDING}')
         AND event_date >= ? AND event_date <= ?
       GROUP BY description, partner_id, partner_name, source
       ORDER BY cnt DESC
       LIMIT ${BLACKLIST_GROUP_LIMIT}`,
    )
    .bind(fromDay, toDay)
    .all<RawGroupedPostRow>();
  return (results ?? []).map(groupedCandidateFromRow);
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

async function loadActiveCandidateIndex(db: D1Database): Promise<BlacklistCandidateIndex> {
  const today = todayWarsaw();
  const maxDay = addDaysWarsaw(today, BLACKLIST_WINDOW_DAYS);
  const items = await loadGroupedBlacklistCandidates(db, today, maxDay, false);
  return buildBlacklistCandidateIndex(items);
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
  const candIndex = await loadActiveCandidateIndex(env.DB);
  return { ok: true, id, ...countIndexedRuleMatches(candIndex, { pattern: rule.pattern, venue: rule.venue, partnerId: rule.partnerId, sources: rule.sources, matchMode: rule.matchMode }) };
}));

apiRoutes.delete('/blacklist/:id', (c) => api(c, async (env) => {
  const id = c.req.param('id');
  await env.DB.prepare('DELETE FROM event_blacklist WHERE id = ?').bind(id).run();
  return { ok: true, id };
}));

apiRoutes.post('/blacklist/:id/toggle', (c) => api(c, async (env) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ active?: unknown }>().catch(() => ({})) as { active?: unknown };
  const active = body.active === true ? 1 : 0;
  await env.DB.prepare('UPDATE event_blacklist SET active = ? WHERE id = ?').bind(active, id).run();
  return { ok: true, id, active: body.active === true };
}));

export function registerApiBlacklist(parent: Hono<{ Bindings: Env }>): void {
  parent.route('/', apiRoutes);
}
