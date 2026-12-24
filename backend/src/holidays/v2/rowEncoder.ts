import {
  getHolidayProvider,
  holidayWireOfferId,
  type HolidaySourceIndex,
} from '../../config/holidayProviders';
import type { HolidayV2BoardIndex } from '../../config/holidays';
import { computeDaysUntilDeparture } from '../../config/holidaySignals';
import { bayesianRating } from '../scoring';
import type { HolidayScoredOffer } from '../types';
import {
  canonicalHotelIdForOffer,
  encodeV2OfferFlags,
  encodeV2OfferToken,
  isEligibleV2Offer,
  toV2BoardIndex,
} from './catalogBuilder';

export interface HolidayV2CatalogLookup {
  hotelIndexByKey: ReadonlyMap<string, number>;
  hotelSlugByIndex: readonly string[];
  operatorIndexByName: ReadonlyMap<string, number>;
  originIndexByCode: ReadonlyMap<string, number>;
  totalHotels: number;
}

export interface EncodedV2OfferRow {
  offer: HolidayScoredOffer;
  hotelIdx: number;
  originIdx: number;
  srcIdx: HolidaySourceIndex;
  dayOffsetFromToday: number;
  dayOfMonth: number;
  yearMonth: string;
  nights: number;
  boardIdx: HolidayV2BoardIndex;
  operatorIdx: number;
  pricePln: number;
  refPricePln: number;
  maxOperatorPricePln: number;
  token: string;
  flagsMask: number;
  operatorCount: number;
  score: number;
  scoreX10: number;
  bayesRating: number;
  wireId: string;
}

export function toScoreX10(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0;
  return Math.max(0, Math.min(1000, Math.round(score * 10)));
}

export function resolveReferencePrice(offer: HolidayScoredOffer): number {
  if (offer.previousPricePln === null) return 0;
  if (!Number.isFinite(offer.previousPricePln) || offer.previousPricePln <= offer.pricePln) return 0;
  return Math.round(offer.previousPricePln);
}

export function resolveMaxOperatorPrice(offer: HolidayScoredOffer): number {
  if (offer.operatorCount < 2 || offer.maxOperatorPricePln === null) return 0;
  if (
    !Number.isFinite(offer.maxOperatorPricePln) ||
    offer.maxOperatorPricePln <= offer.pricePln
  ) {
    return 0;
  }
  return Math.round(offer.maxOperatorPricePln);
}

export function isActiveV2Offer(offer: HolidayScoredOffer, todayIso: string): boolean {
  if (!isEligibleV2Offer(offer)) return false;
  return computeDaysUntilDeparture(offer.departureDate, todayIso) >= 0;
}

export function encodeV2OfferRow(
  offer: HolidayScoredOffer,
  lookup: HolidayV2CatalogLookup,
  todayIso: string,
): EncodedV2OfferRow | null {
  if (!isEligibleV2Offer(offer)) return null;
  const dayOffsetFromToday = computeDaysUntilDeparture(offer.departureDate, todayIso);
  if (dayOffsetFromToday < 0) return null;
  const hotelIdx = lookup.hotelIndexByKey.get(canonicalHotelIdForOffer(offer));
  const originIdx = lookup.originIndexByCode.get(offer.originIata);
  const operatorIdx = lookup.operatorIndexByName.get(offer.tourOperator.trim());
  if (hotelIdx === undefined || originIdx === undefined || operatorIdx === undefined) return null;
  const hotelSlug = lookup.hotelSlugByIndex[hotelIdx] ?? '';
  const token = encodeV2OfferToken(offer, hotelSlug);
  if (!token) return null;
  return {
    offer,
    hotelIdx,
    originIdx,
    srcIdx: getHolidayProvider(offer.sourceHost).sourceIndex,
    dayOffsetFromToday,
    dayOfMonth: Number(offer.departureDate.slice(8, 10)),
    yearMonth: offer.departureDate.slice(0, 7),
    nights: offer.nights,
    boardIdx: toV2BoardIndex(offer.boardGroup, offer.boardDesc, offer.tagsMask),
    operatorIdx,
    pricePln: Math.round(offer.pricePln),
    refPricePln: resolveReferencePrice(offer),
    maxOperatorPricePln: resolveMaxOperatorPrice(offer),
    token,
    flagsMask: encodeV2OfferFlags(offer.flagsMask, offer.tagsMask),
    operatorCount: Math.max(1, Math.round(offer.operatorCount)),
    score: offer.score,
    scoreX10: toScoreX10(offer.score),
    bayesRating: bayesianRating(offer.rating5, offer.reviewsCount) ?? -1,
    wireId: holidayWireOfferId(offer.sourceHost, offer.sourceOfferId),
  };
}
