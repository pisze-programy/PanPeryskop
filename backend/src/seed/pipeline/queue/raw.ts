import { nanoid } from 'nanoid';
import { ProviderId, SeedCandidate } from '../../core/types';
import { isCinemaSource, linkKey, titleTokens } from '../../core/match';
import { isCancelled } from '../../core/filters';
import { showtimesJson, showtimeBookingJson, tagsJson } from '../../core/eventFormat';
import { presentUrl } from '../../../core/media';
import { toWarsawIso } from '../../core/dates';
import { ensureCanonicalVenue, pinVenue, upsertVenue, venueKey, VenueSession } from '../../venues/venueStore';
import { pinnedVenue } from '../../venues/pinned';
import { roundRankScore, sanitizeSignalFlags } from '../../core/signals';
import { now } from './state';

export interface RawWriteInput {
  day: string;
  batchId: string;
  unitId: string;
  provider: string;
  candidates: SeedCandidate[];
}

async function contentHash(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function startMin(startMs: number): number {
  const hm = toWarsawIso(startMs).slice(11, 16);
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

function stripQuery(u: string | null | undefined): string {
  if (!u) return '';
  return u.split('#')[0].split('?')[0];
}

function roundCoord(v: number | null): number | null {
  return v === null ? null : Math.round(v * 1e5) / 1e5;
}

export function normHashInput(c: SeedCandidate): string {
  const partner = c.partnerId === undefined ? null : c.partnerId;
  const times = c.times === undefined ? [] : c.times;
  const bookings = c.showtimeBooking === undefined ? [] : c.showtimeBooking;
  const tags = c.tags === undefined ? [] : c.tags;
  return JSON.stringify({
    id: c.externalId,
    title: c.title,
    startMs: c.startMs,
    lat: roundCoord(c.lat),
    lng: roundCoord(c.lng),
    venue: c.venue,
    city: c.city,
    link: stripQuery(c.link),
    media: stripQuery(c.mediaUrl),
    price: c.price === undefined ? null : c.price,
    soldOut: c.isSoldOut ? 1 : 0,
    times: [...times].sort(),
    bookings: [...bookings].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
    tags: [...tags].sort(),
    partner,
    pending: c.pendingReason === undefined ? null : c.pendingReason,
    meta: c.meta === undefined ? null : c.meta,
  });
}

function initialRawStatus(provider: string, title: string): 'raw' | 'winner' {
  // Cinema sources never merge across providers; skip the raw->winner reconcile pass unless cancelled.
  if (isCinemaSource(provider as ProviderId) && !isCancelled(title)) return 'winner';
  return 'raw';
}

async function upsertOrStubVenue(
  db: D1Database,
  provider: string,
  c: SeedCandidate,
  session: VenueSession,
  hasCoords: boolean,
): Promise<{ id: string | null; hasGeo: boolean }> {
  if (!hasCoords) {
    const id = await ensureCanonicalVenue(db, c.venue, c.city, session);
    return { id, hasGeo: false };
  }
  const city = c.city === '' ? null : c.city;
  const upserted = await upsertVenue(
    db,
    { name: c.venue, lat: c.lat as number, lng: c.lng as number, city, provider, ref: c.geoRef ?? undefined },
    session,
  );
  if (upserted !== null) return { id: upserted, hasGeo: true };
  const stubId = await ensureCanonicalVenue(db, c.venue, c.city, session);
  return { id: stubId, hasGeo: false };
}

async function resolveCandidateVenue(
  db: D1Database,
  provider: string,
  c: SeedCandidate,
  session: VenueSession,
): Promise<string | null> {
  if (c.venueId !== undefined && c.venueId !== '') return c.venueId;
  const pinned = pinnedVenue(c.venue, c.city);
  if (pinned) {
    await pinVenue(db, pinned, session);
    return pinned.id;
  }
  const key = `${venueKey(c.venue)}|${venueKey(c.city)}`;
  const hasCoords = typeof c.lat === 'number' && typeof c.lng === 'number';
  const cached = session.resolvedCache.get(key);
  if (cached && (!hasCoords || cached.hasGeo)) return cached.id;
  const resolved = await upsertOrStubVenue(db, provider, c, session, hasCoords);
  session.resolvedCache.set(key, resolved);
  return resolved.id;
}

function countBatchChanges(res: D1Result<unknown>[]): number {
  let total = 0;
  for (const r of res) total += Number(r.meta?.changes ?? 0);
  return total;
}

function normalizeRawRankScore(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return roundRankScore(value);
}

function normalizeProviderFirstSeen(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.trunc(value);
}

function initialFirstSeenMs(provider: string, providerFirstSeen: number | null, nowMs: number): number | null {
  if (providerFirstSeen !== null) return providerFirstSeen;
  return isCinemaSource(provider as ProviderId) ? null : nowMs;
}

const UPSERT_RAW_SQL = `INSERT INTO seed_raw
  (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, city,
   canonical_venue_id, lat, lng, start_min, showtimes, showtime_booking, tags, price_pln, media_url, thumb_url,
   link_url, booking_key, affiliate_link, partner_id, partner_name, is_sold_out, content_hash,
   pending_reason, meta, status, created_at, updated_at, raw_rank_score, raw_signal_flags, first_seen_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT(day, provider, external_id) DO UPDATE SET
   batch_id=excluded.batch_id, unit_id=excluded.unit_id,
   title=excluded.title, title_tokens=excluded.title_tokens, raw_venue=excluded.raw_venue,
   city=excluded.city, canonical_venue_id=excluded.canonical_venue_id, lat=excluded.lat, lng=excluded.lng,
   start_min=excluded.start_min,
   showtimes=excluded.showtimes, showtime_booking=excluded.showtime_booking, tags=excluded.tags,
   price_pln=excluded.price_pln, media_url=excluded.media_url, thumb_url=excluded.thumb_url,
   link_url=excluded.link_url, booking_key=excluded.booking_key, affiliate_link=excluded.affiliate_link,
   partner_id=excluded.partner_id, partner_name=excluded.partner_name,
   meta=excluded.meta,
   is_sold_out=excluded.is_sold_out, content_hash=excluded.content_hash,
   pending_reason=excluded.pending_reason,
   raw_rank_score=CASE
     WHEN seed_raw.content_hash <> excluded.content_hash OR seed_raw.sources_count <= 1 THEN excluded.raw_rank_score
     ELSE MAX(seed_raw.raw_rank_score, excluded.raw_rank_score)
   END,
   raw_signal_flags=CASE
     WHEN seed_raw.content_hash <> excluded.content_hash OR seed_raw.sources_count <= 1 THEN excluded.raw_signal_flags
     ELSE (seed_raw.raw_signal_flags | excluded.raw_signal_flags)
   END,
   sources_count=CASE
     WHEN seed_raw.content_hash <> excluded.content_hash THEN 1
     ELSE seed_raw.sources_count
   END,
   first_seen_at=CASE
     WHEN seed_raw.first_seen_at IS NULL THEN COALESCE(seed_raw.first_seen_at, ?)
     WHEN ? IS NOT NULL AND ? < seed_raw.first_seen_at THEN ?
     ELSE seed_raw.first_seen_at
   END,
   status=CASE WHEN seed_raw.content_hash <> excluded.content_hash THEN excluded.status ELSE seed_raw.status END,
   winner_raw_id=CASE WHEN seed_raw.content_hash <> excluded.content_hash THEN NULL ELSE seed_raw.winner_raw_id END,
   reason=CASE WHEN seed_raw.content_hash <> excluded.content_hash THEN NULL ELSE seed_raw.reason END,
   updated_at=excluded.updated_at
 WHERE excluded.content_hash <> seed_raw.content_hash
    OR (seed_raw.sources_count <= 1 AND (excluded.raw_rank_score <> seed_raw.raw_rank_score OR excluded.raw_signal_flags <> seed_raw.raw_signal_flags))
    OR (seed_raw.sources_count > 1 AND (excluded.raw_rank_score > seed_raw.raw_rank_score OR (seed_raw.raw_signal_flags | excluded.raw_signal_flags) <> seed_raw.raw_signal_flags))
    OR (seed_raw.first_seen_at IS NULL AND ? IS NOT NULL)
    OR (? IS NOT NULL AND seed_raw.first_seen_at IS NOT NULL AND ? < seed_raw.first_seen_at)`;

async function buildRawUpsertStmt(
  db: D1Database,
  input: RawWriteInput,
  c: SeedCandidate,
  venueSession: VenueSession,
  nowMs: number,
): Promise<D1PreparedStatement> {
  const canonicalVenue = await resolveCandidateVenue(db, input.provider, c, venueSession);
  const hash = await contentHash(normHashInput(c));
  const status = initialRawStatus(input.provider, c.title);
  const rawRankScore = normalizeRawRankScore(c.rawRankScore);
  const rawSignalFlags = sanitizeSignalFlags(c.rawSignalFlags);
  const providerFirstSeen = normalizeProviderFirstSeen(c.providerFirstSeenMs);
  const insertFirstSeen = initialFirstSeenMs(input.provider, providerFirstSeen, nowMs);
  return db.prepare(UPSERT_RAW_SQL).bind(
    nanoid(24), input.day, input.batchId, input.unitId, input.provider, c.externalId, c.title,
    JSON.stringify([...titleTokens(c.title, c.venue)]), c.venue, c.city === '' ? null : c.city,
    canonicalVenue,
    typeof c.lat === 'number' ? c.lat : null,
    typeof c.lng === 'number' ? c.lng : null,
    startMin(c.startMs),
    showtimesJson(c), showtimeBookingJson(c), tagsJson(c),
    c.price === undefined ? null : c.price,
    presentUrl(c.mediaUrl),
    presentUrl(c.thumbUrl),
    c.link, linkKey(c.link),
    c.affiliateLink === undefined ? null : c.affiliateLink,
    c.partnerId === undefined ? null : c.partnerId,
    c.partnerName === undefined ? null : c.partnerName,
    c.isSoldOut ? 1 : 0, hash,
    c.pendingReason === undefined || c.pendingReason === null ? null : c.pendingReason,
    c.meta === undefined ? null : c.meta,
    status,
    nowMs, nowMs,
    rawRankScore, rawSignalFlags, insertFirstSeen,
    providerFirstSeen, providerFirstSeen, providerFirstSeen, providerFirstSeen,
    providerFirstSeen, providerFirstSeen, providerFirstSeen,
  );
}

export async function writeRawRows(
  db: D1Database,
  input: RawWriteInput,
  chunkSize: number,
  session?: VenueSession,
): Promise<number> {
  const t = now();
  const venueSession = session ?? new VenueSession(db);
  const stmts: D1PreparedStatement[] = [];

  for (const c of input.candidates) {
    stmts.push(await buildRawUpsertStmt(db, input, c, venueSession, t));
  }

  let written = 0;
  for (let i = 0; i < stmts.length; i += chunkSize) {
    const res = await db.batch(stmts.slice(i, i + chunkSize));
    written += countBatchChanges(res);
  }
  return written;
}
