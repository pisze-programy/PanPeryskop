import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  reconcileDay,
  RECONCILE_TIME_GUARD_MIN,
  sweepStuckRaw,
  daysReadyToReconcile,
  MAX_RAW_ATTEMPTS,
  sameEvent,
  mergeTags,
} from '../src/seed/reconcile';
import { titleTokens } from '../src/seed/core/match';
import { openLocalDb } from '../src/seed/executors/vps/localDb';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import { ProviderId } from '../src/seed/core/types';
import { warsawMidnightMs } from '../src/seed/core/dates';

interface RawRow {
  id: string; provider: string; external_id: string; title: string;
  raw_venue: string; city: string | null; canonical_venue_id: string | null;
  lat?: number | null; lng?: number | null;
  start_min: number; showtimes: string; showtime_booking: string;
  tags?: string | null;
  price_pln: number | null; is_sold_out: number; link_url: string | null;
  booking_key: string | null; status: string; winner_raw_id: string | null;
  updated_at?: number; attempts?: number;
}
interface PostRow { id: string; external_id: string; status: string; locked: boolean }

// In-memory D1 honoring the SQL it receives: status transitions apply by row id,
// posts flip to rejected, failures accumulate. Mirrors the MockDigestDB pattern.
class MockReconDB {
  raw = new Map<string, RawRow>();
  posts = new Map<string, PostRow>(); // key: external_id
  failures: unknown[] = [];
  openUnits = 0;

  seedRaw(r: Partial<RawRow> & { id: string; provider: string; external_id: string }) {
    this.raw.set(r.id, {
      title: '', raw_venue: '', city: null, canonical_venue_id: null, start_min: 0,
      showtimes: '[]', showtime_booking: '[]', price_pln: null, is_sold_out: 0,
      link_url: null, booking_key: null, status: 'raw', winner_raw_id: null,
      updated_at: 0, attempts: 0,
      ...r,
    } as RawRow);
  }

