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
} from '../../../seed/core/blacklist';
import { ProviderId } from '../../../seed/core/types';
import { parseEventDescription } from '../../../seed/core/eventFormat';
import { CATEGORY_EVENTS, STATUS_APPROVED, STATUS_PENDING } from '../../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../../seed/core/dates';

const apiRoutes = new Hono<{ Bindings: Env }>();

const PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(ProviderId));
const BLACKLIST_WINDOW_DAYS = 30;
const BLACKLIST_SCAN_LIMIT = 3_000;

interface MatchRuleInput {
  pattern: string;
  venue: string;
  partnerId: string;
  sources: string;
  matchMode?: string;
}

function candFromPost(r: { description: string | null; partner_id?: string | null; external_id?: string | null }): PreparedBlacklistCand {
  const desc = r.description || '';
  const parsed = parseEventDescription(desc);
  return prepareBlacklistCand({
    title: parsed ? parsed.title : desc.trim(),
    venue: parsed ? (parsed.loc.split(',')[0] || '').trim() : '',
    partnerId: r.partner_id || null,
    source: ((r.external_id || '').split('-')[0] || '').trim(),
  });
}

async function loadActivePostCandidates(db: D1Database): Promise<PreparedBlacklistCand[]> {
  const today = todayWarsaw();
  const maxDay = addDaysWarsaw(today, BLACKLIST_WINDOW_DAYS);
  // Bound fuzzy blacklist scan so 40k future catalog posts stay inside Worker 10 ms CPU.
  const { results } = await db
    .prepare(
      `SELECT description, partner_id, external_id FROM posts
       WHERE category = '${CATEGORY_EVENTS}'
         AND status IN ('${STATUS_APPROVED}', '${STATUS_PENDING}')
         AND event_date >= ? AND event_date <= ?
       LIMIT ${BLACKLIST_SCAN_LIMIT}`,
    )
    .bind(today, maxDay)
    .all<{ description: string | null; partner_id: string | null; external_id: string | null }>();
  return (results ?? []).map(candFromPost);
}

function countRuleMatches(
  cands: PreparedBlacklistCand[],
  rule: MatchRuleInput,
): { total: number; bySource: Record<string, number> } {
  const compiled = prepareBlacklistRule(rule);
  const matched = cands.filter((cand) => matchPreparedBlacklist(compiled, cand));
  const bySource: Record<string, number> = {};
  for (const cand of matched) {
    const key = cand.source || '(brak)';
    bySource[key] = (bySource[key] || 0) + 1;
  }
  return { total: matched.length, bySource };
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
  const [rules, cands] = await Promise.all([
    loadRules(env.DB),
    loadActivePostCandidates(env.DB),
  ]);
  const withCounts = rules.map((r) => ({
    ...r,
    ...countRuleMatches(cands, { pattern: r.pattern, venue: r.venue, partnerId: r.partnerId, sources: r.sources, matchMode: r.matchMode }),
    sourceList: ruleSources(r.sources),
  }));
  return { rules: withCounts };
}));

apiRoutes.post('/blacklist/preview', (c) => api(c, async (env) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const rule = parseBody(body);
  const cands = await loadActivePostCandidates(env.DB);
  return countRuleMatches(cands, { pattern: rule.pattern, venue: rule.venue, partnerId: rule.partnerId, sources: rule.sources, matchMode: rule.matchMode });
}));

apiRoutes.post('/blacklist', (c) => api(c, async (env) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const rule = parseBody(body);
  const id = nanoid(16);
  await env.DB.prepare(
    'INSERT INTO event_blacklist (id, pattern, venue, partner_id, partner_name, sources, match_mode, note, active, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
  ).bind(id, rule.pattern, rule.venue || null, rule.partnerId || null, rule.partnerName || null, rule.sources || null, rule.matchMode, rule.note || null, Date.now(), 'admin').run();
  const cands = await loadActivePostCandidates(env.DB);
  return { ok: true, id, ...countRuleMatches(cands, { pattern: rule.pattern, venue: rule.venue, partnerId: rule.partnerId, sources: rule.sources, matchMode: rule.matchMode }) };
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
