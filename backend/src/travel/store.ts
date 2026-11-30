import { CONFIG, type TravelRunType, type TravelTag } from '../config/index';


export interface TravelEvent {
  provider: string;
  externalId: string;
  title: string;
  lat: number;
  lng: number;
  city: string;
  country: string;
  startMs: number;
  tag: TravelTag;
  link: string | null;
  /** Provider-specific extras as a JSON string (run distance, surface, …). */
  meta?: string | null;
}

export interface TravelManifest {
  provider: string;
  runType: TravelRunType;
  days: string[];
  events: TravelEvent[];
}

function isTravelEvent(v: unknown): v is TravelEvent {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.provider === 'string' && e.provider.length > 0 &&
    typeof e.externalId === 'string' && e.externalId.length > 0 &&
    typeof e.title === 'string' && e.title.length > 0 &&
    typeof e.city === 'string' &&
    typeof e.country === 'string' &&
    typeof e.startMs === 'number' && Number.isFinite(e.startMs) &&
    typeof e.lat === 'number' && Number.isFinite(e.lat) &&
    typeof e.lng === 'number' && Number.isFinite(e.lng) &&
    typeof e.tag === 'string' && CONFIG.travel.tags.set.has(e.tag as TravelTag) &&
    (e.link === null || typeof e.link === 'string') &&
    (e.meta === undefined || e.meta === null || typeof e.meta === 'string')
  );
}

/** A provider sometimes ships a doubly-prefixed website ("http://Http://…"),
 *  which the browser refuses. Keep one scheme and reject anything unusable. */
export function normalizeLink(link: string | null | undefined): string | null {
  const raw = (link ?? '').trim();
  if (!raw) return null;
  const stripped = raw.replace(/^(https?:\/{2,})+/i, '').replace(/^\/+/, '');
  if (!stripped || /\s/.test(stripped)) return null;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}/i.test(stripped)) return null;
  return `https://${stripped}`;
}

function appendSanitizedEvent(
  e: unknown,
  index: number,
  seen: Set<string>,
  out: TravelEvent[],
): void {
  if (!isTravelEvent(e)) throw new Error(`travel manifest row ${index} invalid`);
  const key = `${e.provider}:${e.externalId}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ ...e, link: normalizeLink(e.link) });
}

export function sanitizeManifest(manifest: TravelManifest): TravelEvent[] {
  const seen = new Set<string>();
  const out: TravelEvent[] = [];
  for (let i = 0; i < manifest.events.length; i++) {
    appendSanitizedEvent(manifest.events[i], i, seen, out);
  }
  return out;
}

export async function upsertTravelEvents(db: D1Database, events: TravelEvent[]): Promise<void> {
  const now = Date.now();
  for (let i = 0; i < events.length; i += CONFIG.travel.batchCap) {
    const chunk = events.slice(i, i + CONFIG.travel.batchCap);
    const stmts = chunk.map((e) =>
      db.prepare(
        `INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, external_id) DO UPDATE SET
           title=excluded.title, lat=excluded.lat, lng=excluded.lng, city=excluded.city,
           country=excluded.country, start_ms=excluded.start_ms, tag=excluded.tag,
           link=excluded.link, meta=excluded.meta, updated_at=excluded.updated_at`
      ).bind(
        e.provider, e.externalId, e.title, e.lat, e.lng, e.city, e.country,
        e.startMs, e.tag, e.link, e.meta ?? null, now, now
      )
    );
    await db.batch(stmts);
  }
}