import { venueSimilarity, flat } from './venueMatch';

export interface VenueRow {
  id: string;
  name: string;
  aliases: string;
  lat: number;
  lng: number;
  city: string | null;
  sources: string;
  hit_count: number;
  last_seen: number;
}

export interface VenueInput {
  name: string;
  lat: number;
  lng: number;
  city?: string | null;
  provider?: string;
  ref?: string;
}

const MATCH_THRESHOLD = 0.55;
const COORD_EPSILON = 1e-5;

export function venueKey(name: string): string {
  return flat(name);
}

function normalizeCity(city: string | null | undefined): string | null {
  return venueKey(city || '') || null;
}

export interface ResolvedVenueEntry {
  id: string | null;
  hasGeo: boolean;
}

export class VenueSession {
  private cityPools = new Map<string, VenueRow[]>();
  private citylessPool: VenueRow[] | null = null;
  private allPool: VenueRow[] | null = null;
  private geoById = new Map<string, { lat: number; lng: number } | null>();
  private canonicalStubs = new Map<string, string>();
  private pinnedIds = new Set<string>();
  readonly resolvedCache = new Map<string, ResolvedVenueEntry>();

  constructor(private db: D1Database) {}

  hasPinned(id: string): boolean {
    return this.pinnedIds.has(id);
  }

  markPinned(id: string): void {
    this.pinnedIds.add(id);
  }

  getCanonicalStub(cacheKey: string): string | undefined {
    return this.canonicalStubs.get(cacheKey);
  }

  setCanonicalStub(cacheKey: string, id: string): void {
    this.canonicalStubs.set(cacheKey, id);
  }

  async cityPool(cityNorm: string): Promise<VenueRow[]> {
    const hit = this.cityPools.get(cityNorm);
    if (hit) return hit;
    const { results } = await this.db
      .prepare('SELECT * FROM venues WHERE city = ? AND lat IS NOT NULL AND lng IS NOT NULL')
      .bind(cityNorm)
      .all<VenueRow>();
    const rows = results || [];
    this.cityPools.set(cityNorm, rows);
    this.indexGeoRows(rows);
    return rows;
  }

  async loadCitylessPool(): Promise<VenueRow[]> {
    if (this.citylessPool !== null) return this.citylessPool;
    const { results } = await this.db
      .prepare('SELECT * FROM venues WHERE city IS NULL AND lat IS NOT NULL AND lng IS NOT NULL')
      .bind()
      .all<VenueRow>();
    const rows = (results || []).filter((r) => r.city === null);
    this.citylessPool = rows;
    this.indexGeoRows(rows);
    return rows;
  }

  async loadAllPool(): Promise<VenueRow[]> {
    if (this.allPool !== null) return this.allPool;
    const { results } = await this.db
      .prepare('SELECT * FROM venues WHERE lat IS NOT NULL AND lng IS NOT NULL')
      .bind()
      .all<VenueRow>();
    const rows = results || [];
    this.allPool = rows;
    this.indexGeoRows(rows);
    return rows;
  }

  async upsertPool(cityNorm: string | null): Promise<VenueRow[]> {
    if (!cityNorm) return this.loadAllPool();
    const [cityRows, citylessRows] = await Promise.all([this.cityPool(cityNorm), this.loadCitylessPool()]);
    return [...cityRows, ...citylessRows];
  }

  async resolvePool(cityNorm: string | null): Promise<VenueRow[]> {
    if (!cityNorm) return this.loadAllPool();
    return this.cityPool(cityNorm);
  }

  async lookupGeoById(id: string): Promise<{ lat: number; lng: number } | null> {
    if (this.geoById.has(id)) return this.geoById.get(id) ?? null;
    const hit = await this.db
      .prepare('SELECT lat, lng FROM venues WHERE id = ?')
      .bind(id)
      .first<{ lat: number | null; lng: number | null }>();
    const coords = typeof hit?.lat === 'number' && typeof hit?.lng === 'number'
      ? { lat: hit.lat, lng: hit.lng }
      : null;
    this.geoById.set(id, coords);
    return coords;
  }