  prepare(sql: string) {
    const db = this;
    return {
      bind(...args: (string | number | null)[]) {
        return {
          async first<T>(): Promise<T | null> {
            if (sql.includes('FROM seed_units')) {
              return { n: db.openUnits } as T;
            }
            return null as T;
          },
          async all<T>(): Promise<{ results: T[] }> {
            if (sql.includes('FROM seed_raw WHERE day=')) {
              return { results: [...db.raw.values()].filter((r) => r.status === 'raw' || r.status === 'winner' || r.status === 'done') as T[] };
            }
            if (sql.includes("FROM seed_raw WHERE status='duplicate'")) {
              return { results: [...db.raw.values()].filter((r) => r.status === 'duplicate' && r.winner_raw_id !== null) as T[] };
            }
            if (sql.includes('FROM posts') && sql.includes('external_id IN (')) {
              const ids = new Set(args.map(String));
              return {
                results: [...db.posts.values()]
                  .filter((p) => ids.has(p.external_id))
                  .map((p) => ({
                    id: p.id, external_id: p.external_id,
                    geo_locked: 0, tags_locked: 0,
                    time_locked: p.locked ? 1 : 0, sold_out_locked: 0,
                  }) as T),
              };
            }
            return { results: [] as T[] };
          },
          async run(): Promise<{ meta: { changes: number } }> {
            if (sql.includes('INTO reconciliation_failures')) {
              db.failures.push({ args });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET status='winner'") && sql.includes("status='ingesting'")) {
              const cutoff = Number(args[1]);
              const cap = Number(args[2]);
              let n = 0;
              for (const r of db.raw.values()) {
                if (r.status === 'ingesting' && (r.updated_at ?? 0) < cutoff && (r.attempts ?? 0) < cap) { r.status = 'winner'; n++; }
              }
              return { meta: { changes: n } };
            }
            if (sql.includes("SET status='winner'") && sql.includes("status='error'")) {
              const cap = Number(args[1]);
              let n = 0;
              for (const r of db.raw.values()) {
                if (r.status === 'error' && (r.attempts ?? 0) < cap) { r.status = 'winner'; n++; }
              }
              return { meta: { changes: n } };
            }
            if (sql.includes("SET status='winner'")) {
              const row = db.raw.get(String(args[args.length - 1]));
              if (!row) return { meta: { changes: 0 } };
              row.status = 'winner';
              if (sql.includes('showtimes=?')) {
                const [showtimes, booking, price, sold, start] = args as [string, string, number | null, number, number];
                (row as unknown as Record<string, unknown>).showtimes = showtimes;
                (row as unknown as Record<string, unknown>).showtime_booking = booking;
                row.price_pln = price;
                row.is_sold_out = sold;
                row.start_min = start;
              }
              if (sql.includes('tags=?')) {
                row.tags = args[args.length - 3] as string | null;
              }
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET status='duplicate'")) {
              const row = db.raw.get(String(args[args.length - 1]));
              if (!row) return { meta: { changes: 0 } };
              row.status = 'duplicate';
              row.winner_raw_id = String(args[0]);
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET status='failure'")) {
              const row = db.raw.get(String(args[args.length - 1]));
              if (!row) return { meta: { changes: 0 } };
              row.status = 'failure';
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET status='rejected'")) {
              const post = [...db.posts.values()].find((p) => p.id === String(args[args.length - 1]));
              if (!post) return { meta: { changes: 0 } };
              post.status = 'rejected';
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
      },
    };
  }

  async batch(stmts: unknown[]): Promise<unknown[]> {
    return Promise.all((stmts as Array<{ run: () => Promise<unknown> }>).map((s) => s.run()));
  }
}

const DAY = '2026-09-08';

function row(over: Partial<RawRow> & { id: string; provider: string; external_id: string }): Partial<RawRow> & { id: string; provider: string; external_id: string } {
  return over;
}

test('reconcile: solo row becomes winner, empty day is a no-op', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  assert.deepEqual(await reconcileDay(db, DAY, 'b1'), { day: DAY, winners: 0, duplicates: 0, failures: 0, rejectedPosts: 0 });
  db.seedRaw(row({ id: 'r1', provider: 'kupbilecik', external_id: 'kupbilecik-1-20260908', title: 'Solo koncert', raw_venue: 'Klub X', canonical_venue_id: 'klubx', start_min: 1200, showtimes: '["20:00"]' }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.deepEqual(s, { day: DAY, winners: 1, duplicates: 0, failures: 0, rejectedPosts: 0 });
  assert.equal(db.raw.get('r1')!.status, 'winner');
});

test('reconcile: kup+ebilet same event merge, winner absorbs times/booking/price', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'rk', provider: 'kupbilecik', external_id: 'kupbilecik-1-20260908',
    title: 'Berek, czyli Upiór w Moherze', raw_venue: 'Scena Relax', canonical_venue_id: 'scenarelax',
    start_min: 960, showtimes: '["16:00","19:00"]',
    showtime_booking: JSON.stringify([
      { time: '16:00', kind: 'link', params: { url: 'https://www.kupbilecik.pl/imprezy/1/' } },
      { time: '19:00', kind: 'link', params: { url: 'https://www.kupbilecik.pl/imprezy/2/' } },
    ]),
    price_pln: 140,
  }));
  db.seedRaw(row({
    id: 're', provider: 'ebilet', external_id: 'ebilet-9-20260908',
    title: 'Berek, czyli upiór w moherze', raw_venue: 'Scena Relax', canonical_venue_id: 'scenarelax',
    start_min: 960, showtimes: '["16:00"]',
    showtime_booking: JSON.stringify([{ time: '16:00', kind: 'link', params: { url: 'https://pdt.tradedoubler.com/x' } }]),
    price_pln: 120,
  }));
  // The ebilet row already produced a post in an earlier batch (the live Berek case).
  db.posts.set('ebilet-9-20260908', { id: 'p9', external_id: 'ebilet-9-20260908', status: 'approved', locked: false });

  const s = await reconcileDay(db, DAY, 'b1');
  assert.deepEqual(s, { day: DAY, winners: 1, duplicates: 1, failures: 0, rejectedPosts: 1 });
  const winner = db.raw.get('rk')!;
  assert.equal(winner.status, 'winner');
  assert.deepEqual(JSON.parse(winner.showtimes), ['16:00', '19:00'], 'times union');
  assert.equal(JSON.parse(winner.showtime_booking).length, 2, 'booking union keeps both pages');
  assert.equal(winner.price_pln, 120, 'cheapest price survives even though ebilet lost');
  const loser = db.raw.get('re')!;
  assert.equal(loser.status, 'duplicate');
  assert.equal(loser.winner_raw_id, 'rk');
  assert.equal(db.posts.get('ebilet-9-20260908')!.status, 'rejected', 'superseded post displaced');
});

