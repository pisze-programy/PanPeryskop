import type { Hash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { HolidayAirportSpec } from '../../../../holidays/airports';
import {
  dedupStage1ExactSource,
  dedupStage2MultiOperator,
  dedupStage3CrossSource,
  type GiataRegistry,
} from '../../../../holidays/dedup';
import {
  deleteStagedRawOffersForOriginMonth,
  iterateStagedRawOffersForOriginMonth,
  listStagedRawMonthsForOrigin,
  stageScoredOfferBatch,
  type HolidaysLocalDb,
} from '../../../../holidays/holidaysLocalDb';
import {
  buildOfferKey,
  collapseOffersByOfferKey,
  recordAndEvaluateBatch,
  type OfferHistoryEvaluation,
} from '../../../../holidays/priceHistory';
import {
  createPeerMedianAccumulator,
  scoreHolidayOffers,
  type PeerMedianAccumulator,
  type PeerMedianIndex,
} from '../../../../holidays/scoring';
import type { HolidayRawOffer, HolidayScoredOffer } from '../../../../holidays/types';
import { isLegacyV1CompatibleOffer } from '../../../../holidays/v2';
import { verifyOfferImages, type ImageValidationState } from './imageValidator';
import { isValidRawOfferUrl } from './providerRunner';
import type { HolidaysJobOptions } from './types';
import { updateContentHashForBatch } from './v2Publisher';

export interface OriginScoringContext {
  db: HolidaysLocalDb;
  runDay: number;
  giataRegistry: GiataRegistry;
  peerIndex: PeerMedianIndex;
  imageState: ImageValidationState;
  v1UploadActive: boolean;
  v2Hasher: Hash;
  opts: HolidaysJobOptions;
}

function ingestOriginMonthIntoPeerMedian(
  sqlite: DatabaseSync,
  originCode: string,
  yearMonth: string,
  peerAcc: PeerMedianAccumulator,
): void {
  const rawSlice = [...iterateStagedRawOffersForOriginMonth(sqlite, originCode, yearMonth)];
  const collapsed = collapseOffersByOfferKey(dedupStage1ExactSource(rawSlice));
  peerAcc.addBatch(collapsed);
}

function ingestOriginIntoPeerMedian(
  sqlite: DatabaseSync,
  originCode: string,
  peerAcc: PeerMedianAccumulator,
): void {
  const months = listStagedRawMonthsForOrigin(sqlite, originCode);
  months.forEach((yearMonth) =>
    ingestOriginMonthIntoPeerMedian(sqlite, originCode, yearMonth, peerAcc),
  );
}

export function buildRunWidePeerMedianIndex(
  sqlite: DatabaseSync,
  airports: readonly HolidayAirportSpec[],
): PeerMedianIndex {
  const peerAcc = createPeerMedianAccumulator();
  airports.forEach((airport) => ingestOriginIntoPeerMedian(sqlite, airport.code, peerAcc));
  return peerAcc.finalize();
}

function attachHistoryEvaluation(
  offer: HolidayRawOffer,
  evalMap: ReadonlyMap<string, OfferHistoryEvaluation>,
): HolidayScoredOffer | null {
  const hist = evalMap.get(buildOfferKey(offer));
  if (!hist) return null;
  return {
    ...offer,
    offerKey: hist.offerKey,
    routeMonthKey: hist.routeMonthKey,
    firstSeenAt: hist.firstSeenAt,
    discountPercent: hist.discountPercent,
    previousPricePln: hist.previousPricePln,
    discountSource: hist.discountSource,
    flagsMask: offer.flagsMask | hist.extraFlags,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 0,
  };
}

function attachOriginPriceHistory(
  db: HolidaysLocalDb,
  collapsed: readonly HolidayRawOffer[],
  runDay: number,
  nowMs: number,
): HolidayScoredOffer[] {
  const evalMap = recordAndEvaluateBatch(db.sqlite, collapsed, runDay, nowMs);
  return collapsed
    .map((offer) => attachHistoryEvaluation(offer, evalMap))
    .filter((offer): offer is HolidayScoredOffer => offer !== null);
}

function collectPreStage3LegacyCandidates(
  stage2: readonly HolidayScoredOffer[],
  ctx: OriginScoringContext,
  v1Candidates: HolidayScoredOffer[],
): void {
  if (!ctx.v1UploadActive) return;
  const preStage3V1 = stage2.filter(isLegacyV1CompatibleOffer);
  v1Candidates.push(...scoreHolidayOffers(preStage3V1, ctx.opts.todayIso, ctx.peerIndex));
}

async function scoreOriginMonthSlice(
  originCode: string,
  yearMonth: string,
  ctx: OriginScoringContext,
  v1Candidates: HolidayScoredOffer[],
): Promise<number> {
  const rawSlice = [...iterateStagedRawOffersForOriginMonth(ctx.db.sqlite, originCode, yearMonth)];
  if (rawSlice.length === 0) return 0;
  const stage1 = dedupStage1ExactSource(rawSlice).filter(isValidRawOfferUrl);
  const verified = await verifyOfferImages(
    ctx.db,
    stage1,
    ctx.opts.nowMs,
    ctx.imageState,
    ctx.opts.fetchImpl ?? fetch,
  );
  const giataLinked = ctx.giataRegistry.applyToOffers(verified);
  const collapsed = collapseOffersByOfferKey(giataLinked);
  const withHistory = attachOriginPriceHistory(ctx.db, collapsed, ctx.runDay, ctx.opts.nowMs);
  const stage2 = dedupStage2MultiOperator(withHistory);
  collectPreStage3LegacyCandidates(stage2, ctx, v1Candidates);
  const stage3 = dedupStage3CrossSource(stage2, ctx.giataRegistry);
  const scored = scoreHolidayOffers(stage3, ctx.opts.todayIso, ctx.peerIndex);
  stageScoredOfferBatch(ctx.db.sqlite, scored);
  deleteStagedRawOffersForOriginMonth(ctx.db.sqlite, originCode, yearMonth);
  updateContentHashForBatch(ctx.v2Hasher, scored);
  return scored.length;
}

export async function stageScoredOriginOffers(
  airport: HolidayAirportSpec,
  ctx: OriginScoringContext,
): Promise<{ scoredCount: number; v1Candidates: HolidayScoredOffer[] }> {
  const months = listStagedRawMonthsForOrigin(ctx.db.sqlite, airport.code);
  const v1Candidates: HolidayScoredOffer[] = [];
  let scoredCount = 0;
  for (const yearMonth of months) {
    scoredCount += await scoreOriginMonthSlice(airport.code, yearMonth, ctx, v1Candidates);
  }
  return { scoredCount, v1Candidates };
}
