import { CONFIG } from '../../config/index';
import { runStatusCounts, seedIngestSeries, failedAdminLogins } from './seed';
import { ACTIVE_WINDOW_FUTURE_DAYS } from './events';
import { statsRange, cronInfo } from './shared';
import { STATUS_APPROVED, STATUS_PENDING, STATUS_REJECTED } from '../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../seed/core/dates';
import { CronInfo } from '../cron';

export interface OverviewWindowRow {
  day: string;
  approved: number;
  pending: number;
  rejected: number;
}
export interface SeedUnitRollup {
  total: number;
  done: number;
  failed: number;
  active: number;
  rows: number;
}
export interface OverviewData {
  users: number;
  active7d: number;
  views14: { d: string; n: number }[];
  media14: { d: string; n: number }[];
  logins14: { d: string; n: number }[];
  status: { approved: number; pending: number; rejected: number };
  window: OverviewWindowRow[];
  seedSeries: { d: string; ingested: number; errors: number }[];
  batchCounts: { status: string; n: number }[];
  failedLogins7d: number;
  errors7d: number;
  reportsOpen: number;
  banned: number;
  lastSeed: {
    batch: Record<string, unknown> | null;
    units: SeedUnitRollup | null;
  };
  cron: CronInfo;
}

const ACTIVE_WINDOW_PAST_DAYS = 7;

function addStatusCount(target: { approved: number; pending: number; rejected: number }, status: string, n: number): void {
  if (status === STATUS_APPROVED) target.approved += n;
  else if (status === STATUS_PENDING) target.pending += n;
  else if (status === STATUS_REJECTED) target.rejected += n;
}

function accumulateOverviewPostRow(
  r: { event_date: string; status: string; n: number },
  activeHorizon: string,
  today: string,
  windowEnd: string,
  statusTotals: { approved: number; pending: number; rejected: number },
  perDay: Map<string, OverviewWindowRow>,
): void {
  const count = Number(r.n ?? 0);
  if (r.event_date <= activeHorizon) {
    addStatusCount(statusTotals, r.status, count);
  }
  if (r.event_date < today || r.event_date > windowEnd) return;
  const d = perDay.get(r.event_date) ?? { day: r.event_date, approved: 0, pending: 0, rejected: 0 };
  addStatusCount(d, r.status, count);
  perDay.set(r.event_date, d);
}

