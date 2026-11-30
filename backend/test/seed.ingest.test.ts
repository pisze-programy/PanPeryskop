import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestWinnerRow, ingestWinnerBatch, RawWinnerRow } from '../src/seed/pipeline/queue/ingest';
import { fallbackSeedGeo } from '../src/seed/core/geo';
import { VenueSession } from '../src/seed/venues/venueStore';
import type { SeedProvider } from '../src/seed/core/types';

const DAY = '2026-09-08';
// 16:00 Warsaw (CEST) on DAY.
const START_MIN = 16 * 60;

// Minimal valid WEBP (RIFF....WEBP) for detectMediaType.
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3]);

interface MockPost {
  id: string; external_id: string; status: string; lat: number; lng: number;
  description: string; media_key: string | null; thumb_key: string | null;
  external_media_url?: string | null; external_thumb_url?: string | null;
  link_url: string | null; showtimes: string | null; showtime_booking: string | null;
  price_pln: number | null;
}
interface MockRaw { id: string; status: string; post_id: string | null; reason: string | null; attempts: number }

// In-memory D1 + R2. Unknown SQL throws: the ingest must touch nothing else
// (in particular, no Nominatim — geo tests stay hermetic).
class MockIngestDB {
  venues = new Map<string, { lat: number | null; lng: number | null }>();
  posts = new Map<string, MockPost>(); // key: external_id
  raws = new Map<string, { status: string; post_id: string | null; reason: string | null; attempts: number }>();
  rules: { id: string; pattern: string | null; venue: string | null; partner_id: string | null; partner_name: string | null; active: number }[] = [];
  failVenueIds = new Set<string>();
  failBatch = false;
  batchSizes: number[] = [];

  prepare(sql: string) {
    const db = this;
    const all = async <T>(): Promise<{ results: T[] }> => {
      if (sql.includes('FROM event_blacklist')) {
        return { results: db.rules as T[] };
      }
      throw new Error(`unexpected all(): ${sql.slice(0, 80)}`);
    };
    return {
      all,
      bind(...args: (string | number | null | boolean)[]) {
        return {
          async first<T>(): Promise<T | null> {
            if (sql.includes('FROM venues WHERE id = ?')) {
              return db.lookupVenueFirst(String(args[0])) as T;
            }
            if (sql.includes('FROM posts WHERE external_id=?')) {
              const p = db.posts.get(String(args[0]));
              return (p ? { id: p.id, media_key: p.media_key, thumb_key: p.thumb_key } : null) as T;
            }
            throw new Error(`unexpected first(): ${sql.slice(0, 80)}`);
          },
          async all<T>(): Promise<{ results: T[] }> {
            if (sql.includes('FROM event_blacklist')) {
              return { results: db.rules as T[] };
            }
            if (sql.includes('FROM posts WHERE external_id IN')) {
              const ids = new Set(args.map(String));
              const hits = [...db.posts.values()]
                .filter((p) => ids.has(p.external_id))
                .map((p) => ({ id: p.id, external_id: p.external_id, media_key: p.media_key, thumb_key: p.thumb_key }));
              return { results: hits as T[] };
            }
            throw new Error(`unexpected all(): ${sql.slice(0, 80)}`);
          },
          async run(): Promise<{ meta: { changes: number } }> {
            if (sql.includes('INSERT INTO posts (')) {
              const [id, , , lat, lng, description, status, mediaKey, thumbKey, extMedia, extThumb, , , , , linkUrl, , externalId, , , showtimes, booking, , partnerId, partnerName, price] = args as [
                string, string, string, number, number, string, string, string | null, string | null,
                string | null, string | null, number, string, number, string, string | null, string | null, string,
                number, string | null, string | null, string | null, string | null, string | null, string | null, number | null,
              ];
              db.posts.set(String(externalId), {
                id, external_id: String(externalId), status, lat, lng, description,
                media_key: mediaKey, thumb_key: thumbKey,
                external_media_url: extMedia, external_thumb_url: extThumb,
                link_url: linkUrl, showtimes, showtime_booking: booking, price_pln: price,
              });
              return { meta: { changes: 1 } };
            }
            if (sql.includes('UPDATE posts')) {
              return db.applyPostUpdate(args);
            }
            if (sql.includes('INSERT INTO grid_cells')) return { meta: { changes: 1 } };
            if (sql.includes('UPDATE seed_raw SET')) {
              return db.applySeedRawUpdate(sql, args);
            }
            throw new Error(`unexpected run(): ${sql.slice(0, 80)}`);
          },
        };
      },
    };
  }