test('reconcile: time guard keeps 14:00 vs 16:00 apart; booking_key forces a merge', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  const mk = (id: string, start: number, key: string | null) => row({
    id, provider: 'kupbilecik', external_id: `kupbilecik-${id}-20260908`,
    title: 'Ten sam tytuł', raw_venue: 'Sala Y', canonical_venue_id: 'salay',
    start_min: start, showtimes: JSON.stringify([]), booking_key: key,
  });
  db.seedRaw(mk('a', 14 * 60, null));
  db.seedRaw(mk('b', 16 * 60, null));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 2, 'two hours apart stay separate');
  assert.equal(s.duplicates, 0);

  const db2 = new MockReconDB() as unknown as D1Database & MockReconDB;
  db2.seedRaw(mk('a', 14 * 60, 'kupbilecik.pl/imprezy/1/'));
  db2.seedRaw(mk('b', 16 * 60, 'kupbilecik.pl/imprezy/1/'));
  const s2 = await reconcileDay(db2, DAY, 'b1');
  assert.equal(s2.winners, 1, 'same booking page merges past the time guard');
  assert.equal(s2.duplicates, 1);
});

test('reconcile: ambiguous same-source pair goes to failures, nothing merges', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  // The documented 0.8-containment trap: two REAL concerts, same venue.
  db.seedRaw(row({
    id: 'g1', provider: 'going', external_id: 'going-1-20260908',
    title: 'Muzyka filmowa: Koncert przy świecach w plenerze',
    raw_venue: 'Park', canonical_venue_id: 'park', start_min: 1200,
  }));
  db.seedRaw(row({
    id: 'g2', provider: 'going', external_id: 'going-2-20260908',
    title: 'Bridgerton: Koncert przy świecach w plenerze',
    raw_venue: 'Park', canonical_venue_id: 'park', start_min: 1260,
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.failures, 1, 'one ambiguous pair recorded');
  assert.equal(s.winners, 0, 'nothing auto-merged');
  assert.equal(s.duplicates, 0);
  assert.equal(db.failures.length, 1);
  assert.equal(db.raw.get('g1')!.status, 'failure');
  assert.equal(db.raw.get('g2')!.status, 'failure');
});

test('reconcile: locked existing post is never auto-demoted', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'rk', provider: 'kupbilecik', external_id: 'kupbilecik-1-20260908',
    title: 'Berek, czyli Upiór w Moherze', raw_venue: 'Scena Relax',
    canonical_venue_id: 'scenarelax', start_min: 960, showtimes: '["16:00"]',
  }));
  db.seedRaw(row({
    id: 're', provider: 'ebilet', external_id: 'ebilet-9-20260908',
    title: 'Berek, czyli upiór w moherze', raw_venue: 'Scena Relax',
    canonical_venue_id: 'scenarelax', start_min: 960, showtimes: '["16:00"]',
  }));
  db.posts.set('ebilet-9-20260908', { id: 'p9', external_id: 'ebilet-9-20260908', status: 'approved', locked: true });
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.failures, 1);
  assert.equal(s.rejectedPosts, 0, 'locked post untouched');
  assert.equal(db.posts.get('ebilet-9-20260908')!.status, 'approved');
  assert.equal(db.raw.get('re')!.status, 'failure');
  assert.equal(db.raw.get('rk')!.status, 'winner');
});

test('reconcile: a done winner absorbs a late raw duplicate (one concert, one post)', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  // going already produced its post (done); ebilet lands later (raw). This is the
  // live City of the Sun / Future Palace shape.
  db.seedRaw(row({
    id: 'rg', provider: 'going', external_id: 'going-2415063',
    title: 'CITY OF THE SUN', raw_venue: 'VooDoo Club', canonical_venue_id: 'voodooclub',
    start_min: 1140, status: 'done',
  }));
  db.seedRaw(row({
    id: 're', provider: 'ebilet', external_id: 'ebilet-210286-20260929',
    title: 'CITY OF THE SUN', raw_venue: 'Voodoo Club', canonical_venue_id: 'voodooclub',
    start_min: 1200,
  }));
  db.posts.set('going-2415063', { id: 'pg', external_id: 'going-2415063', status: 'approved', locked: false });
  db.posts.set('ebilet-210286-20260929', { id: 'pe', external_id: 'ebilet-210286-20260929', status: 'approved', locked: false });

  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 0, 'a done winner is never re-opened');
  assert.equal(s.duplicates, 1);
  assert.equal(s.rejectedPosts, 1);
  assert.equal(db.raw.get('rg')!.status, 'done', 'going stays done');
  assert.equal(db.raw.get('re')!.status, 'duplicate');
  assert.equal(db.raw.get('re')!.winner_raw_id, 'rg');
  assert.equal(db.posts.get('ebilet-210286-20260929')!.status, 'rejected');
  assert.equal(db.posts.get('going-2415063')!.status, 'approved', 'winner post untouched');
});