  rememberVenue(row: VenueRow): void {
    this.geoById.set(row.id, { lat: row.lat, lng: row.lng });
    this.syncCityPools(row);
    if (this.allPool !== null) upsertInPool(this.allPool, row);
  }

  private syncCityPools(row: VenueRow): void {
    if (row.city) {
      this.rememberCityRow(row.city, row);
      return;
    }
    if (this.citylessPool !== null) upsertInPool(this.citylessPool, row);
  }

  private rememberCityRow(city: string, row: VenueRow): void {
    const pool = this.cityPools.get(city);
    if (pool) upsertInPool(pool, row);
    if (this.citylessPool !== null) removeFromPool(this.citylessPool, row.id);
  }

  private indexGeoRow(r: VenueRow): void {
    if (typeof r.lat !== 'number' || typeof r.lng !== 'number') return;
    this.geoById.set(r.id, { lat: r.lat, lng: r.lng });
  }

  private indexGeoRows(rows: VenueRow[]): void {
    for (const r of rows) this.indexGeoRow(r);
  }
}

function upsertInPool(pool: VenueRow[], row: VenueRow): void {
  const idx = pool.findIndex((existing) => existing.id === row.id);
  if (idx >= 0) {
    pool[idx] = row;
    return;
  }
  pool.push(row);
}

function removeFromPool(pool: VenueRow[], id: string): void {
  const idx = pool.findIndex((existing) => existing.id === id);
  if (idx >= 0) pool.splice(idx, 1);
}

export async function pinVenue(
  db: D1Database,
  v: { id: string; name: string; lat: number; lng: number; city: string | null },
  session?: VenueSession,
): Promise<void> {
  if (session?.hasPinned(v.id)) return;
  const now = Date.now();
  const cityNorm = normalizeCity(v.city);
  await db
    .prepare(
      `INSERT INTO venues (id, name, aliases, lat, lng, city, sources, hit_count, first_seen, last_seen, created_at)
       VALUES (?, ?, '[]', ?, ?, ?, '{}', 1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, lat=excluded.lat, lng=excluded.lng,
         city=excluded.city, last_seen=excluded.last_seen, hit_count=hit_count+1`,
    )
    .bind(v.id, v.name, v.lat, v.lng, cityNorm, now, now, now)
    .run();
  if (!session) return;
  session.markPinned(v.id);
  session.rememberVenue({
    id: v.id, name: v.name, aliases: '[]', lat: v.lat, lng: v.lng,
    city: cityNorm, sources: '{}', hit_count: 1, last_seen: now,
  });
}

function bestRowScore(name: string, row: VenueRow): number {
  let best = 0;
  const names = [row.name, ...safeJSON<string[]>(row.aliases, [])];
  for (const n of names) {
    best = Math.max(best, venueSimilarity(name, n));
  }
  return best;
}

function matchesCity(row: VenueRow, cityNorm: string | null): boolean {
  const rowCity = normalizeCity(row.city);
  return !cityNorm || !rowCity || rowCity === cityNorm;
}

function pickHigherScore(
  current: { row: VenueRow | null; score: number },
  candidate: VenueRow,
  name: string,
): { row: VenueRow | null; score: number } {
  const score = bestRowScore(name, candidate);
  if (score <= current.score) return current;
  return { row: candidate, score };
}

function findBestCandidate(name: string, rows: VenueRow[], cityNorm: string | null): VenueRow | null {
  const eligible = rows.filter((r) => matchesCity(r, cityNorm));
  const exactId = venueKey(name);
  const exact = eligible.find((r) => r.id === exactId);
  if (exact) return exact;
  return bestVenueMatch(name, eligible);
}

