import type { DatabaseSync } from 'node:sqlite';
import { compareAscii } from '../config/holidays';
import {
  HOTEL_LEVEL_TAGS_MASK,
  normalizeGiataCode,
  normalizeMerlinxId,
  resolveAtomicRatingPair,
} from './dedup';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_NEW_OFFER,
  HOLIDAY_SIGNAL_OP_PROMO,
} from './signals';
import type { HolidayDiscountSource, HolidayRawOffer } from './types';

export const NEW_OFFER_WINDOW_MS = 72 * 3_600_000;
const MIN_DISCOUNT_PLN = 100;
const MIN_DISCOUNT_PCT = 10;
const MAX_HIST_DISCOUNT_PCT = 60;
const MAX_OP_DISCOUNT_PCT = 75;
const MIN_PRIOR_HIST_DAYS = 2;
const MIN_LOWEST_30D_OBS = 4;

export interface OfferHistoryEvaluation {
  offerSeq: number;
  offerKey: string;
  routeMonthKey: string;
  firstSeenAt: number;
  discountPercent: number | null;
  previousPricePln: number | null;
  discountSource: HolidayDiscountSource | null;
  extraFlags: number;
}

interface DiscountCandidate {
  pct: number;
  refPln: number;
  source: HolidayDiscountSource;
}

export function epochDayFromIso(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000);
}

export function buildOfferKey(offer: HolidayRawOffer): string {
  return [
    offer.sourceHost,
    offer.hotelKey,
    offer.operatorCode,
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
  ].join(':');
}

export function buildRouteMonthKey(offer: HolidayRawOffer): string {
  const depMonth = offer.departureDate.slice(0, 7);
  return [
    offer.hotelKey,
    offer.originIata,
    depMonth,
    String(offer.nights),
    offer.boardGroup,
  ].join(':');
}

function isPreferredOfferKeyVariant(incoming: HolidayRawOffer, existing: HolidayRawOffer): boolean {
  if (incoming.pricePln !== existing.pricePln) return incoming.pricePln < existing.pricePln;
  return compareAscii(incoming.sourceOfferId, existing.sourceOfferId) < 0;
}

function mergeSameOfferKeyVariants(
  existing: HolidayRawOffer,
  incoming: HolidayRawOffer,
): HolidayRawOffer {
  const winner = isPreferredOfferKeyVariant(incoming, existing) ? incoming : existing;
  const loser = winner === incoming ? existing : incoming;
  const rating = resolveAtomicRatingPair(winner, loser);
  const merlinxId = normalizeMerlinxId(winner.merlinxId) ?? normalizeMerlinxId(loser.merlinxId);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: winner.tagsMask | (loser.tagsMask & HOTEL_LEVEL_TAGS_MASK),
    flagsMask: winner.flagsMask,
    giataCode: normalizeGiataCode(winner.giataCode) ?? normalizeGiataCode(loser.giataCode),
    ...(merlinxId ? { merlinxId } : {}),
  };
}

export function collapseOffersByOfferKey(offers: readonly HolidayRawOffer[]): HolidayRawOffer[] {
  const byKey = new Map<string, HolidayRawOffer>();
  for (const offer of offers) {
    const key = buildOfferKey(offer);
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeSameOfferKeyVariants(existing, offer) : offer);
  }
  return [...byKey.values()];
}