test('reconcile: a stub canonical id mismatch does not block a real merge', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  // "Klub Hydrozagadka" and "Hydrozagadka" got different non-fuzzy stub ids; the
  // raw names match, so the two sources still fold (the live Future Palace case).
  db.seedRaw(row({
    id: 'rg', provider: 'going', external_id: 'going-2410855',
    title: 'FUTURE PALACE DEEP BLUE TOUR 2026 | Warszawa', raw_venue: 'Klub Hydrozagadka',
    canonical_venue_id: 'klubhydrozagadka', start_min: 1140, status: 'done',
  }));
  db.seedRaw(row({
    id: 'rv', provider: 'eventim', external_id: 'eventim-44973512876',
    title: 'FUTURE PALACE', raw_venue: 'Hydrozagadka', canonical_venue_id: 'hydrozagadka', start_min: 1200,
  }));
  db.posts.set('going-2410855', { id: 'pg', external_id: 'going-2410855', status: 'approved', locked: false });
  db.posts.set('eventim-44973512876', { id: 'pv', external_id: 'eventim-44973512876', status: 'approved', locked: false });

  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.duplicates, 1);
  assert.equal(s.rejectedPosts, 1);
  assert.equal(db.raw.get('rv')!.status, 'duplicate');
  assert.equal(db.posts.get('eventim-44973512876')!.status, 'rejected');
  assert.equal(db.posts.get('going-2410855')!.status, 'approved');
});

test('reconcile: a done solo row is left done, never re-opened', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({ id: 'd1', provider: 'kupbilecik', external_id: 'kup-d1', title: 'Solo', raw_venue: 'Klub X', canonical_venue_id: 'klubx', start_min: 1200, status: 'done' }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 0);
  assert.equal(db.raw.get('d1')!.status, 'done');
});

test('reconcile: idempotent re-run finds nothing left to do', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'r1', provider: 'kupbilecik', external_id: 'kupbilecik-1-20260908',
    title: 'Solo koncert', raw_venue: 'Klub X', canonical_venue_id: 'klubx', start_min: 1200,
  }));
  await reconcileDay(db, DAY, 'b1');
  const s2 = await reconcileDay(db, DAY, 'b1');
  assert.deepEqual(s2, { day: DAY, winners: 0, duplicates: 0, failures: 0, rejectedPosts: 0 });
});

test('reconcile: fuzzy venue strings still merge (candidate bucketing preserves matches)', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  // flatNorm differs ("kino muza" vs "kino muza 2") but seqRatio = 0.9 ≥ 0.8.
  db.seedRaw(row({ id: 'a', provider: 'kupbilecik', external_id: 'kup-a', title: 'Koncert Muzyczny', raw_venue: 'Kino Muza', start_min: 1200 }));
  db.seedRaw(row({ id: 'b', provider: 'ebilet', external_id: 'eb-b', title: 'Koncert Muzyczny', raw_venue: 'Kino Muza 2', start_min: 1200 }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 1, 'fuzzy venue match survived bucketing');
  assert.equal(s.duplicates, 1);
});

test('reconcile: same canonical venue id merges even with different venue strings', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({ id: 'a', provider: 'kupbilecik', external_id: 'kup-a', title: 'Koncert Muzyczny', raw_venue: 'Sala A', canonical_venue_id: 'same', start_min: 1200 }));
  db.seedRaw(row({ id: 'b', provider: 'ebilet', external_id: 'eb-b', title: 'Koncert Muzyczny', raw_venue: 'Zupelnie Inna Nazwa', canonical_venue_id: 'same', start_min: 1200 }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 1, 'canonical id is enough');
  assert.equal(s.duplicates, 1);
});

test('reconcile: time guard constant is 30 minutes', () => {
  assert.equal(RECONCILE_TIME_GUARD_MIN, 30);
});

test('sweepStuckRaw: reopens dead ingesting + retryable error, leaves fresh/at-cap alone', async () => {
  const mock = new MockReconDB();
  const db = mock as unknown as D1Database;
  mock.seedRaw({ id: 'i1', provider: 'ebilet', external_id: 'i1', status: 'ingesting', updated_at: 1, attempts: 1 });
  mock.seedRaw({ id: 'i2', provider: 'ebilet', external_id: 'i2', status: 'ingesting', updated_at: Date.now(), attempts: 1 });
  mock.seedRaw({ id: 'e1', provider: 'ebilet', external_id: 'e1', status: 'error', attempts: 1 });
  mock.seedRaw({ id: 'e2', provider: 'ebilet', external_id: 'e2', status: 'error', attempts: MAX_RAW_ATTEMPTS });
  const res = await sweepStuckRaw(db);
  assert.equal(res.reopened, 2);
  assert.equal(mock.raw.get('i1')!.status, 'winner', 'dead worker reopened');
  assert.equal(mock.raw.get('i2')!.status, 'ingesting', 'live ingesting untouched');
  assert.equal(mock.raw.get('e1')!.status, 'winner', 'retryable error reopened');
  assert.equal(mock.raw.get('e2')!.status, 'error', 'at-cap error stays terminal');
});

