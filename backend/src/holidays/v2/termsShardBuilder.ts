import type { HolidaySourceIndex } from '../../config/holidayProviders';
import {
  compareAscii,
  decadeBucketForDay,
  formatAggregateTermShardKey,
  HOLIDAY_PL15_ORIGIN_CODES,
  type HolidayV2AggregateOrigin,
  type HolidayV2BoardIndex,
  type HolidayV2DecadeBucket,
  type HolidayV2TermsShard,
} from '../../config/holidays';
import type { HolidayScoredOffer } from '../types';
import {
  encodeV2OfferRow,
  type EncodedV2OfferRow,
  type HolidayV2CatalogLookup,
} from './rowEncoder';

const PL15_ORIGIN_SET: ReadonlySet<string> = new Set(HOLIDAY_PL15_ORIGIN_CODES);

export interface TermsShardAccumulatorParams {
  origin: string;
  shardKey: string;
  yearMonth: string;
  gen: string;
  includeOrigin: boolean;
}

export interface StreamingTermsShardParams extends TermsShardAccumulatorParams {
  todayIso: string;
  lookup: HolidayV2CatalogLookup;
}

export interface StreamingDecadeShardParams {
  origin: HolidayV2AggregateOrigin;
  yearMonth: string;
  decade: HolidayV2DecadeBucket;
  gen: string;
  todayIso: string;
  lookup: HolidayV2CatalogLookup;
}

export interface TermsShardAccumulator {
  readonly count: number;
  addEncodedRow(row: EncodedV2OfferRow): void;
  addOffer(offer: HolidayScoredOffer, lookup: HolidayV2CatalogLookup, todayIso: string): EncodedV2OfferRow | null;
  finalize(): HolidayV2TermsShard | null;
}

interface ColumnarTermsState {
  h: number[];
  or: number[];
  src: HolidaySourceIndex[];
  d: number[];
  ni: number[];
  b: HolidayV2BoardIndex[];
  op: number[];
  z: number[];
  r: number[];
  u: string[];
  fl: number[];
  oc: number[];
  sc: number[];
  mp: number[];
  hasPositiveMp: boolean;
}

function createColumnarTermsState(): ColumnarTermsState {
  return {
    h: [],
    or: [],
    src: [],
    d: [],
    ni: [],
    b: [],
    op: [],
    z: [],
    r: [],
    u: [],
    fl: [],
    oc: [],
    sc: [],
    mp: [],
    hasPositiveMp: false,
  };
}

function clearColumnarTermsState(state: ColumnarTermsState): void {
  state.h.length = 0;
  state.or.length = 0;
  state.src.length = 0;
  state.d.length = 0;
  state.ni.length = 0;
  state.b.length = 0;
  state.op.length = 0;
  state.z.length = 0;
  state.r.length = 0;
  state.u.length = 0;
  state.fl.length = 0;
  state.oc.length = 0;
  state.sc.length = 0;
  state.mp.length = 0;
  state.hasPositiveMp = false;
}

function pushEncodedRowToColumns(
  state: ColumnarTermsState,
  row: EncodedV2OfferRow,
  includeOrigin: boolean,
): void {
  state.h.push(row.hotelIdx);
  if (includeOrigin) state.or.push(row.originIdx);
  state.src.push(row.srcIdx);
  state.d.push(row.dayOfMonth - 1);
  state.ni.push(row.nights);
  state.b.push(row.boardIdx);
  state.op.push(row.operatorIdx);
  state.z.push(row.pricePln);
  state.r.push(row.refPricePln);
  state.u.push(row.token);
  state.fl.push(row.flagsMask);
  state.oc.push(row.operatorCount);
  state.sc.push(row.scoreX10);
  state.mp.push(row.maxOperatorPricePln);
  if (row.maxOperatorPricePln > 0) state.hasPositiveMp = true;
}

function compareColumnarRowIndices(
  state: ColumnarTermsState,
  includeOrigin: boolean,
  a: number,
  b: number,
): number {
  if (state.z[a] !== state.z[b]) return state.z[a] - state.z[b];
  if (state.d[a] !== state.d[b]) return state.d[a] - state.d[b];
  if (state.ni[a] !== state.ni[b]) return state.ni[a] - state.ni[b];
  if (state.h[a] !== state.h[b]) return state.h[a] - state.h[b];
  if (includeOrigin && state.or[a] !== state.or[b]) return state.or[a] - state.or[b];
  return compareAscii(state.u[a], state.u[b]);
}