  private lookupVenueFirst(id: string): { lat: number | null; lng: number | null } | null {
    if (this.failVenueIds.has(id)) throw new Error(`venue lookup failed for ${id}`);
    const v = this.venues.get(id);
    return v ? { lat: v.lat, lng: v.lng } : null;
  }

  private applyPostUpdate(args: (string | number | null | boolean)[]): { meta: { changes: number } } {
    const postId = String(args[args.length - 1]);
    const p = [...this.posts.values()].find((x) => x.id === postId);
    if (!p) return { meta: { changes: 0 } };
    const [, lat, lng, description, mediaKey, thumbKey, extMedia, extThumb] = args as
      [string, number, number, string, string | null, string | null, string | null, string | null];
    p.lat = lat;
    p.lng = lng;
    p.description = description;
    p.media_key = mediaKey ?? p.media_key;
    p.thumb_key = thumbKey ?? p.thumb_key;
    p.external_media_url = extMedia;
    p.external_thumb_url = extThumb;
    p.link_url = args[10] as string | null;
    p.status = args[13] as string;
    p.showtimes = args[16] as string | null;
    p.showtime_booking = args[17] as string | null;
    p.price_pln = args[21] as number | null;
    return { meta: { changes: 1 } };
  }

  private applySeedRawUpdate(sql: string, args: (string | number | null | boolean)[]): { meta: { changes: number } } {
    const id = String(args[args.length - 1]);
    if (!this.raws.has(id)) this.raws.set(id, { status: 'winner', post_id: null, reason: null, attempts: 0 });
    const r = this.raws.get(id)!;
    if (sql.includes("AND status='winner'") && r.status !== 'winner') return { meta: { changes: 0 } };
    if (sql.includes("status='ingesting'")) {
      r.status = 'ingesting';
      r.attempts += 1;
      return { meta: { changes: 1 } };
    }
    if (sql.includes("status='duplicate'")) {
      r.status = 'duplicate';
      r.reason = String(args[0]);
      return { meta: { changes: 1 } };
    }
    if (sql.includes("status='done'")) {
      r.status = 'done';
      r.post_id = String(args[0]);
      return { meta: { changes: 1 } };
    }
    if (sql.includes("status='error'")) {
      r.status = 'error';
      r.reason = String(args[0]);
      this.applyErrorAttempts(sql, r);
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 1 } };
  }

  private applyErrorAttempts(sql: string, r: { attempts: number }): void {
    if (sql.includes('attempts=attempts+1')) {
      r.attempts += 1;
      return;
    }
    const fixed = /attempts=(\d+)/.exec(sql);
    if (fixed) r.attempts = Number(fixed[1]);
  }

  async batch(stmts: Array<{ run: () => Promise<unknown> }>): Promise<unknown[]> {
    this.batchSizes.push(stmts.length);
    if (this.failBatch) throw new Error('D1 batch conflict');
    const out: unknown[] = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }

  trackRaw(id: string) {
    if (!this.raws.has(id)) this.raws.set(id, { status: 'winner', post_id: null, reason: null, attempts: 0 });
  }
}

function row(over: Partial<RawWinnerRow> = {}): RawWinnerRow {
  return {
    id: 'raw1', day: DAY, batch_id: 'b1', provider: 'ebilet',
    external_id: 'ebilet-1-20260908', title: 'Berek, czyli upiór w moherze',
    raw_venue: 'Scena Relax', city: 'Warszawa', canonical_venue_id: 'scenarelax',
    start_min: START_MIN, showtimes: '["16:00","19:00"]',
    showtime_booking: JSON.stringify([
      { time: '16:00', kind: 'link', params: { url: 'https://x.pl/16' } },
      { time: '19:00', kind: 'link', params: { url: 'https://x.pl/19' } },
    ]),
    price_pln: 120, is_sold_out: 0,
    media_url: 'https://www.ebilet.pl/img/x.webp', thumb_url: null,
    link_url: 'https://www.ebilet.pl/muzyka/berek', affiliate_link: null,
    partner_id: null, partner_name: null, status: 'winner',
    ...over,
  } as RawWinnerRow;
}