test('daysReadyToReconcile: a winner-only day is scheduled (E2)', async () => {
  // Minimal D1: seed_raw returns one day with a stranded winner; no open units;
  // no reconcile latch.
  const db = {
    prepare: (sql: string) => ({
      bind: () => ({
        all: async () => (sql.includes('FROM seed_raw') ? { results: [{ day: '2026-09-13', batch_id: 'b1' }] } : { results: [] }),
        first: async () => (sql.includes('FROM seed_units') ? { n: 0 } : null),
      }),
    }),
  } as unknown as D1Database;
  const out = await daysReadyToReconcile({ DB: db } as unknown as Env, '2026-09-12');
  assert.deepEqual(out, [{ day: '2026-09-13', batchId: 'b1' }], 'winner-only day is enqueued for finalize');
});

test('daysReadyToReconcile: stale reconciling latch stays eligible, fresh latch is skipped', async () => {
  const mk = (updatedAt: number) => ({
    prepare: (sql: string) => ({
      bind: () => ({
        all: async () => (sql.includes('FROM seed_raw') ? { results: [{ day: '2026-09-15', batch_id: 'b1' }] } : { results: [] }),
        first: async () => (sql.includes('FROM seed_units') ? { n: 0 }
          : sql.includes('FROM seed_days') ? { reconciling: 1, updated_at: updatedAt } : null),
      }),
    }),
  } as unknown as D1Database);
  const stale = await daysReadyToReconcile({ DB: mk(0) } as unknown as Env, '2026-09-12');
  assert.deepEqual(stale, [{ day: '2026-09-15', batchId: 'b1' }], 'stale latch (killed invocation) is re-scheduled');
  const fresh = await daysReadyToReconcile({ DB: mk(Date.now()) } as unknown as Env, '2026-09-12');
  assert.deepEqual(fresh, [], 'live latch is left alone');
});


test('sameEvent: two sources on one gig fold, though their hours differ', () => {
  const row = (provider: string, title: string, venue: string, startMin: number) => ({
    id: `${provider}-1`, provider, external_id: `${provider}-1`, title, raw_venue: venue,
    city: 'Warszawa', canonical_venue_id: 'voodooclub', start_min: startMin,
    showtimes: '[]', showtime_booking: '[]', price_pln: null, is_sold_out: 0,
    link_url: null, booking_key: null, status: 'raw', winner_raw_id: null,
  }) as unknown as Parameters<typeof sameEvent>[0];
  const tokens = (row: Parameters<typeof sameEvent>[0]) => new Set(titleTokens(row.title, row.raw_venue));

  const ebilet = row('ebilet', 'BIRDS IN ROW', 'Voodoo Club', 1200);
  const going = row('going', 'Birds in Row | Warszawa', 'VooDoo Club', 1140);
  assert.equal(sameEvent(ebilet, tokens(ebilet), going, tokens(going)), true, '60 min apart, one gig');

  const later = row('going', 'Birds in Row | Warszawa', 'VooDoo Club', 1400);
  assert.equal(sameEvent(ebilet, tokens(ebilet), later, tokens(later)), false, '140 min apart, two gigs');

  const same = row('ebilet', 'BIRDS IN ROW', 'Voodoo Club', 1200);
  const otherShow = row('ebilet', 'BIRDS IN ROW', 'Voodoo Club', 1260);
  assert.equal(sameEvent(same, tokens(same), otherShow, tokens(otherShow)), false, 'same source keeps the tight guard');
});

test('reconcile: overlapping showtimes merge even when start_min differs by >90 min', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'k1', provider: 'kupbilecik', external_id: 'kup-1',
    title: 'Balet Dziadek do orzechów', raw_venue: 'Palladium',
    lat: 52.231, lng: 21.013, start_min: 720, showtimes: '["12:00","15:00","17:30"]',
  }));
  db.seedRaw(row({
    id: 'g1', provider: 'going', external_id: 'going-1',
    title: 'Balet Dziadek do orzechów', raw_venue: 'Teatr Palladium - układ teatralny',
    lat: 52.231, lng: 21.013, start_min: 1050, showtimes: '["17:30"]',
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 1);
  assert.equal(s.duplicates, 1);
});