function buildSortedOrder(state: ColumnarTermsState, includeOrigin: boolean): Int32Array {
  const count = state.h.length;
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    order[i] = i;
  }
  order.sort((a, b) => compareColumnarRowIndices(state, includeOrigin, a, b));
  return order;
}

function permuteColumn<T>(source: readonly T[], order: Int32Array): T[] {
  const count = order.length;
  const out = new Array<T>(count);
  for (let i = 0; i < count; i++) {
    out[i] = source[order[i]];
  }
  return out;
}

function materializeTermsShard(
  state: ColumnarTermsState,
  params: TermsShardAccumulatorParams,
): HolidayV2TermsShard {
  const order = buildSortedOrder(state, params.includeOrigin);
  const shard: HolidayV2TermsShard = {
    v: 2,
    gen: params.gen,
    origin: params.origin,
    shardKey: params.shardKey,
    baseDay: `${params.yearMonth}-01`,
    count: order.length,
    h: permuteColumn(state.h, order),
    src: permuteColumn(state.src, order),
    d: permuteColumn(state.d, order),
    ni: permuteColumn(state.ni, order),
    b: permuteColumn(state.b, order),
    op: permuteColumn(state.op, order),
    z: permuteColumn(state.z, order),
    r: permuteColumn(state.r, order),
    u: permuteColumn(state.u, order),
    fl: permuteColumn(state.fl, order),
    oc: permuteColumn(state.oc, order),
    sc: permuteColumn(state.sc, order),
  };
  if (params.includeOrigin) {
    shard.or = permuteColumn(state.or, order);
  }
  if (state.hasPositiveMp) {
    shard.mp = permuteColumn(state.mp, order);
  }
  clearColumnarTermsState(state);
  return shard;
}

export function createTermsShardAccumulator(
  params: TermsShardAccumulatorParams,
): TermsShardAccumulator {
  const state = createColumnarTermsState();
  return {
    get count(): number {
      return state.h.length;
    },
    addEncodedRow(row: EncodedV2OfferRow): void {
      pushEncodedRowToColumns(state, row, params.includeOrigin);
    },
    addOffer(
      offer: HolidayScoredOffer,
      lookup: HolidayV2CatalogLookup,
      todayIso: string,
    ): EncodedV2OfferRow | null {
      const row = encodeV2OfferRow(offer, lookup, todayIso);
      if (!row) return null;
      pushEncodedRowToColumns(state, row, params.includeOrigin);
      return row;
    },
    finalize(): HolidayV2TermsShard | null {
      if (state.h.length === 0) return null;
      return materializeTermsShard(state, params);
    },
  };
}

export function buildTermsShardFromIterable(
  offers: Iterable<HolidayScoredOffer>,
  params: StreamingTermsShardParams,
): HolidayV2TermsShard | null {
  const acc = createTermsShardAccumulator(params);
  for (const offer of offers) {
    acc.addOffer(offer, params.lookup, params.todayIso);
  }
  return acc.finalize();
}

function matchesDecadeTarget(
  row: EncodedV2OfferRow,
  params: StreamingDecadeShardParams,
): boolean {
  if (params.origin === 'PL15' && !PL15_ORIGIN_SET.has(row.offer.originIata)) return false;
  if (row.yearMonth !== params.yearMonth) return false;
  return decadeBucketForDay(row.dayOfMonth) === params.decade;
}

function ingestDecadeOffer(
  acc: TermsShardAccumulator,
  offer: HolidayScoredOffer,
  params: StreamingDecadeShardParams,
): void {
  const row = encodeV2OfferRow(offer, params.lookup, params.todayIso);
  if (!row) return;
  if (!matchesDecadeTarget(row, params)) return;
  acc.addEncodedRow(row);
}

export async function buildDecadeTermsShardStreaming(
  offers: Iterable<HolidayScoredOffer> | AsyncIterable<HolidayScoredOffer>,
  params: StreamingDecadeShardParams,
): Promise<HolidayV2TermsShard | null> {
  const shardKey = formatAggregateTermShardKey(params.yearMonth, params.decade);
  const acc = createTermsShardAccumulator({
    origin: params.origin,
    shardKey,
    yearMonth: params.yearMonth,
    gen: params.gen,
    includeOrigin: true,
  });
  for await (const offer of offers) {
    ingestDecadeOffer(acc, offer, params);
  }
  return acc.finalize();
}