function providerStub(fetchBytes: (url: string) => Promise<Uint8Array>): SeedProvider {
  return {
    id: 'ebilet', transport: 'fetch', fetchCandidates: async () => [], fetchBytes,
    scopes: ['pl'], fetchScope: async () => [],
  } as unknown as SeedProvider;
}

function envOf(db: MockIngestDB, puts: string[]): Env {
  return {
    DB: db as unknown as D1Database,
    MEDIA: { put: async (key: string) => { puts.push(key); } } as unknown as R2Bucket,
  } as unknown as Env;
}

test('ingest: a winner already claimed by another worker is skipped (no double post)', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  // Another finalize worker already moved the row to 'ingesting'.
  db.raws.set('raw1', { status: 'ingesting', post_id: null, reason: null, attempts: 1 });
  const provider = providerStub(async () => WEBP);
  const res = await ingestWinnerRow(envOf(db, []), provider, 'u1', DAY, row());
  assert.equal(res.skipped, true, 'lost the claim → skip');
  assert.equal(res.postId, null);
  assert.equal(db.posts.size, 0, 'no post when the claim is lost');
  assert.equal(db.raws.get('raw1')!.status, 'ingesting', 'owner keeps the row');
});

test('ingest: canonical venue hit → approved post with merged fields, row done', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  let fetches = 0;
  const provider = providerStub(async () => { fetches += 1; return WEBP; });
  const puts: string[] = [];

  const res = await ingestWinnerRow(envOf(db, puts), provider, 'u1', DAY, row());
  assert.equal(res.skipped, false);
  assert.equal(res.pendingGeo, false);
  assert.ok(res.postId);
  assert.equal(fetches, 0, 'hotlink: media is not downloaded');
  assert.deepEqual(puts, [], 'hotlink: no R2 copy');
  assert.equal(db.posts.get('ebilet-1-20260908')!.external_media_url, 'https://www.ebilet.pl/img/x.webp', 'external URL stored');
  assert.equal(db.posts.get('ebilet-1-20260908')!.external_thumb_url, null, 'no thumb → NULL, not substituted with media');

  const post = db.posts.get('ebilet-1-20260908')!;
  assert.equal(post.status, 'approved');
  assert.equal(post.lat, 52.23, 'canonical venue coords, no geocoder involved');
  assert.ok(post.description.includes('16:00') && post.description.includes('Scena Relax'));
  assert.equal(post.showtimes, '["16:00","19:00"]', 'merged showtimes stored');
  assert.equal(post.price_pln, 120);
  assert.equal(post.link_url, 'https://www.ebilet.pl/muzyka/berek');
  assert.equal(db.raws.get('raw1')!.status, 'done', 'winner row marked done');
  assert.equal(db.raws.get('raw1')!.post_id, res.postId, 'row points at its post');
});

test('ingest: re-run is a no-op — same post, no second download', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  let fetches = 0;
  const provider = providerStub(async () => { fetches += 1; return WEBP; });
  const env = envOf(db, []);
  const first = await ingestWinnerRow(env, provider, 'u1', DAY, row());
  // Simulate the status flip the real UPDATE would have applied.
  const second = await ingestWinnerRow(env, provider, 'u1', DAY, { ...row(), status: 'done' } as RawWinnerRow);
  assert.equal(second.skipped, true);
  assert.equal(second.postId, first.postId, 'same post id, no duplicate');
  assert.equal(fetches, 0, 'hotlink: no download');
  assert.equal(db.posts.size, 1);
});

test('ingest: no venue but a known city → city-center fallback, APPROVED', async () => {
  const db = new MockIngestDB();
  const provider = providerStub(async () => WEBP);
  const res = await ingestWinnerRow(
    envOf(db, []), provider, 'u1', DAY,
    row({ raw_venue: '', canonical_venue_id: null, city: 'Warszawa' }),
  );
  const fb = fallbackSeedGeo('Warszawa');
  const post = db.posts.get('ebilet-1-20260908')!;
  assert.equal(res.pendingGeo, false);
  assert.equal(post.status, 'approved');
  assert.equal(post.lat, fb.lat);
  assert.equal(post.lng, fb.lng);
});

