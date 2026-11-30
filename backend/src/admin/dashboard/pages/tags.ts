// Tags page: coverage, distribution charts, per-tag grid, add-tag form.
// Client logic in /admin/static/js/pages/tags.js; data bootstrapped inline.

import { Hono } from 'hono';
import {
  APEXCHARTS_SRC, SORTABLE_SRC, card, cardHeader, cards, empty, esc, icon, pageHeader,
  pill, safeJson, staticFilePath,
} from '../../ui';
import { requireSession } from '../common';
import { CANONICAL_TAG_SET, TAG_LABELS } from '../../../seed/core/tags';
import { tagCatalog } from '../../../core/tagCatalog';
import { CATEGORY_EVENTS, STATUS_APPROVED, STATUS_PENDING } from '../../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../../seed/core/dates';
import { renderPage } from './shared';

const pageRoutes = new Hono<{ Bindings: Env }>();

const CINEMA_SOURCES = new Set(['helios', 'cinemacity', 'multikino']);
const ACTIVE_PAST_DAYS = 7;

interface TagPostRow {
  status: string;
  tags: string | null;
  source: string;
}

interface TagStats {
  total: number;
  tagged: number;
  multi: number;
  counts: Map<string, number>;
  nonCinemaCounts: Map<string, number>;
  sourcesByTag: Map<string, { source: string; n: number }[]>;
  statusByTag: Map<string, { status: string; n: number }[]>;
}

interface TagAccumulator {
  tagged: number;
  multi: number;
  counts: Map<string, number>;
  nonCinemaCounts: Map<string, number>;
  sourceMap: Map<string, Map<string, number>>;
  statusMap: Map<string, Map<string, number>>;
}

