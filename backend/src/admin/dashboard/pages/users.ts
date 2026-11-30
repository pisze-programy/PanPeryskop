import { CONFIG } from '../../../config/index';
// Users page: stat strip, search + activity filters, table with avatars/actions,
// ban/unban with confirm modal + toasts, Tabler pagination.
// Client logic in /admin/static/js/pages/users.js.

import { Hono } from 'hono';
import { cards, empty, esc, fmtDate, icon, initialsAvatar, pageHeader, pagination, pill, relAgo, staticFilePath } from '../../ui';
import { requireSession } from '../common';
import { renderPage } from './shared';
import { ADMIN_PAGE_SIZE } from '../../config';

const pageRoutes = new Hono<{ Bindings: Env }>();

const PROVIDER_BADGE: Record<string, string> = {
  device: 'bg-secondary-lt text-secondary',
  apple: 'bg-black text-white',
  google: 'bg-primary-lt text-primary',
};

function dotColor(ms: number | null | undefined): string {
  if (!ms) return 'status-muted';
  const diff = Date.now() - ms;
  if (diff < 7 * CONFIG.time.dayMs) return diff < CONFIG.time.dayMs ? 'status-green' : 'status-yellow';
  return 'status-muted';
}

async function loadUserActivityCounts(
  db: D1Database,
  users: Array<{ id: string; device_id: string }>,
): Promise<{ posts: Map<string, number>; views: Map<string, number> }> {
  const posts = new Map<string, number>();
  const views = new Map<string, number>();
  if (users.length === 0) return { posts, views };

  // Exclude seed user so its posts are not scanned on every page load.
  const nonSeedIds = users.filter((u) => u.device_id !== CONFIG.seed.deviceId).map((u) => u.id);
  const allIds = users.map((u) => u.id);
  const stmts: D1PreparedStatement[] = [];
  if (nonSeedIds.length > 0) {
    const ph = nonSeedIds.map(() => '?').join(',');
    stmts.push(db.prepare(`SELECT user_id, COUNT(*) AS n FROM posts WHERE user_id IN (${ph}) GROUP BY user_id`).bind(...nonSeedIds));
  }
  const vph = allIds.map(() => '?').join(',');
  stmts.push(db.prepare(`SELECT user_id, COUNT(*) AS n FROM views WHERE user_id IN (${vph}) GROUP BY user_id`).bind(...allIds));

  const res = await db.batch<{ user_id: string; n: number }>(stmts);
  const postRes = nonSeedIds.length > 0 ? res[0]?.results ?? [] : [];
  const viewRes = (nonSeedIds.length > 0 ? res[1]?.results : res[0]?.results) ?? [];
  for (const r of postRes) posts.set(r.user_id, r.n);
  for (const r of viewRes) views.set(r.user_id, r.n);
  return { posts, views };
}