export async function overviewData(env: Env, seedDaysAhead: number): Promise<OverviewData> {
  const db = env.DB;
  const now = Date.now();
  const today = todayWarsaw();
  const activeCutoff = addDaysWarsaw(today, -ACTIVE_WINDOW_PAST_DAYS);
  const activeHorizon = addDaysWarsaw(today, ACTIVE_WINDOW_FUTURE_DAYS);
  const windowEnd = addDaysWarsaw(today, seedDaysAhead);
  const maxDay = activeHorizon > windowEnd ? activeHorizon : windowEnd;
  // Omit category filter because only events have event_date, keeping the query on the covering index.
  const [users, active7d, views14, media14, logins14, seedSeries, batchCounts, failedLogins7d, errors7d, reportsOpen, banned, lastSeed, cron, postRows] = await Promise.all([
    db.prepare('SELECT COUNT(*) n FROM users').first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) n FROM users WHERE last_seen>=?').bind(now - 7 * CONFIG.time.dayMs).first<{ n: number }>(),
    statsRange(db, 'views', 'created_at', 14),
    statsRange(db, 'posts', 'created_at', 14),
    statsRange(db, 'auth_events', 'created_at', 14, " AND event='login'"),
    seedIngestSeries(db, now - 8 * CONFIG.time.dayMs),
    runStatusCounts(db),
    failedAdminLogins(db, now - 7 * CONFIG.time.dayMs),
    db.prepare('SELECT COUNT(*) n FROM client_errors WHERE created_at>=?').bind(now - 7 * CONFIG.time.dayMs).first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) n FROM reports WHERE status='open'").first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) n FROM banned_devices').first<{ n: number }>(),
    db.prepare('SELECT * FROM seed_batches ORDER BY created_at DESC LIMIT 1').first<Record<string, unknown>>(),
    cronInfo(env, db),
    db.prepare('SELECT event_date, status, COUNT(*) n FROM posts WHERE event_date >= ? AND event_date <= ? GROUP BY event_date, status')
      .bind(activeCutoff, maxDay)
      .all<{ event_date: string; status: string; n: number }>(),
  ]);

  const statusTotals = { approved: 0, pending: 0, rejected: 0 };
  const perDay = new Map<string, OverviewWindowRow>();
  for (const r of postRows?.results ?? []) {
    accumulateOverviewPostRow(r, activeHorizon, today, windowEnd, statusTotals, perDay);
  }
  const windowList: OverviewWindowRow[] = [];
  for (let i = 0; i <= seedDaysAhead; i++) {
    const day = addDaysWarsaw(today, i);
    windowList.push(perDay.get(day) ?? { day, approved: 0, pending: 0, rejected: 0 });
  }

  let units: SeedUnitRollup | null = null;
  if (lastSeed) {
    const agg = await db.prepare(
      `SELECT COUNT(*) total,
              COALESCE(SUM(CASE WHEN status='done' THEN 1 ELSE 0 END),0) done,
              COALESCE(SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END),0) failed,
              COALESCE(SUM(CASE WHEN status IN ('pending','claimed') THEN 1 ELSE 0 END),0) active,
              COALESCE(SUM(rows_written),0) rows
         FROM seed_units WHERE batch_id=?`,
    ).bind((lastSeed as { id: string }).id).first<SeedUnitRollup>();
    units = agg;
  }

  return {
    users: users?.n ?? 0,
    active7d: active7d?.n ?? 0,
    views14, media14, logins14,
    status: statusTotals,
    window: windowList,
    seedSeries, batchCounts,
    failedLogins7d: failedLogins7d ?? 0,
    errors7d: errors7d?.n ?? 0,
    reportsOpen: reportsOpen?.n ?? 0,
    banned: banned?.n ?? 0,
    lastSeed: { batch: lastSeed ?? null, units },
    cron,
  };
}

// Chart payloads + KPI numbers for the overview page (SSR embed + refresh API).
export function overviewCharts(d: OverviewData) {
  const views14 = d.views14;
  const viewsSum = views14.reduce((s, x) => s + x.n, 0);
  const viewsPrev = views14.slice(0, 7).reduce((s, x) => s + x.n, 0);
  const viewsCur = views14.slice(7).reduce((s, x) => s + x.n, 0);
  const winTotal = d.window.reduce((s, w) => s + w.approved + w.pending + w.rejected, 0);
  const winApproved = d.window.reduce((s, w) => s + w.approved, 0);
  const winPending = d.window.reduce((s, w) => s + w.pending, 0);
  const winRejected = d.window.reduce((s, w) => s + w.rejected, 0);
  const seedDone = d.batchCounts.find((b) => b.status === 'done')?.n ?? 0;
  const seedFailed = d.batchCounts.find((b) => b.status === 'failed')?.n ?? 0;
  return {
    pp: {
      activity: {
        days: views14.map((x) => x.d),
        views: views14.map((x) => x.n),
        media: d.media14.map((x) => x.n),
        logins: d.logins14.map((x) => x.n),
      },
      status: { series: [d.status.approved, d.status.pending, d.status.rejected], labels: ['Approved', 'Pending', 'Rejected'] },
      window: {
        days: d.window.map((w) => w.day),
        approved: d.window.map((w) => w.approved),
        pending: d.window.map((w) => w.pending),
        rejected: d.window.map((w) => w.rejected),
      },
      seed: { days: d.seedSeries.map((s) => s.d), ingested: d.seedSeries.map((s) => s.ingested) },
      nextCronMs: d.cron.nextRunMs,
      lastCronMs: d.cron.lastCronRunMs,
    },
    kpis: {
      users: d.users, active7d: d.active7d,
      viewsTotal: viewsSum, viewsDelta: viewsPrev > 0 ? Math.round(((viewsCur - viewsPrev) / viewsPrev) * 100) : null,
      winTotal, winApproved, winPending, winRejected,
      seedDone, seedFailed,
    },
  };
}