function parseJsonSafe(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseTagList(raw: string | null): string[] {
  if (!raw || raw === '[]') return [];
  const parsed = parseJsonSafe(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

function bumpCount(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function bumpNested(outer: Map<string, Map<string, number>>, tag: string, key: string): void {
  let inner = outer.get(tag);
  if (!inner) {
    inner = new Map<string, number>();
    outer.set(tag, inner);
  }
  bumpCount(inner, key);
}

function sortedEntries<K extends string>(
  source: Map<string, Map<string, number>>,
  field: K,
): Map<string, Array<{ [P in K]: string } & { n: number }>> {
  const out = new Map<string, Array<{ [P in K]: string } & { n: number }>>();
  for (const [tag, map] of source) {
    const list = [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => ({ [field]: k, n } as { [P in K]: string } & { n: number }));
    out.set(tag, list);
  }
  return out;
}

function tallySingleTag(acc: TagAccumulator, tag: string, source: string, status: string, isCinema: boolean): void {
  bumpCount(acc.counts, tag);
  if (!isCinema) bumpCount(acc.nonCinemaCounts, tag);
  bumpNested(acc.sourceMap, tag, source);
  bumpNested(acc.statusMap, tag, status);
}

function tallyRowTags(acc: TagAccumulator, row: TagPostRow, tags: string[]): void {
  const isCinema = CINEMA_SOURCES.has(row.source);
  for (const tag of tags) {
    tallySingleTag(acc, tag, row.source, row.status, isCinema);
  }
}

function accumulateRow(acc: TagAccumulator, row: TagPostRow): void {
  const tags = parseTagList(row.tags);
  if (tags.length === 0) return;
  acc.tagged += 1;
  if (tags.length > 1) acc.multi += 1;
  tallyRowTags(acc, row, tags);
}

export function summarizeTagRows(rows: TagPostRow[]): TagStats {
  const acc: TagAccumulator = {
    tagged: 0,
    multi: 0,
    counts: new Map<string, number>(),
    nonCinemaCounts: new Map<string, number>(),
    sourceMap: new Map<string, Map<string, number>>(),
    statusMap: new Map<string, Map<string, number>>(),
  };

  for (const row of rows) {
    accumulateRow(acc, row);
  }

  return {
    total: rows.length,
    tagged: acc.tagged,
    multi: acc.multi,
    counts: acc.counts,
    nonCinemaCounts: acc.nonCinemaCounts,
    sourcesByTag: sortedEntries(acc.sourceMap, 'source'),
    statusByTag: sortedEntries(acc.statusMap, 'status'),
  };
}

function buildKnownTags(
  catalog: { id: string; label: string }[],
  counts: Map<string, number>,
): { id: string; label: string; custom: boolean }[] {
  const known = catalog.map((t) => ({ id: t.id, label: t.label, custom: !CANONICAL_TAG_SET.has(t.id) }));
  const seen = new Set(known.map((k) => k.id));
  const extras = [...counts.keys()]
    .filter((id) => !seen.has(id))
    .map((id) => ({ id, label: TAG_LABELS[id] ?? id, custom: true }));
  return [...known, ...extras];
}

async function loadEventTagRows(db: D1Database, allHistory: boolean): Promise<TagPostRow[]> {
  if (allHistory) {
    const res = await db
      .prepare(
        `SELECT status, tags, substr(external_id, 1, instr(external_id, '-') - 1) AS source
         FROM posts WHERE category = '${CATEGORY_EVENTS}'`,
      )
      .all<TagPostRow>();
    return res.results ?? [];
  }
  const cutoff = addDaysWarsaw(todayWarsaw(), -ACTIVE_PAST_DAYS);
  const res = await db
    .prepare(
      `SELECT status, tags, substr(external_id, 1, instr(external_id, '-') - 1) AS source
       FROM posts WHERE category = '${CATEGORY_EVENTS}' AND event_date >= ?`,
    )
    .bind(cutoff)
    .all<TagPostRow>();
  return res.results ?? [];
}

pageRoutes.get('/tags', async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const msg = q.msg ? String(q.msg) : null;
  const allHistory = q.scope === 'all';
  const [catalog, customTags, eventRows] = await Promise.all([
    tagCatalog(db),
    db.prepare('SELECT id, label, created_at FROM admin_tags ORDER BY created_at DESC').all<{ id: string; label: string; created_at: number }>(),
    loadEventTagRows(db, allHistory),
  ]);

  const stats = summarizeTagRows(eventRows);
  const nTotal = stats.total;
  const nTagged = stats.tagged;
  const nEmpty = nTotal - nTagged;
  const counts = stats.counts;
  const sourcesByTag = stats.sourcesByTag;
  const statusByTag = stats.statusByTag;
  const nonCinemaCounts = stats.nonCinemaCounts;
  const nMulti = stats.multi;
  const customRows = customTags.results ?? [];
  const pctTagged = nTotal ? Math.round((nTagged / nTotal) * 100) : 0;

  // ---- KPI ----
  const kpi = cards([
    { label: 'Eventy (events)', value: nTotal },
    { label: 'Z tagiem', value: nTagged, color: 'success', sub: `${nTagged && nTotal ? Math.round((nTagged / nTotal) * 100) : 0}% wszystkich` },
    { label: 'Puste', value: nEmpty, color: nEmpty ? 'warning' : '', href: '/admin/events?tag=none' },
    { label: 'Tagów (kanon)', value: CANONICAL_TAG_SET.size },
    { label: 'Tagów własnych', value: customRows.length, color: customRows.length ? 'primary' : '' },
    { label: 'Multi-tag', value: nMulti, color: nMulti ? 'primary' : '' },
  ]);

  // ---- Coverage bar ----
  const coverage = card({
    class: 'mb-3',
    header: cardHeader({ title: 'Zasięg tagowania' }),
    body: `<div class="progress mb-2" style="height:1.5rem">
        <div class="progress-bar bg-success" style="width:${pctTagged}%">${pctTagged}%</div>
        <div class="progress-bar bg-warning" style="width:${100 - pctTagged}%"></div>
      </div>
      <div class="d-flex justify-content-between text-secondary fs-5">
        <span>${nTagged} z tagiem</span><span>${nEmpty} bez taga</span>
      </div>`,
  });

  // ---- Chart data ----
  const filmy = counts.get('filmy') ?? 0;
  const meetup = counts.get('meetup') ?? 0;
  const muzyka = counts.get('muzyka') ?? 0;
  const rest = [...counts.entries()].filter(([t]) => !['filmy', 'meetup', 'muzyka'].includes(t)).reduce((s, [, n]) => s + n, 0);
  const tagIdMap: Record<string, string | null> = { 'Filmy': 'filmy', 'Meetup': 'meetup', 'Muzyka': 'muzyka', 'Teatr': 'teatr', 'Inne': 'inne', 'Komedia': 'komedia', 'Pozostałe': null };
  const nonCinemaSeries = ['meetup', 'muzyka', 'teatr', 'inne', 'komedia'].map((t) => nonCinemaCounts.get(t) ?? 0);
  const nonCinemaLabels = ['Meetup', 'Muzyka', 'Teatr', 'Inne', 'Komedia'];

  // ---- Add tag card ----
  const addTag = card({
    header: cardHeader({ title: 'Dodaj nowy tag', actions: '<span class="badge bg-secondary-lt">tylko dodawanie</span>' }),
    body: `<form method="post" action="/admin/tags" class="d-flex gap-2 mb-2">
        <div class="input-group w-100">
          <input name="label" class="form-control" placeholder="np. Sport" required maxlength="40" oninput="ppTagSlugPreview(this.value)" aria-label="Nazwa nowego tagu" />
          <button class="btn btn-primary" type="submit">${icon('plus')} Dodaj</button>
        </div>
      </form>
      <div class="text-secondary fs-5 mb-3" id="ppTagSlugHint"></div>
      <div class="d-flex align-items-center gap-2 text-secondary fs-5">
        <span class="text-uppercase fw-bold fs-6">Tagi własne</span>
        <div class="tags-list" id="ppCustomTags">
          ${customRows.length ? customRows.map((t) => `<span class="tag" title="Utworzony: ${esc(new Date(t.created_at).toISOString().slice(0, 10))}">${esc(t.label)}</span>`).join('') : '<span class="text-muted">— brak —</span>'}
        </div>
      </div>`,
  });

  const known = buildKnownTags(catalog, counts);
  const gridCards = known
    .map((t) => {
      const n = counts.get(t.id) ?? 0;
      const pct = nTagged ? Math.round((n / nTagged) * 100) : 0;
      const sources = (sourcesByTag.get(t.id) ?? []).slice(0, 3).map((s) => esc(s.source)).join(' · ');
      return `<div class="col-md-6 col-xl-4" data-tag="${esc(t.id)}" data-custom="${t.custom ? 1 : 0}">
        <div class="card card-sm">
          <div class="card-body">
            <div class="d-flex align-items-center gap-2 mb-2">
              <span class="badge bg-primary-lt text-primary">${esc(t.label)}</span>
              ${t.custom ? pill('custom', 'muted') : pill('kanon', 'ok')}
            </div>
            <div class="d-flex align-items-baseline gap-2">
              <span class="h2 mb-0">${n}</span>
              <span class="text-secondary">${pct}% z tagiem</span>
            </div>
            <div class="progress progress-sm my-2"><div class="progress-bar" style="width:${pct}%"></div></div>
            <div class="text-secondary fs-6 mb-2">${sources || '—'}</div>
            <a class="btn btn-sm btn-outline-secondary w-100" href="/admin/events?tag=${esc(t.id)}">Eventy →</a>
          </div>
        </div>
      </div>`;
    }).join('');

  const fullTableRows = known.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.label.localeCompare(b.label, 'pl'))
    .map((t) => {
      const n = counts.get(t.id) ?? 0;
      const statuses = (statusByTag.get(t.id) ?? []).map((s) =>
        `<span class="${s.status === STATUS_APPROVED ? 'text-success' : s.status === STATUS_PENDING ? 'text-warning' : 'text-danger'}">${s.status}: ${s.n}</span>`).join(' · ');
      const pctTag = nTagged ? Math.round((n / nTagged) * 100) : 0;
      const pctAll = nTotal ? Math.round((n / nTotal) * 100) : 0;
      return `<tr>
        <td><span class="badge bg-primary-lt text-primary">${esc(t.label)}</span> ${t.custom ? pill('custom', 'muted') : pill('kanon', 'ok')}</td>
        <td>${n}</td><td>${pctTag}%</td><td>${pctAll}%</td><td class="text-secondary">${statuses || '—'}</td></tr>`;
    }).join('');

  const msgHtml = msg === 'added' ? '<div class="alert alert-success">Tag dodany.</div>'
    : msg === 'dup' ? '<div class="alert alert-warning">Tag już istnieje.</div>'
    : msg === 'invalid' ? '<div class="alert alert-warning">Nieprawidłowa nazwa taga.</div>' : '';

  const scopeLabel = allHistory ? 'cała historia' : `ostatnie ${ACTIVE_PAST_DAYS} dni + nadchodzące`;
  const scopeToggleHref = allHistory ? '/admin/tags' : '/admin/tags?scope=all';
  const scopeToggleLabel = allHistory ? 'Tylko aktywne okno' : 'Pokaż całą historię';

  const header = pageHeader({
    pretitle: 'Panel · Taksonomia',
    title: 'Tagi',
    subtitle: `<div class="text-secondary mt-1">${nTotal} eventów · ${nTagged} z tagiem (${pctTagged}%) · ${customRows.length} tagów własnych · zakres: <strong>${scopeLabel}</strong></div>`,
    actions: `<div class="btn-list">
      <a class="btn btn-outline-secondary" href="${scopeToggleHref}">${icon('clock')} ${scopeToggleLabel}</a>
      <a class="btn btn-outline-secondary" href="/admin/events">${icon('calendar-event')} Moderacja</a>
      <a class="btn btn-primary" href="#ppTagAdd" data-bs-toggle="collapse">${icon('plus')} Dodaj tag</a>
    </div>`,
  });

  const chartsRow = `<div class="row row-cards mb-3">
    <div class="col-12 col-lg-7">
      ${card({
        header: cardHeader({ title: 'Rozkład tagów' }),
        body: `<div class="row">
          <div class="col"><div id="pp-chart-tag-dist" class="position-relative"></div></div>
          <div class="col-md-auto">
            <div class="divide-y divide-y-fill">
              <div class="px-3"><div class="text-secondary"><span class="status-dot bg-primary me-1"></span>Filmy</div><div class="h2">${filmy} · ${nTagged ? Math.round((filmy / nTagged) * 100) : 0}%</div></div>
              <div class="px-3"><div class="text-secondary"><span class="status-dot bg-success me-1"></span>Meetup</div><div class="h2">${meetup}</div></div>
              <div class="px-3"><div class="text-secondary"><span class="status-dot bg-azure me-1"></span>Muzyka</div><div class="h2">${muzyka}</div></div>
              <div class="px-3"><div class="text-secondary"><span class="status-dot bg-purple me-1"></span>Pozostałe</div><div class="h2">${rest}</div></div>
            </div>
          </div>
        </div>`,
      })}
    </div>
    <div class="col-12 col-lg-5">
      ${card({
        header: cardHeader({ title: 'Tagi poza kinami' }),
        body: `<div id="pp-chart-tag-noncinema" class="position-relative"></div>
          <div class="text-secondary fs-5 mt-2">kina (helios/cinemacity/multikino) zawsze trafiają do <strong>filmy</strong> — ten wykres pokazuje resztę.</div>`,
      })}
    </div>
  </div>`;

  const reorder = card({
    class: 'mb-3',
    header: cardHeader({
      title: 'Kolejność tagów',
      actions: `<button class="btn btn-sm btn-primary" type="button" onclick="ppTagOrderSave()">${icon('check')} Zapisz kolejność</button>`,
    }),
    body: `<div class="text-secondary fs-5 mb-3">Przeciągnij tagi, aby ustalić kolejność chipów w aplikacji i w panelu (kolejność = pozycja na liście). Zapisz przyciskiem wyżej.</div>
      <div id="ppTagOrder" class="list-group list-group-flush">
        ${catalog.map((t, i) => `<div class="list-group-item d-flex align-items-center gap-2" data-id="${esc(t.id)}">
          <span class="text-secondary cursor-grab" title="Przeciągnij" style="cursor:grab">${icon('more-horizontal')}</span>
          <span class="badge bg-primary-lt text-primary">${esc(t.label)}</span>
          ${CANONICAL_TAG_SET.has(t.id) ? pill('kanon', 'ok') : pill('custom', 'muted')}
          <span class="text-muted fs-5 ms-auto" data-n>${i + 1}</span>
        </div>`).join('')}
      </div>`,
  });

  const body = `${header}${msgHtml}
  <div class="collapse mb-3" id="ppTagAdd">${addTag}</div>
  ${kpi}${coverage}${chartsRow}${reorder}
  ${card({
    class: 'mb-3',
    header: cardHeader({
      title: 'Rozkład per tag',
      actions: `<div class="d-flex gap-2">
        <select class="form-select form-select-sm w-auto" id="ppTagKind" onchange="ppTagRender()">
          <option value="all">Wszystkie</option><option value="canon">Kanon</option><option value="custom">Własne</option>
        </select>
        <div class="input-icon">
          <span class="input-icon-addon">${icon('search')}</span>
          <input type="search" class="form-control form-control-sm" id="ppTagSearch" placeholder="Szukaj taga…" oninput="ppTagRender()" />
        </div>
      </div>`,
    }),
    body: `<div class="row row-cards g-2" id="ppTagGrid">${gridCards}</div>
      <div class="text-secondary fs-5 mt-2" id="ppTagEmpty" style="display:none">Brak wyników.</div>`,
    footer: `<div class="card-footer">
      <a class="btn btn-sm btn-link" data-bs-toggle="collapse" href="#ppFullTable">Pełna tabela ${icon('chevron-down')}</a>
    </div>
    <div class="collapse" id="ppFullTable">
      <div class="table-responsive"><table class="table table-vcenter card-table mb-0">
        <thead><tr><th>Tag</th><th>Eventy</th><th>% z tag</th><th>% ogółem</th><th>Statusy</th></tr></thead>
        <tbody>${fullTableRows || `<tr><td colspan="5">${empty()}</td></tr>`}</tbody></table></div>
    </div>`,
  })}
  <script>window.ppTagData=${safeJson({ dist: { series: [filmy, meetup, muzyka, rest], labels: ['Filmy', 'Meetup', 'Muzyka', 'Pozostałe'] }, nonCinema: { series: nonCinemaSeries, labels: nonCinemaLabels } })};window.ppTagIdMap=${safeJson(tagIdMap)};</script>`;

  return renderPage(c, 'Tagi', '/admin/tags', body, { scripts: [APEXCHARTS_SRC, SORTABLE_SRC, staticFilePath('tags')] });
});

pageRoutes.post('/tags', async (c) => {
  const session = await requireSession(c);
  if (!session) return c.redirect('/admin/login');
  const db = c.env.DB;
  const form = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const label = String(form.label ?? '').trim();
  const id = (label || '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!label || !id) return c.redirect('/admin/tags?msg=invalid');
  if (CANONICAL_TAG_SET.has(id)) return c.redirect('/admin/tags?msg=dup');
  const exists = await db.prepare('SELECT 1 FROM admin_tags WHERE id=?').bind(id).first();
  if (exists) return c.redirect('/admin/tags?msg=dup');
  await db.prepare('INSERT INTO admin_tags (id, label, created_at) VALUES (?, ?, ?)').bind(id, label, Date.now()).run();
  return c.redirect('/admin/tags?msg=added');
});

// Persist the drag & drop order: replace tag_order with the given ids. Only ids
// that still exist in the catalog (canonical ∪ admin_tags) are kept — deleted
// tags are silently dropped and fall back to their default order.
pageRoutes.post('/tags/order', async (c) => {
  const session = await requireSession(c);
  if (!session) return c.redirect('/admin/login');
  const db = c.env.DB;
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  if (!Array.isArray(body.ids)) return c.json({ error: 'ids required' }, 400);
  const ids = body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0);
  const catalog = await tagCatalog(db);
  const valid = new Set(catalog.map((t) => t.id));
  const ordered = ids.filter((id) => valid.has(id));
  if (ordered.length === 0) return c.json({ error: 'empty' }, 400);
  const stmts = [
    db.prepare('DELETE FROM tag_order'),
    ...ordered.map((id, i) => db.prepare('INSERT INTO tag_order (tag_id, position) VALUES (?, ?)').bind(id, i)),
  ];
  await db.batch(stmts);
  return c.json({ ok: true, count: ordered.length });
});

export function registerTags(parent: Hono<{ Bindings: Env }>): void {
  parent.route('/', pageRoutes);
}