function mergeMatchedVenue(best: VenueRow, v: VenueInput, now: number): { changed: boolean; next: VenueRow } {
  const aliases = safeJSON<string[]>(best.aliases, []);
  const sameName = flat(v.name) === flat(best.name);
  const nextLat = sameName ? v.lat : best.lat;
  const nextLng = sameName ? v.lng : best.lng;
  const coordsChanged = Math.abs(nextLat - best.lat) > COORD_EPSILON || Math.abs(nextLng - best.lng) > COORD_EPSILON;
  const needsAlias = !sameName && !aliases.some((a) => flat(a) === flat(v.name));
  if (needsAlias) aliases.push(v.name);

  const prevSources = safeJSON<Record<string, string>>(best.sources, {});
  const sourceAdded = Boolean(v.provider && v.ref && prevSources[v.provider] !== v.ref);
  const nextSources = sourceAdded ? { ...prevSources, [v.provider!]: v.ref! } : prevSources;

  const prevCity = normalizeCity(best.city);
  const nextCity = prevCity ?? normalizeCity(v.city);
  const cityChanged = nextCity !== prevCity;

  const changed = coordsChanged || needsAlias || sourceAdded || cityChanged;
  return {
    changed,
    next: {
      ...best,
      lat: nextLat,
      lng: nextLng,
      aliases: JSON.stringify(aliases),
      sources: JSON.stringify(nextSources),
      city: nextCity,
      hit_count: best.hit_count + 1,
      last_seen: now,
    },
  };
}

async function updateMatchedVenue(
  db: D1Database,
  best: VenueRow,
  v: VenueInput,
  now: number,
  session?: VenueSession,
): Promise<string> {
  const { changed, next } = mergeMatchedVenue(best, v, now);
  if (!changed) return best.id;
  await db
    .prepare('UPDATE venues SET lat=?, lng=?, aliases=?, sources=?, city=?, hit_count=hit_count+1, last_seen=? WHERE id=?')
    .bind(next.lat, next.lng, next.aliases, next.sources, next.city, now, best.id)
    .run();
  session?.rememberVenue(next);
  return best.id;
}

export async function upsertVenue(db: D1Database, v: VenueInput, session?: VenueSession): Promise<string | null> {
  if (!v.name || typeof v.lat !== 'number' || typeof v.lng !== 'number') return null;
  const now = Date.now();
  const cityNorm = normalizeCity(v.city);
  const rows = session ? await session.upsertPool(cityNorm) : await loadUpsertPool(db, cityNorm);
  const best = findBestCandidate(v.name, rows, cityNorm);
  if (best) return updateMatchedVenue(db, best, v, now, session);

  const id = venueKey(v.name);
  const sources = JSON.stringify(v.provider && v.ref ? { [v.provider]: v.ref } : {});
  await db
    .prepare(
      `INSERT INTO venues (id, name, aliases, lat, lng, city, sources, hit_count, first_seen, last_seen, created_at)
       VALUES (?, ?, '[]', ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, city=excluded.city, last_seen=excluded.last_seen, hit_count=hit_count+1`,
    )
    .bind(id, v.name, v.lat, v.lng, cityNorm, sources, now, now, now)
    .run();
  session?.rememberVenue({
    id, name: v.name, aliases: '[]', lat: v.lat, lng: v.lng,
    city: cityNorm, sources, hit_count: 1, last_seen: now,
  });
  return id;
}

async function resolveExactCityless(db: D1Database, name: string, session?: VenueSession): Promise<VenueRow | null> {
  const key = venueKey(name);
  if (session) {
    const pool = await session.loadCitylessPool();
    const hit = pool.find((r) => r.id === key);
    return hit ? bestVenueMatch(name, [hit]) : null;
  }
  const cityless = await db
    .prepare('SELECT * FROM venues WHERE city IS NULL AND id = ? AND lat IS NOT NULL AND lng IS NOT NULL')
    .bind(key)
    .first<VenueRow>();
  return cityless ? bestVenueMatch(name, [cityless]) : null;
}