test('reconcile: zero-trigram building alias merges via geo bucket when co-located (<=0.15km)', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'e1', provider: 'ebilet', external_id: 'eb-1',
    title: 'ABBA – Mamma Mia! Klasycznie przy świecach', raw_venue: 'Bazar Poznański',
    lat: 52.4083, lng: 16.9296, start_min: 1140, showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 'v1', provider: 'eventim', external_id: 'ev-1',
    title: 'ABBA – Mamma Mia! Klasycznie przy świecach', raw_venue: 'Sala Biała',
    lat: 52.4083, lng: 16.9296, start_min: 1140, showtimes: '["19:00"]',
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 1);
  assert.equal(s.duplicates, 1);
});

test('reconcile: false-positive traps stay separate (0.39km different venues, 2/3 shared title, 2h gap, city-center fallback)', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 't1a', provider: 'kupbilecik', external_id: 'kup-t1a',
    title: 'Królewski Balet Klasyczny - Dziadek do orzechów', raw_venue: 'Scena Relax',
    lat: 52.2335, lng: 21.0125, start_min: 900, showtimes: '["15:00"]',
  }));
  db.seedRaw(row({
    id: 't1b', provider: 'going', external_id: 'going-t1b',
    title: 'Balet Dziadek do orzechów', raw_venue: 'Palladium',
    lat: 52.2305, lng: 21.0155, start_min: 930, showtimes: '["15:30"]',
  }));
  db.seedRaw(row({
    id: 't4a', provider: 'kupbilecik', external_id: 'kup-t4a',
    title: 'Akademia Pani Baletki: Mikołajkowa Kraina Dźwięków', raw_venue: 'Dom Technika NOT',
    lat: 54.355, lng: 18.650, start_min: 570, showtimes: '["09:30"]',
  }));
  db.seedRaw(row({
    id: 't4b', provider: 'eventim', external_id: 'ev-t4b',
    title: 'Akademia Pani Nutki', raw_venue: 'Dom Technika NOT',
    lat: 54.355, lng: 18.650, start_min: 660, showtimes: '["11:00"]',
  }));
  db.seedRaw(row({
    id: 't5a', provider: 'kupbilecik', external_id: 'kup-t5a',
    title: 'Koncert przy świecach - Love Songs', raw_venue: 'Sala Kinowa NOT',
    lat: 54.355, lng: 18.650, start_min: 1080, showtimes: '["18:00"]',
  }));
  db.seedRaw(row({
    id: 't5b', provider: 'eventim', external_id: 'ev-t5b',
    title: 'Koncert przy świecach - FilmLove', raw_venue: 'Sala Teatralna NOT',
    lat: 54.355, lng: 18.650, start_min: 1200, showtimes: '["20:00"]',
  }));
  db.seedRaw(row({
    id: 't6a', provider: 'ebilet', external_id: 'eb-t6a',
    title: 'Pół żartem', raw_venue: 'Teatr Capitol',
    lat: 52.242, lng: 21.003, start_min: 1020, showtimes: '["17:00"]',
  }));
  db.seedRaw(row({
    id: 't6b', provider: 'eventim', external_id: 'ev-t6b',
    title: 'Pół żartem', raw_venue: 'Teatr Capitol',
    lat: 52.242, lng: 21.003, start_min: 1140, showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 't7a', provider: 'ebilet', external_id: 'eb-t7a',
    title: 'Sylwester Warszawa 2026/2027', raw_venue: 'Klub Proxima',
    lat: 52.2297, lng: 21.0122, start_min: 1200, showtimes: '["20:00"]',
  }));
  db.seedRaw(row({
    id: 't7b', provider: 'eventim', external_id: 'ev-t7b',
    title: 'Sylwester Warszawa 2026/2027', raw_venue: 'Klub Hybrydy',
    lat: 52.2297, lng: 21.0122, start_min: 1200, showtimes: '["20:00"]',
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 10);
  assert.equal(s.duplicates, 0);
});