function medianOfSorted(sorted: readonly number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function evaluateOperatorPromo(pricePln: number, opRefPln: number | null): DiscountCandidate | null {
  if (opRefPln === null || opRefPln <= pricePln) return null;
  const diff = opRefPln - pricePln;
  if (diff < MIN_DISCOUNT_PLN) return null;
  const pct = Math.round((diff / opRefPln) * 100);
  if (pct < MIN_DISCOUNT_PCT || pct > MAX_OP_DISCOUNT_PCT) return null;
  return { pct, refPln: opRefPln, source: 'op' };
}

function evaluateHistDrop(
  pricePln: number,
  priorPrices: readonly number[],
): DiscountCandidate | null {
  if (priorPrices.length < MIN_PRIOR_HIST_DAYS) return null;
  const minPrior = Math.min(...priorPrices);
  if (minPrior <= pricePln) return null;
  const diff = minPrior - pricePln;
  if (diff < MIN_DISCOUNT_PLN) return null;
  const pct = Math.round((diff / minPrior) * 100);
  if (pct < MIN_DISCOUNT_PCT || pct > MAX_HIST_DISCOUNT_PCT) return null;
  return { pct, refPln: minPrior, source: 'hist' };
}

function pickConservativeDiscount(
  opCandidate: DiscountCandidate | null,
  histCandidate: DiscountCandidate | null,
): DiscountCandidate | null {
  if (!opCandidate) return histCandidate;
  if (!histCandidate) return opCandidate;
  return opCandidate.pct <= histCandidate.pct ? opCandidate : histCandidate;
}

function isLowest30dPrice(pricePln: number, priorPrices: readonly number[]): boolean {
  const allPrices = [...priorPrices, pricePln].sort((a, b) => a - b);
  if (allPrices.length < MIN_LOWEST_30D_OBS) return false;
  const minPrior = Math.min(...priorPrices);
  const median = medianOfSorted(allPrices);
  return pricePln <= minPrior && pricePln <= Math.round(median * 0.95);
}

interface PriceHistoryStatements {
  upsertOfferKey: ReturnType<DatabaseSync['prepare']>;
  readPrior30d: ReturnType<DatabaseSync['prepare']>;
  upsertPriceHistory: ReturnType<DatabaseSync['prepare']>;
}

function preparePriceHistoryStatements(sqlite: DatabaseSync): PriceHistoryStatements {
  return {
    upsertOfferKey: sqlite.prepare(
      `INSERT INTO local_offer_keys (offer_key, route_month_key, first_seen_at, last_seen_day, last_price_pln)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(offer_key) DO UPDATE SET
         route_month_key = excluded.route_month_key,
         last_seen_day = excluded.last_seen_day,
         last_price_pln = excluded.last_price_pln
       RETURNING offer_seq, first_seen_at`,
    ),
    readPrior30d: sqlite.prepare(
      `SELECT price_pln FROM local_price_history
       WHERE offer_seq = ? AND run_day >= ? AND run_day < ?
       ORDER BY run_day ASC`,
    ),
    upsertPriceHistory: sqlite.prepare(
      `INSERT INTO local_price_history (offer_seq, run_day, price_pln, op_ref_pln)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(offer_seq, run_day) DO UPDATE SET
         price_pln = excluded.price_pln,
         op_ref_pln = excluded.op_ref_pln`,
    ),
  };
}

function upsertOfferKeyRow(
  stmts: PriceHistoryStatements,
  offerKey: string,
  routeMonthKey: string,
  runDay: number,
  pricePln: number,
  nowMs: number,
): { offerSeq: number; firstSeenAt: number } {
  const row = stmts.upsertOfferKey.get(offerKey, routeMonthKey, nowMs, runDay, pricePln) as {
    offer_seq: number;
    first_seen_at: number;
  };
  return { offerSeq: Number(row.offer_seq), firstSeenAt: Number(row.first_seen_at) };
}

function readPrior30dPrices(
  stmts: PriceHistoryStatements,
  offerSeq: number,
  runDay: number,
): number[] {
  const rows = stmts.readPrior30d.all(offerSeq, runDay - 30, runDay) as Array<{ price_pln: number }>;
  return rows.map((row) => Number(row.price_pln));
}

function buildExtraFlags(
  chosen: DiscountCandidate | null,
  lowest30d: boolean,
  isNew: boolean,
): number {
  let flags = 0;
  if (chosen?.source === 'op') flags |= HOLIDAY_SIGNAL_OP_PROMO;
  if (chosen?.source === 'hist') flags |= HOLIDAY_SIGNAL_HIST_DROP;
  if (lowest30d) flags |= HOLIDAY_SIGNAL_LOWEST_30D;
  if (isNew) flags |= HOLIDAY_SIGNAL_NEW_OFFER;
  return flags;
}

function evaluateWithStatements(
  stmts: PriceHistoryStatements,
  offer: HolidayRawOffer,
  runDay: number,
  nowMs: number,
): OfferHistoryEvaluation {
  const offerKey = buildOfferKey(offer);
  const routeMonthKey = buildRouteMonthKey(offer);
  const { offerSeq, firstSeenAt } = upsertOfferKeyRow(
    stmts,
    offerKey,
    routeMonthKey,
    runDay,
    offer.pricePln,
    nowMs,
  );
  const priorPrices = readPrior30dPrices(stmts, offerSeq, runDay);
  stmts.upsertPriceHistory.run(offerSeq, runDay, offer.pricePln, offer.operatorRefPln);
  const opCandidate = evaluateOperatorPromo(offer.pricePln, offer.operatorRefPln);
  const histCandidate = evaluateHistDrop(offer.pricePln, priorPrices);
  const chosen = pickConservativeDiscount(opCandidate, histCandidate);
  const lowest30d = isLowest30dPrice(offer.pricePln, priorPrices);
  const isNew = nowMs - firstSeenAt <= NEW_OFFER_WINDOW_MS;
  return {
    offerSeq,
    offerKey,
    routeMonthKey,
    firstSeenAt,
    discountPercent: chosen?.pct ?? null,
    previousPricePln: chosen?.refPln ?? null,
    discountSource: chosen?.source ?? null,
    extraFlags: buildExtraFlags(chosen, lowest30d, isNew),
  };
}

export function recordAndEvaluatePriceHistory(
  sqlite: DatabaseSync,
  offer: HolidayRawOffer,
  runDay: number,
  nowMs: number,
): OfferHistoryEvaluation {
  const stmts = preparePriceHistoryStatements(sqlite);
  return evaluateWithStatements(stmts, offer, runDay, nowMs);
}

function evaluateBatchRows(
  stmts: PriceHistoryStatements,
  offers: readonly HolidayRawOffer[],
  runDay: number,
  nowMs: number,
  results: Map<string, OfferHistoryEvaluation>,
): void {
  for (const offer of offers) {
    const evaluated = evaluateWithStatements(stmts, offer, runDay, nowMs);
    results.set(evaluated.offerKey, evaluated);
  }
}

export function recordAndEvaluateBatch(
  sqlite: DatabaseSync,
  offers: readonly HolidayRawOffer[],
  runDay: number,
  nowMs: number,
): Map<string, OfferHistoryEvaluation> {
  const results = new Map<string, OfferHistoryEvaluation>();
  const collapsed = collapseOffersByOfferKey(offers);
  if (collapsed.length === 0) return results;
  const stmts = preparePriceHistoryStatements(sqlite);
  sqlite.exec('BEGIN');
  try {
    evaluateBatchRows(stmts, collapsed, runDay, nowMs, results);
    sqlite.exec('COMMIT');
    return results;
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}