export async function resolveVenueGeo(
  db: D1Database,
  name: string,
  city?: string | null,
  session?: VenueSession,
): Promise<{ lat: number; lng: number; id: string } | null> {
  if (!name) return null;
  const cityNorm = normalizeCity(city);
  const rows = session ? await session.resolvePool(cityNorm) : await loadVenuePool(db, cityNorm);
  let match = bestVenueMatch(name, rows);
  if (!match && cityNorm) {
    match = await resolveExactCityless(db, name, session);
  }
  if (!match) return null;
  return { lat: match.lat, lng: match.lng, id: match.id };
}

async function loadVenuePool(db: D1Database, cityNorm: string | null): Promise<VenueRow[]> {
  if (cityNorm) {
    const { results } = await db
      .prepare('SELECT * FROM venues WHERE city = ? AND lat IS NOT NULL AND lng IS NOT NULL')
      .bind(cityNorm)
      .all<VenueRow>();
    return results || [];
  }
  const { results } = await db
    .prepare('SELECT * FROM venues WHERE lat IS NOT NULL AND lng IS NOT NULL')
    .all<VenueRow>();
  return results || [];
}

async function loadUpsertPool(db: D1Database, cityNorm: string | null): Promise<VenueRow[]> {
  if (!cityNorm) return loadVenuePool(db, null);
  const { results } = await db
    .prepare('SELECT * FROM venues WHERE (city = ? OR city IS NULL) AND lat IS NOT NULL AND lng IS NOT NULL')
    .bind(cityNorm)
    .all<VenueRow>();
  return results || [];
}

function bestVenueMatch(name: string, rows: VenueRow[]): VenueRow | null {
  let best: { row: VenueRow | null; score: number } = { row: null, score: 0 };
  for (const r of rows) {
    best = pickHigherScore(best, r, name);
  }
  return best.row && best.score >= MATCH_THRESHOLD ? best.row : null;
}

export async function listVenues(db: D1Database, city?: string | null): Promise<{ name: string; geo: { lat: number; lng: number }; city: string | null }[]> {
  const cityNorm = normalizeCity(city);
  const { results } = cityNorm
    ? await db.prepare('SELECT name, lat, lng, city FROM venues WHERE city = ? AND lat IS NOT NULL AND lng IS NOT NULL').bind(cityNorm).all<{ name: string; lat: number; lng: number; city: string | null }>()
    : await db.prepare('SELECT name, lat, lng, city FROM venues WHERE lat IS NOT NULL AND lng IS NOT NULL').all<{ name: string; lat: number; lng: number; city: string | null }>();
  return (results || []).map((r) => ({ name: r.name, geo: { lat: r.lat, lng: r.lng }, city: r.city }));
}

export async function ensureCanonicalVenue(
  db: D1Database,
  name: string,
  city?: string | null,
  session?: VenueSession,
): Promise<string | null> {
  const clean = (name || '').trim();
  if (!clean) return null;
  const key = venueKey(clean);
  const cityNorm = normalizeCity(city);
  const stubKey = `${key}|${cityNorm ?? ''}`;
  const cached = session?.getCanonicalStub(stubKey);
  if (cached) return cached;

  const existing = await db
    .prepare('SELECT id, city FROM venues WHERE id = ?')
    .bind(key)
    .first<{ id: string; city: string | null }>();
  if (existing && (!existing.city || !cityNorm || existing.city === cityNorm)) {
    session?.setCanonicalStub(stubKey, existing.id);
    return existing.id;
  }

  const now = Date.now();
  const id = existing ? `${key}@${cityNorm}` : key;
  await db
    .prepare(
      `INSERT OR IGNORE INTO venues (id, name, aliases, lat, lng, city, sources, hit_count, first_seen, last_seen, created_at)
       VALUES (?, ?, '[]', NULL, NULL, ?, '{}', 0, ?, ?, ?)`,
    )
    .bind(id, clean, cityNorm, now, now, now)
    .run();
  session?.setCanonicalStub(stubKey, id);
  return id;
}

function safeJSON<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