pageRoutes.get('/users', async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const search = q.q ? String(q.q) : null;
  const active = String(q.active ?? '');
  const provider = q.provider ? String(q.provider) : null;
  const page = Math.max(1, parseInt(String(q.page || '1'), 10) || 1);

  const agg = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM users) AS total,
      (SELECT COUNT(*) FROM users WHERE last_seen >= ?1) AS active24h,
      (SELECT COUNT(*) FROM users WHERE last_seen >= ?2) AS active7d,
      (SELECT COUNT(*) FROM users WHERE last_seen >= ?3) AS active30d,
      (SELECT COUNT(*) FROM users u WHERE u.last_seen IS NULL
        AND NOT EXISTS (SELECT 1 FROM auth_events e WHERE e.user_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.user_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM views v WHERE v.user_id=u.id)) AS never_active,
      (SELECT COUNT(*) FROM banned_devices) AS banned`).bind(Date.now() - CONFIG.time.dayMs, Date.now() - 7 * CONFIG.time.dayMs, Date.now() - 30 * CONFIG.time.dayMs).first<{ total: number; active24h: number; active7d: number; active30d: number; never_active: number; banned: number }>();
  const provRow = await db.prepare('SELECT auth_provider, COUNT(*) n FROM users GROUP BY auth_provider').all<{ auth_provider: string; n: number }>();
  const providers = provRow.results ?? [];

  const where: string[] = [];
  const binds: unknown[] = [];
  if (search) {
    where.push("(u.device_id LIKE ? OR COALESCE(u.username,'') LIKE ?)");
    binds.push(`%${search}%`, `%${search}%`);
  }
  if (active === '24h' || active === '7d' || active === '30d') {
    const h = active === '24h' ? 24 : active === '7d' ? 168 : 720;
    where.push('u.last_seen >= ?');
    binds.push(Date.now() - h * 3600 * 1000);
  } else if (active === 'never') {
    where.push(`u.last_seen IS NULL
      AND NOT EXISTS (SELECT 1 FROM auth_events e WHERE e.user_id=u.id)
      AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.user_id=u.id)
      AND NOT EXISTS (SELECT 1 FROM views v WHERE v.user_id=u.id)`);
  }
  if (provider) { where.push('u.auth_provider = ?'); binds.push(provider); }
  const whereSql = where.length ? ' AND ' + where.join(' AND ') : '';

  const [rows, cnt] = await Promise.all([
    db.prepare(`SELECT u.id, u.device_id, u.username, u.auth_provider, u.role, u.created_at, u.last_seen, u.avatar_key,
        b.reason AS ban_reason, (b.device_id IS NOT NULL) AS banned
      FROM users u LEFT JOIN banned_devices b ON b.device_id=u.device_id
      WHERE 1=1${whereSql}
      ORDER BY (u.last_seen IS NULL), u.last_seen DESC, u.created_at DESC LIMIT ? OFFSET ?`).bind(...binds, ADMIN_PAGE_SIZE, (page - 1) * ADMIN_PAGE_SIZE).all<any>(),
    db.prepare(`SELECT COUNT(*) n FROM users u WHERE 1=1${whereSql}`).bind(...binds).first<{ n: number }>(),
  ]);
  const total = cnt?.n ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  const rawResults = (rows.results ?? []) as any[];
  const activity = await loadUserActivityCounts(db, rawResults);
  const results = rawResults.map((u) => ({
    ...u,
    is_seed: u.device_id === CONFIG.seed.deviceId,
    post_count: activity.posts.get(u.id) ?? 0,
    view_count: activity.views.get(u.id) ?? 0,
  }));
  const maxPosts = Math.max(1, ...results.map((u) => u.post_count));
  const maxViews = Math.max(1, ...results.map((u) => u.view_count));

  const header = pageHeader({
    pretitle: 'Panel administracyjny',
    title: 'Użytkownicy',
    actions: `<div class="page-title-actions">
      <span class="badge bg-secondary-lt text-secondary">${agg?.total ?? 0} kont</span>
      <a href="/admin/reports" class="btn btn-sm btn-outline-secondary ms-2">Raporty</a>
    </div>`,
  });

  const statRow = cards([
    { label: 'Użytkownicy', value: agg?.total ?? 0, icon: 'users' },
    { label: 'Aktywni 24 h', value: agg?.active24h ?? 0, color: 'success', icon: 'check' },
    { label: 'Aktywni 7 dni', value: agg?.active7d ?? 0, icon: 'check' },
    { label: 'Aktywni 30 dni', value: agg?.active30d ?? 0, icon: 'check' },
    { label: 'Nigdy nieaktywni', value: agg?.never_active ?? 0, color: (agg?.never_active ?? 0) ? 'warning' : '', icon: 'x' },
    { label: 'Zbanowani', value: agg?.banned ?? 0, color: (agg?.banned ?? 0) ? 'danger' : '', icon: 'ban' },
  ]);

  const provOpts = `<option value="">Wszyscy</option>` + providers.map((p) =>
    `<option value="${esc(p.auth_provider)}" ${provider === p.auth_provider ? 'selected' : ''}>${esc(p.auth_provider)} (${p.n})</option>`).join('');

  const seg = (label: string, value: string) =>
    `<input type="radio" class="segmented-input" name="active" value="${value}" id="act-${value || 'all'}" ${active === value ? 'checked' : ''} onchange="this.form.submit()">
     <label class="segmented-item" for="act-${value || 'all'}">${label}</label>`;

  const filterBar = `<div class="card mb-3"><div class="card-body">
    <form method="get" action="/admin/users" class="row g-3 align-items-end">
      <div class="col-12 col-md-5">
        <label class="form-label">Szukaj</label>
        <div class="input-icon">
          <input type="search" name="q" value="${esc(search || '')}" class="form-control" placeholder="device_id lub username…" autocomplete="off" oninput="ppSearchDebounce(this)">
          <span class="input-icon-addon">${icon('search')}</span>
        </div>
        <div class="form-hint">Szuka po device_id oraz nazwie użytkownika.</div>
      </div>
      <div class="col-12 col-md-5">
        <label class="form-label">Aktywność</label>
        <div class="segmented" role="group" aria-label="Filtr aktywności">
          ${seg('Wszyscy', '')}${seg('24 h', '24h')}${seg('7 dni', '7d')}${seg('30 dni', '30d')}${seg('Nigdy', 'never')}
        </div>
      </div>
      <div class="col-6 col-md-2"><label class="form-label">Provider</label><select name="provider" class="form-select" onchange="this.form.submit()">${provOpts}</select></div>
      <div class="col-12"><a class="btn btn-outline-secondary" href="/admin/users">Wyczyść</a></div>
    </form>
  </div></div>`;

  const pageHref = (p: number) => {
    const qs = new URLSearchParams();
    if (search) qs.set('q', search);
    if (active) qs.set('active', active);
    if (provider) qs.set('provider', provider);
    qs.set('page', String(p));
    return `/admin/users?${qs}`;
  };

  const rowsHtml = results.map((u) => {
    const avatar = u.avatar_key
      ? `<span class="avatar avatar-sm"><img src="/media/${esc(u.avatar_key)}" alt="" onerror="this.closest('.avatar').classList.add('bg-secondary-lt')" /></span>`
      : initialsAvatar(u.username || u.device_id, u.id);
    const providerBadge = PROVIDER_BADGE[u.auth_provider]
      ? `<span class="badge ${PROVIDER_BADGE[u.auth_provider]}">${esc(u.auth_provider)}</span>` : esc(u.auth_provider);
    const banBtn = u.banned
      ? `<button class="btn btn-sm btn-outline-success pp-ban" data-id="${esc(u.id)}" data-device="${esc(u.device_id)}" data-action="unban">Odbanuj</button>`
      : `<button class="btn btn-sm btn-outline-danger pp-ban" data-id="${esc(u.id)}" data-device="${esc(u.device_id)}" data-action="ban">Banuj</button>`;
    return `<tr>
      <td>
        <div class="d-flex align-items-center gap-3">
          ${avatar}
          <div class="lh-1">
            <div class="fw-semibold">${esc(u.username || '—')}${u.role === 'admin' ? `<span class="badge bg-primary-lt text-primary ms-1">admin</span>` : ''}</div>
            <div class="text-secondary font-monospace fs-6">${esc(u.device_id)}</div>
          </div>
        </div>
      </td>
      <td>${providerBadge}</td>
      <td>${fmtDate(u.created_at)}</td>
      <td><span class="status ${dotColor(u.last_seen)}"><span class="status-dot"></span>${relAgo(u.last_seen)}</span></td>
      <td><div class="d-flex flex-column">
        <span class="fw-semibold">${u.is_seed ? '—' : u.post_count}</span>
        <div class="progress progress-sm w-100" style="max-width:6rem"><div class="progress-bar" style="width:${u.is_seed ? 0 : Math.round((u.post_count / maxPosts) * 100)}%"></div></div></div></td>
      <td><div class="d-flex flex-column">
        <span class="fw-semibold">${u.view_count}</span>
        <div class="progress progress-sm w-100" style="max-width:6rem"><div class="progress-bar" style="width:${Math.round((u.view_count / maxViews) * 100)}%"></div></div></div></td>
      <td>${u.banned ? `<span class="badge bg-danger-lt text-danger" title="${esc(u.ban_reason || '')}">BAN</span>` : `<span class="badge bg-success-lt text-success">ok</span>`}</td>
      <td class="text-end">${banBtn}</td></tr>`;
  }).join('');

  const emptyRow = `<tr><td colspan="8">${empty({
    icon: icon('users'),
    title: 'Brak wyników',
    subtitle: search ? `Nie znaleziono użytkownika „${esc(search)}”.` : 'Żaden użytkownik nie pasuje do wybranego filtra.',
    action: '<a class="btn btn-primary" href="/admin/users">Wyczyść filtry</a>',
  })}</td></tr>`;

  const from = total === 0 ? 0 : (page - 1) * ADMIN_PAGE_SIZE + 1;
  const to = Math.min(page * ADMIN_PAGE_SIZE, total);
  const pagerFooter = totalPages > 1
    ? `<div class="card-footer d-flex align-items-center justify-content-between flex-wrap gap-2">
        <span class="text-secondary">Pokazano ${from}–${to} z ${total}</span>
        ${pagination(page, totalPages, pageHref)}
      </div>` : '';

  const body = `${header}${statRow}${filterBar}
  <div class="card">
    <div class="card-header"><h3 class="card-title">Użytkownicy</h3>
      <div class="ms-auto text-secondary">${total} wyników · strona ${page} / ${totalPages}</div></div>
    <div class="table-responsive"><table class="table table-vcenter card-table">
      <thead><tr><th>Użytkownik</th><th>Provider</th><th>Utworzony</th><th>Ostatnia aktywność</th><th>Posty</th><th>Obejrzane</th><th>Status</th><th class="w-1"></th></tr></thead>
      <tbody>${rowsHtml || emptyRow}</tbody></table></div>
    ${pagerFooter}
  </div>
  <div class="modal fade" id="ppBanModal" tabindex="-1">
    <div class="modal-dialog modal-dialog-centered modal-blur">
      <div class="modal-content">
        <div class="modal-status bg-danger" id="ppBanStatus" style="display:none"></div>
        <div class="modal-header"><h3 class="modal-title" id="ppBanTitle">Ban urządzenia</h3></div>
        <div class="modal-body">
          <p class="text-secondary">Urządzenie <code class="font-monospace" id="ppBanDevice"></code></p>
          <div class="mb-3"><label class="form-label">Powód (opcjonalnie)</label>
            <textarea id="ppBanReason" class="form-control" rows="2" placeholder="np. naruszenie treści (raport)"></textarea></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" onclick="ppBanClose()">Anuluj</button>
          <button type="button" class="btn btn-danger" onclick="ppBanConfirm()">Banuj</button>
        </div>
      </div>
    </div>
  </div>
  <script src="${staticFilePath('users')}"></script>`;

  return renderPage(c, 'Użytkownicy', '/admin/users', body, { scripts: [staticFilePath('users')] });
});

// Ban / unban — cookie-auth (session), in-place JSON like the events page.
pageRoutes.post('/users/:id/ban', async (c) => {
  const session = await requireSession(c);
  if (!session) return c.json({ error: 'Unauthorized' }, 401);
  const db = c.env.DB;
  const id = c.req.param('id');
  const u = await db.prepare('SELECT device_id FROM users WHERE id=?').bind(id).first<{ device_id: string }>();
  if (!u) return c.json({ error: 'User not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
  await db.prepare(
    'INSERT INTO banned_devices (device_id, reason, banned_at) VALUES (?,?,?) ON CONFLICT(device_id) DO UPDATE SET reason=excluded.reason'
  ).bind(u.device_id, reason, Date.now()).run();
  return c.json({ ok: true });
});

pageRoutes.post('/users/:id/unban', async (c) => {
  const session = await requireSession(c);
  if (!session) return c.json({ error: 'Unauthorized' }, 401);
  const db = c.env.DB;
  const id = c.req.param('id');
  const u = await db.prepare('SELECT device_id FROM users WHERE id=?').bind(id).first<{ device_id: string }>();
  if (!u) return c.json({ error: 'User not found' }, 404);
  await db.prepare('DELETE FROM banned_devices WHERE device_id=?').bind(u.device_id).run();
  return c.json({ ok: true });
});

export function registerUsers(parent: Hono<{ Bindings: Env }>): void {
  parent.route('/', pageRoutes);
}