test('ingest: unknown city → 0,0 pin, PENDING, never shown', async () => {
  const db = new MockIngestDB();
  const provider = providerStub(async () => WEBP);
  const res = await ingestWinnerRow(
    envOf(db, []), provider, 'u1', DAY,
    row({ raw_venue: '', canonical_venue_id: null, city: null }),
  );
  const post = db.posts.get('ebilet-1-20260908')!;
  assert.equal(res.pendingGeo, true);
  assert.equal(post.status, 'pending');
  assert.equal(post.lat, 0);
  assert.equal(post.lng, 0);
});

test('ingest: blacklist match drops the row before any download', async () => {
  const db = new MockIngestDB();
  db.rules.push({ id: 'bl', pattern: 'Berek, czyli upiór', venue: '', partner_id: '', partner_name: '', active: 1 });
  let fetches = 0;
  const provider = providerStub(async () => { fetches += 1; return WEBP; });
  const res = await ingestWinnerRow(envOf(db, []), provider, 'u1', DAY, row());
  assert.equal(res.skipped, true);
  assert.equal(res.postId, null);
  assert.equal(fetches, 0, 'no media fetch for blacklisted rows');
  assert.equal(db.posts.size, 0, 'no post created');
});

test('ingest: existing post reuses media, updates in place', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  db.posts.set('ebilet-1-20260908', {
    id: 'oldpost', external_id: 'ebilet-1-20260908', status: 'approved',
    lat: 0, lng: 0, description: 'stale', media_key: 'posts/oldpost/media.webp',
    thumb_key: null, link_url: 'https://old.example/', showtimes: null,
    showtime_booking: null, price_pln: null,
  });
  let fetches = 0;
  const provider = providerStub(async () => { fetches += 1; return WEBP; });
  const res = await ingestWinnerRow(envOf(db, []), provider, 'u1', DAY, row());
  assert.equal(res.postId, 'oldpost', 'same post id, no duplicate');
  assert.equal(fetches, 0, 'stored media reused, origin untouched');
  const post = db.posts.get('ebilet-1-20260908')!;
  assert.equal(post.media_key, 'posts/oldpost/media.webp');
  assert.ok(post.description.includes('Scena Relax'), 'content refreshed');
  assert.equal(post.showtimes, '["16:00","19:00"]');
});

function hotlinkProvider(id: string, resolveLink?: SeedProvider['resolveLink']): SeedProvider {
  return {
    id,
    transport: 'fetch',
    fetchCandidates: async () => [],
    fetchBytes: async () => WEBP,
    scopes: ['pl'],
    fetchScope: async () => [],
    resolveLink,
  } as unknown as SeedProvider;
}

test('ingestWinnerBatch: fast-path runs resolveLink for going/ebilet and batches D1 writes', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  let resolveCalls = 0;
  const going = hotlinkProvider('going', async (_ctx, cand) => {
    resolveCalls += 1;
    return cand.affiliateLink || cand.link;
  });
  const ebilet = hotlinkProvider('ebilet', async () => {
    throw new Error('resolveLink failed');
  });

  const rows = [
    row({
      id: 'raw-g1',
      provider: 'going',
      external_id: 'going-1-20260908',
      link_url: 'https://goingapp.pl/evt/1',
      affiliate_link: 'https://clk.tradedoubler.com/going-1',
    }),
    row({
      id: 'raw-e1',
      provider: 'ebilet',
      external_id: 'ebilet-1-20260908',
      link_url: 'https://www.ebilet.pl/evt/1',
      affiliate_link: 'https://clk.tradedoubler.com/ebilet-1',
    }),
  ];
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [going, ebilet], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 2, processed: 2 });
  assert.equal(resolveCalls, 1);
  assert.deepEqual(db.batchSizes, [4]);
  assert.equal(db.posts.get('going-1-20260908')?.link_url, 'https://clk.tradedoubler.com/going-1');
  assert.equal(db.posts.get('ebilet-1-20260908')?.link_url, 'https://www.ebilet.pl/evt/1');
  assert.equal(db.raws.get('raw-g1')?.status, 'done');
  assert.equal(db.raws.get('raw-g1')?.attempts, 0);
});