test('reconcile: distinct nearby churches and same-chain cafe branches stay separate without failures', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'c1', provider: 'eventim', external_id: 'eventim-45110867289',
    title: 'KONCERT ŚWIĄTECZNY – KOLĘDY ŚWIATA',
    raw_venue: 'Kościół św. Jana i Pawła Męczenników w Katowicach-Dąb',
    lat: 50.2649, lng: 19.0238, start_min: 1140, showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 'c2', provider: 'kupbilecik', external_id: 'kupbilecik-202834-20261225',
    title: 'Koncert Świąteczny - Kolędy Świata',
    raw_venue: 'Kościół Ewangelicko- Augsburski',
    lat: 50.258865, lng: 19.026854, start_min: 1140, showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 'm1', provider: 'meetup', external_id: 'meetup-317628887',
    title: 'Polish with native Speaking Club',
    raw_venue: 'Green Caffè Nero in Varso tower',
    lat: 52.22898, lng: 21.00018, start_min: 960, showtimes: '["16:00"]',
  }));
  db.seedRaw(row({
    id: 'm2', provider: 'meetup', external_id: 'meetup-317662343',
    title: 'English with native Speaking Club',
    raw_venue: 'Green Caffe Nero - Rondo ONZ',
    lat: 52.233807, lng: 20.998795, start_min: 1080, showtimes: '["18:00"]',
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 4);
  assert.equal(s.duplicates, 0);
  assert.equal(s.failures, 0);
});

test('mergeTags: picks first specific tags by priority order, drops inne, falls back to inne or null', () => {
  assert.deepEqual(mergeTags([{ tags: ['inne'] }, { tags: ['teatr'] }]), ['teatr']);
  assert.deepEqual(mergeTags([{ tags: ['teatr'] }, { tags: ['inne'] }]), ['teatr']);
  assert.deepEqual(mergeTags([{ tags: ['teatr', 'inne'] }, { tags: ['muzyka'] }]), ['teatr']);
  assert.deepEqual(mergeTags([{ tags: null }, { tags: ['muzyka'] }]), ['muzyka']);
  assert.deepEqual(mergeTags([{ tags: null }, { tags: ['inne'] }]), ['inne']);
  assert.equal(mergeTags([{ tags: null }, { tags: null }]), null);
  assert.equal(mergeTags([{ tags: [] }, { tags: undefined }]), null);
});

test('reconcile: Poznan Dziadek do orzechow cross-provider pair merges and preserves teatr tag', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 'rk',
    provider: 'kupbilecik',
    external_id: 'kupbilecik-200267-20261214',
    title: 'Królewski Balet Klasyczny - Dziadek do orzechów',
    raw_venue: 'Collegium Da Vinci - Aula Artis',
    city: 'Poznań',
    lat: 52.415808,
    lng: 16.931525,
    start_min: 16 * 60 + 30,
    showtimes: '["16:30","19:30"]',
    tags: '["teatr"]',
    price_pln: 140,
  }));
  db.seedRaw(row({
    id: 're',
    provider: 'ebilet',
    external_id: 'ebilet-71721-20261214',
    title: 'Dziadek do Orzechów w wykonaniu Królewskiego Baletu Klasycznego',
    raw_venue: 'Collegium Da Vinci - Aula Artis',
    city: 'Poznań',
    lat: 52.415792447393706,
    lng: 16.931606964979323,
    start_min: 16 * 60 + 30,
    showtimes: '["16:30","19:30"]',
    tags: '["inne"]',
    price_pln: 171.9,
  }));
  db.posts.set('ebilet-71721-20261214', { id: 'pe', external_id: 'ebilet-71721-20261214', status: 'approved', locked: false });

  const s = await reconcileDay(db, '2026-12-14', 'b1');
  assert.deepEqual(s, { day: '2026-12-14', winners: 1, duplicates: 1, failures: 0, rejectedPosts: 1 });
  assert.equal(db.raw.get('rk')!.status, 'winner');
  assert.equal(db.raw.get('rk')!.tags, '["teatr"]');
  assert.equal(db.raw.get('rk')!.price_pln, 140);
  assert.equal(db.raw.get('re')!.status, 'duplicate');
  assert.equal(db.raw.get('re')!.winner_raw_id, 'rk');
  assert.equal(db.posts.get('ebilet-71721-20261214')!.status, 'rejected');
});

test('reconcile: same-source inflected titles stay separate and keep ambiguousPair exact', async () => {
  const db = new MockReconDB() as unknown as D1Database & MockReconDB;
  db.seedRaw(row({
    id: 's1',
    provider: 'kupbilecik',
    external_id: 'kup-s1',
    title: 'Spektakl komediowy',
    raw_venue: 'Teatr Komedia',
    canonical_venue_id: 'teatrkomedia',
    start_min: 1140,
    showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 's2',
    provider: 'kupbilecik',
    external_id: 'kup-s2',
    title: 'Herman, Topa i Dziuba w Komedii Teatralnej',
    raw_venue: 'Teatr Komedia',
    canonical_venue_id: 'teatrkomedia',
    start_min: 1140,
    showtimes: '["19:00"]',
  }));
  db.seedRaw(row({
    id: 'e1',
    provider: 'eventim',
    external_id: 'ev-e1',
    title: 'Królewski Balet Klasyczny - Dziadek do orzechów',
    raw_venue: 'Aula Artis',
    canonical_venue_id: 'aulaartis',
    start_min: 1020,
    showtimes: '["17:00"]',
  }));
  db.seedRaw(row({
    id: 'e2',
    provider: 'eventim',
    external_id: 'ev-e2',
    title: 'Dziadek do Orzechów w wykonaniu Królewskiego Baletu Klasycznego',
    raw_venue: 'Aula Artis',
    canonical_venue_id: 'aulaartis',
    start_min: 1020,
    showtimes: '["17:00"]',
  }));
  const s = await reconcileDay(db, DAY, 'b1');
  assert.equal(s.winners, 4);
  assert.equal(s.duplicates, 0);
  assert.equal(s.failures, 0);
});

test('reconcile: SQLite reopens done winner once on tag upgrade and leaves null->inne done', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const day = '2026-12-14';
    const startMs = warsawMidnightMs(day) + 19 * 3_600_000;
    const venueSession = new VenueSession(handle.d1);
    const makeCand = (source: ProviderId, externalId: string, title: string, venue: string, tags?: string[]) => ({
      source,
      externalId,
      title,
      startMs,
      lat: 52.4158,
      lng: 16.9315,
      city: 'Poznań',
      venue,
      link: `https://example.pl/${externalId}`,
      mediaUrl: 'https://example.pl/img.webp',
      thumbUrl: 'https://example.pl/img.webp',
      times: ['19:00'],
      tags,
    });

    await writeRawRows(
      handle.d1,
      {
        day,
        batchId: 'b1',
        unitId: 'u1',
        provider: ProviderId.GOING,
        candidates: [
          makeCand(ProviderId.GOING, 'going-up-1', 'Królewski Balet Klasyczny - Dziadek do orzechów', 'Aula Artis', ['inne']),
          makeCand(ProviderId.GOING, 'going-gen-1', 'Balet Van Gogh', 'Teatr Wielki', undefined),
        ],
      },
      50,
      venueSession,
    );
    await reconcileDay(handle.d1, day, 'b1');
    handle.sqlite.prepare("UPDATE local_raw SET status = 'done' WHERE external_id IN ('going-up-1', 'going-gen-1')").run();

    await writeRawRows(
      handle.d1,
      {
        day,
        batchId: 'b2',
        unitId: 'u2',
        provider: ProviderId.KUPBILECIK,
        candidates: [
          makeCand(ProviderId.KUPBILECIK, 'kup-up-1', 'Dziadek do Orzechów w wykonaniu Królewskiego Baletu Klasycznego', 'Aula Artis', ['teatr']),
          makeCand(ProviderId.KUPBILECIK, 'kup-gen-1', 'Balet Van Gogh', 'Teatr Wielki', ['inne']),
        ],
      },
      50,
      venueSession,
    );
    const s2 = await reconcileDay(handle.d1, day, 'b2');
    assert.equal(s2.winners, 1);
    assert.equal(s2.duplicates, 2);

    const upgraded = handle.sqlite
      .prepare("SELECT status, tags FROM local_raw WHERE external_id = 'going-up-1'")
      .get() as { status: string; tags: string | null };
    assert.deepEqual({ ...upgraded }, { status: 'winner', tags: '["teatr"]' });

    const genericOnly = handle.sqlite
      .prepare("SELECT status, tags FROM local_raw WHERE external_id = 'going-gen-1'")
      .get() as { status: string; tags: string | null };
    assert.deepEqual({ ...genericOnly }, { status: 'done', tags: null });

    handle.sqlite.prepare("UPDATE local_raw SET status = 'done' WHERE external_id = 'going-up-1'").run();
    const s3 = await reconcileDay(handle.d1, day, 'b3');
    assert.equal(s3.winners, 0);
    const stillDone = handle.sqlite
      .prepare("SELECT status, tags FROM local_raw WHERE external_id = 'going-up-1'")
      .get() as { status: string; tags: string | null };
    assert.deepEqual({ ...stillDone }, { status: 'done', tags: '["teatr"]' });

    handle.sqlite.prepare("UPDATE local_raw SET tags = NULL WHERE external_id = 'going-up-1'").run();
    const s4 = await reconcileDay(handle.d1, day, 'b4');
    assert.equal(s4.winners, 1);
    const soloReopened = handle.sqlite
      .prepare("SELECT status, tags FROM local_raw WHERE external_id = 'going-up-1'")
      .get() as { status: string; tags: string | null };
    assert.deepEqual({ ...soloReopened }, { status: 'winner', tags: '["teatr"]' });
  } finally {
    handle.close();
  }
});