test('ingestWinnerBatch: per-row prep error increments attempts without aborting siblings', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  db.failVenueIds.add('brokenvenue');
  const ebilet = hotlinkProvider('ebilet', async (_ctx, cand) => cand.affiliateLink || cand.link);

  const rows = [
    row({ id: 'raw1', external_id: 'ebilet-1-20260908', canonical_venue_id: 'scenarelax' }),
    row({ id: 'raw2', external_id: 'ebilet-2-20260908', canonical_venue_id: 'brokenvenue' }),
    row({ id: 'raw3', external_id: 'ebilet-3-20260908', canonical_venue_id: 'scenarelax' }),
  ];
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [ebilet], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 2, processed: 3 });
  assert.equal(db.raws.get('raw1')?.status, 'done');
  assert.equal(db.raws.get('raw3')?.status, 'done');
  assert.equal(db.raws.get('raw2')?.status, 'error');
  assert.equal(db.raws.get('raw2')?.attempts, 1);
  assert.ok(db.raws.get('raw2')?.reason?.includes('brokenvenue'));
});

test('ingestWinnerBatch: unknown provider marks terminal attempts so sweepStuckRaw never reopens', async () => {
  const db = new MockIngestDB();
  const rows = [row({ id: 'raw-u', provider: 'retired-source', external_id: 'retired-1-20260908' })];
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 0, processed: 1 });
  assert.equal(db.raws.get('raw-u')?.status, 'error');
  assert.equal(db.raws.get('raw-u')?.attempts, 5);
});

test('ingestWinnerBatch: skipped rows are not counted as ingested in fast or slow paths', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  db.raws.set('fast-claimed', { status: 'ingesting', post_id: null, reason: null, attempts: 1 });
  db.raws.set('slow-claimed', { status: 'ingesting', post_id: null, reason: null, attempts: 1 });

  const ebilet = hotlinkProvider('ebilet');
  const nonHotlink = hotlinkProvider('custom-r2');
  const rows = [
    row({ id: 'fast-ok', provider: 'ebilet', external_id: 'ebilet-ok-20260908' }),
    row({ id: 'fast-claimed', provider: 'ebilet', external_id: 'ebilet-claimed-20260908' }),
    row({ id: 'slow-claimed', provider: 'custom-r2', external_id: 'custom-claimed-20260908' }),
  ];
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [ebilet, nonHotlink], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 1, processed: 3 });
  assert.equal(db.raws.get('fast-ok')?.status, 'done');
  assert.equal(db.raws.get('fast-claimed')?.status, 'ingesting');
  assert.equal(db.raws.get('slow-claimed')?.status, 'ingesting');
});

test('ingestWinnerBatch: batch failure falls back row-by-row without double-counting skipped rows', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  db.failBatch = true;
  db.raws.set('raw-claimed', { status: 'ingesting', post_id: null, reason: null, attempts: 1 });

  const ebilet = hotlinkProvider('ebilet', async (_ctx, cand) => cand.affiliateLink || cand.link);
  const rows = [
    row({
      id: 'raw-ok',
      external_id: 'ebilet-ok-20260908',
      affiliate_link: 'https://clk.tradedoubler.com/fallback',
    }),
    row({ id: 'raw-claimed', external_id: 'ebilet-claimed-20260908' }),
  ];
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [ebilet], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 1, processed: 2 });
  assert.equal(db.posts.get('ebilet-ok-20260908')?.link_url, 'https://clk.tradedoubler.com/fallback');
  assert.equal(db.raws.get('raw-ok')?.status, 'done');
  assert.equal(db.raws.get('raw-claimed')?.status, 'ingesting');
});

test('ingestWinnerBatch: flushes hotlink chunks incrementally every 25 rows', async () => {
  const db = new MockIngestDB();
  db.venues.set('scenarelax', { lat: 52.23, lng: 21.01 });
  let batchesBeforeRow26 = -1;
  const ebilet = hotlinkProvider('ebilet', async (_ctx, cand) => {
    if (cand.externalId === 'ebilet-25-20260908') batchesBeforeRow26 = db.batchSizes.length;
    return cand.link;
  });

  const rows = Array.from({ length: 26 }, (_, i) =>
    row({ id: `raw-${i}`, external_id: `ebilet-${i}-20260908` }),
  );
  const session = new VenueSession(db as unknown as D1Database);
  const res = await ingestWinnerBatch(envOf(db, []), [ebilet], 'u1', DAY, rows, [], session);

  assert.deepEqual(res, { ingested: 26, processed: 26 });
  assert.equal(batchesBeforeRow26, 1);
  assert.deepEqual(db.batchSizes, [50, 2]);
});
