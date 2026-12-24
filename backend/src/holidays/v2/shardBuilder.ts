import type { HolidaySourceHost } from '../../config/holidayProviders';
import {
  compareAscii,
  decadeBucketForDay,
  formatAggregateTermShardKey,
  HOLIDAY_AIRPORTS,
  HOLIDAY_PL15_ORIGIN_CODES,
  MANIFEST_OBJECT_PATH,
  v2AggregateTermsPath,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  v2SingleOriginTermsPath,
  type HolidayAirportSpec,
  type HolidayV2AggregateOrigin,
  type HolidayV2DecadeBucket,
} from '../../config/holidays';
import type { HolidayScoredOffer } from '../types';
import {
  addRowToOriginStream,
  buildBrowseShardFromMap,
  buildCalendarShardFromMap,
  createOriginStreamAccumulator,
  type OriginStreamAccumulator,
} from './browseShardBuilder';
import { createHolidayV2CatalogAccumulator } from './catalogBuilder';
import {
  buildHolidayV2Manifest,
  computePureEtag,
  orderedActiveSources,
  type HolidayV2BuildOptions,
  type OriginShardStats,
} from './manifestBuilder';
import {
  isActiveV2Offer,
  type EncodedV2OfferRow,
  type HolidayV2CatalogLookup,
} from './rowEncoder';
import {
  addRowToOriginSeoContext,
  addRowToSeoSummaryStream,
  commitOriginSeoContext,
  createOriginSeoStreamContext,
  createSeoSummaryStreamAccumulator,
  finalizeSeoSummaryStream,
  type OriginSeoStreamContext,
  type SeoSummaryStreamAccumulator,
} from './seoSummaryBuilder';
import {
  buildTermsShardFromIterable,
  createTermsShardAccumulator,
  type TermsShardAccumulator,
} from './termsShardBuilder';

export type HolidayV2ArtifactEntry = readonly [objectPath: string, jsonString: string];

export type { HolidayV2BuildOptions, ShardBuildOptions } from './manifestBuilder';

export interface HolidayV2AggregateDecadeKey {
  yearMonth: string;
  decade: HolidayV2DecadeBucket;
}

export interface HolidayV2OfferSource {
  iterateAllBatches(): Iterable<readonly HolidayScoredOffer[]>;
  listOriginMonths(origin: string): readonly string[];
  loadOriginMonth(origin: string, yearMonth: string): Iterable<HolidayScoredOffer>;
  listAggregateDecades(pl15Only: boolean): readonly HolidayV2AggregateDecadeKey[];
  loadAggregateDecade(
    yearMonth: string,
    decade: HolidayV2DecadeBucket,
    pl15Only: boolean,
  ): Iterable<HolidayScoredOffer>;
  iterateOriginMonth?(origin: string, yearMonth: string): Iterable<HolidayScoredOffer>;
  iterateAggregateDecade?(
    yearMonth: string,
    decade: HolidayV2DecadeBucket,
    pl15Only: boolean,
  ): Iterable<HolidayScoredOffer>;
}

interface StreamBuildContext {
  readonly source: HolidayV2OfferSource;
  readonly lookup: HolidayV2CatalogLookup;
  readonly options: HolidayV2BuildOptions;
  readonly allAcc: OriginStreamAccumulator;
  readonly pl15Acc: OriginStreamAccumulator;
  readonly activeSourcesSet: Set<HolidaySourceHost>;
  readonly seoAcc: SeoSummaryStreamAccumulator;
  readonly statsByOrigin: Map<string, OriginShardStats>;
}

const PL15_ORIGIN_SET: ReadonlySet<string> = new Set(HOLIDAY_PL15_ORIGIN_CODES);

function ingestBatchIntoCatalog(
  catalogAcc: ReturnType<typeof createHolidayV2CatalogAccumulator>,
  batch: readonly HolidayScoredOffer[],
  todayIso: string,
): void {
  batch
    .filter((offer) => isActiveV2Offer(offer, todayIso))
    .forEach((offer) => catalogAcc.addOffer(offer));
}

function buildCatalogFromSource(
  source: HolidayV2OfferSource,
  options: HolidayV2BuildOptions,
): { catalogJson: string; catalogEtag: string; lookup: HolidayV2CatalogLookup } {
  const catalogAcc = createHolidayV2CatalogAccumulator();
  for (const batch of source.iterateAllBatches()) {
    ingestBatchIntoCatalog(catalogAcc, batch, options.todayIso);
  }
  const built = catalogAcc.finalize(options.gen, options.updatedAt);
  const catalogJson = JSON.stringify(built.catalog);
  const catalogEtag = (options.computeEtag ?? computePureEtag)(catalogJson);
  const lookup: HolidayV2CatalogLookup = {
    hotelIndexByKey: built.hotelIndexByKey,
    hotelSlugByIndex: built.hotelSlugByIndex,
    operatorIndexByName: built.operatorIndexByName,
    originIndexByCode: built.originIndexByCode,
    totalHotels: built.catalog.hotels.length,
  };
  return { catalogJson, catalogEtag, lookup };
}

function recordSingleMonthRow(
  row: EncodedV2OfferRow,
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: OriginSeoStreamContext,
  ctx: StreamBuildContext,
): void {
  addRowToOriginStream(originAcc, row);
  addRowToOriginSeoContext(originSeo, row);
  addRowToOriginStream(ctx.allAcc, row);
  if (isPl15) addRowToOriginStream(ctx.pl15Acc, row);
  ctx.activeSourcesSet.add(row.offer.sourceHost);
  addRowToSeoSummaryStream(ctx.seoAcc, row);
}

function ingestSingleOriginMonthOffer(
  offer: HolidayScoredOffer,
  termsAcc: TermsShardAccumulator,
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: OriginSeoStreamContext,
  ctx: StreamBuildContext,
): void {
  const row = termsAcc.addOffer(offer, ctx.lookup, ctx.options.todayIso);
  if (!row) return;
  recordSingleMonthRow(row, isPl15, originAcc, originSeo, ctx);
}

function streamOriginMonthOffers(
  source: HolidayV2OfferSource,
  airportCode: string,
  yearMonth: string,
): Iterable<HolidayScoredOffer> {
  if (source.iterateOriginMonth) return source.iterateOriginMonth(airportCode, yearMonth);
  return source.loadOriginMonth(airportCode, yearMonth);
}

function* emitSingleOriginMonthIfNonEmpty(
  airportCode: string,
  yearMonth: string,
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: OriginSeoStreamContext,
  emittedMonths: string[],
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const termsAcc = createTermsShardAccumulator({
    origin: airportCode,
    shardKey: yearMonth,
    yearMonth,
    gen: ctx.options.gen,
    includeOrigin: false,
  });
  for (const offer of streamOriginMonthOffers(ctx.source, airportCode, yearMonth)) {
    ingestSingleOriginMonthOffer(offer, termsAcc, isPl15, originAcc, originSeo, ctx);
  }
  const shard = termsAcc.finalize();
  if (!shard) return;
  emittedMonths.push(yearMonth);
  yield [v2SingleOriginTermsPath(airportCode, yearMonth, ctx.options.gen), JSON.stringify(shard)];
}

function* emitStreamedSingleOrigin(
  airport: HolidayAirportSpec,
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const originAcc = createOriginStreamAccumulator();
  const originSeo = createOriginSeoStreamContext(airport.code);
  const isPl15 = PL15_ORIGIN_SET.has(airport.code);
  const months = [...ctx.source.listOriginMonths(airport.code)].sort(compareAscii);
  const emittedMonths: string[] = [];

  for (const yearMonth of months) {
    yield* emitSingleOriginMonthIfNonEmpty(
      airport.code,
      yearMonth,
      isPl15,
      originAcc,
      originSeo,
      emittedMonths,
      ctx,
    );
  }

  const hotelCount = originAcc.browseByHotel.size;
  yield [
    v2BrowsePath(airport.code, ctx.options.gen),
    JSON.stringify(
      buildBrowseShardFromMap(
        airport.code,
        originAcc.browseByHotel,
        ctx.options.gen,
        ctx.options.todayIso,
        false,
      ),
    ),
  ];
  yield [
    v2CalendarPath(airport.code, ctx.options.gen),
    JSON.stringify(
      buildCalendarShardFromMap(
        airport.code,
        originAcc.calendarByDay,
        ctx.options.gen,
        ctx.options.updatedAt,
      ),
    ),
  ];
  ctx.statsByOrigin.set(airport.code, {
    offerCount: originAcc.offerCount,
    hotelCount,
    minPricePln: originAcc.minPricePln,
    termShards: emittedMonths,
  });
  commitOriginSeoContext(ctx.seoAcc, originSeo);
}

function compareDecadeKeyAsc(a: HolidayV2AggregateDecadeKey, b: HolidayV2AggregateDecadeKey): number {
  const monthDiff = compareAscii(a.yearMonth, b.yearMonth);
  if (monthDiff !== 0) return monthDiff;
  return a.decade - b.decade;
}

function streamAggregateDecadeOffers(
  source: HolidayV2OfferSource,
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
  pl15Only: boolean,
): Iterable<HolidayScoredOffer> {
  if (source.iterateAggregateDecade) {
    return source.iterateAggregateDecade(yearMonth, decade, pl15Only);
  }
  return source.loadAggregateDecade(yearMonth, decade, pl15Only);
}

function* emitAggregateDecadeIfNonEmpty(
  origin: HolidayV2AggregateOrigin,
  bucket: HolidayV2AggregateDecadeKey,
  pl15Only: boolean,
  termShards: string[],
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const shardKey = formatAggregateTermShardKey(bucket.yearMonth, bucket.decade);
  const offers = streamAggregateDecadeOffers(ctx.source, bucket.yearMonth, bucket.decade, pl15Only);
  const shard = buildTermsShardFromIterable(offers, {
    origin,
    shardKey,
    yearMonth: bucket.yearMonth,
    gen: ctx.options.gen,
    includeOrigin: true,
    todayIso: ctx.options.todayIso,
    lookup: ctx.lookup,
  });
  if (!shard) return;
  termShards.push(shardKey);
  yield [
    v2AggregateTermsPath(origin, bucket.yearMonth, bucket.decade, ctx.options.gen),
    JSON.stringify(shard),
  ];
}

function* emitStreamedAggregateOrigin(
  origin: HolidayV2AggregateOrigin,
  pl15Only: boolean,
  acc: OriginStreamAccumulator,
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const hotelCount = acc.browseByHotel.size;
  yield [
    v2BrowsePath(origin, ctx.options.gen),
    JSON.stringify(
      buildBrowseShardFromMap(origin, acc.browseByHotel, ctx.options.gen, ctx.options.todayIso, true),
    ),
  ];
  acc.browseByHotel.clear();

  yield [
    v2CalendarPath(origin, ctx.options.gen),
    JSON.stringify(
      buildCalendarShardFromMap(origin, acc.calendarByDay, ctx.options.gen, ctx.options.updatedAt),
    ),
  ];
  acc.calendarByDay.clear();

  const decades = [...ctx.source.listAggregateDecades(pl15Only)].sort(compareDecadeKeyAsc);
  const termShards: string[] = [];
  for (const bucket of decades) {
    yield* emitAggregateDecadeIfNonEmpty(origin, bucket, pl15Only, termShards, ctx);
  }

  ctx.statsByOrigin.set(origin, {
    offerCount: acc.offerCount,
    hotelCount,
    minPricePln: acc.minPricePln,
    termShards,
  });
}

export function* iterateHolidayV2ArtifactsFromSource(
  source: HolidayV2OfferSource,
  options: HolidayV2BuildOptions,
): Generator<HolidayV2ArtifactEntry> {
  const { catalogJson, catalogEtag, lookup } = buildCatalogFromSource(source, options);
  yield [v2CatalogPath(options.gen), catalogJson];

  const ctx: StreamBuildContext = {
    source,
    lookup,
    options,
    allAcc: createOriginStreamAccumulator(),
    pl15Acc: createOriginStreamAccumulator(),
    activeSourcesSet: new Set(),
    seoAcc: createSeoSummaryStreamAccumulator(),
    statsByOrigin: new Map(),
  };

  for (const airport of HOLIDAY_AIRPORTS) {
    yield* emitStreamedSingleOrigin(airport, ctx);
  }
  yield* emitStreamedAggregateOrigin('PL15', true, ctx.pl15Acc, ctx);
  yield* emitStreamedAggregateOrigin('ALL', false, ctx.allAcc, ctx);

  const activeSources = orderedActiveSources(ctx.activeSourcesSet);
  const seoSummary = finalizeSeoSummaryStream(
    ctx.seoAcc,
    ctx.allAcc.offerCount,
    lookup.totalHotels,
    activeSources,
    options,
  );
  yield [v2SeoSummaryPath(options.gen), JSON.stringify(seoSummary)];

  const manifest = buildHolidayV2Manifest(
    ctx.statsByOrigin,
    ctx.allAcc.offerCount,
    lookup.totalHotels,
    activeSources,
    catalogEtag,
    options,
  );
  yield [MANIFEST_OBJECT_PATH, JSON.stringify(manifest)];
}

function pushGroupedOffer(
  map: Map<string, HolidayScoredOffer[]>,
  key: string,
  offer: HolidayScoredOffer,
): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(offer);
    return;
  }
  map.set(key, [offer]);
}

function registerMemorySourceOffer(
  offer: HolidayScoredOffer,
  byOriginMonth: Map<string, Map<string, HolidayScoredOffer[]>>,
  allDecades: Map<string, HolidayScoredOffer[]>,
  pl15Decades: Map<string, HolidayScoredOffer[]>,
): void {
  const yearMonth = offer.departureDate.slice(0, 7);
  const day = Number(offer.departureDate.slice(8, 10));
  const decade = decadeBucketForDay(day);
  const decadeKey = formatAggregateTermShardKey(yearMonth, decade);

  let originMap = byOriginMonth.get(offer.originIata);
  if (!originMap) {
    originMap = new Map();
    byOriginMonth.set(offer.originIata, originMap);
  }
  pushGroupedOffer(originMap, yearMonth, offer);
  pushGroupedOffer(allDecades, decadeKey, offer);
  if (PL15_ORIGIN_SET.has(offer.originIata)) {
    pushGroupedOffer(pl15Decades, decadeKey, offer);
  }
}

function parseAggregateDecadeKey(key: string): HolidayV2AggregateDecadeKey {
  return {
    yearMonth: key.slice(0, 7),
    decade: Number(key.slice(-1)) as HolidayV2DecadeBucket,
  };
}

function createInMemoryOfferSource(
  offers: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayV2OfferSource {
  const activeOffers = offers.filter((offer) => isActiveV2Offer(offer, todayIso));
  const byOriginMonth = new Map<string, Map<string, HolidayScoredOffer[]>>();
  const allDecades = new Map<string, HolidayScoredOffer[]>();
  const pl15Decades = new Map<string, HolidayScoredOffer[]>();

  for (const offer of activeOffers) {
    registerMemorySourceOffer(offer, byOriginMonth, allDecades, pl15Decades);
  }

  return {
    iterateAllBatches: () => (activeOffers.length > 0 ? [activeOffers] : []),
    listOriginMonths: (origin) => [...(byOriginMonth.get(origin)?.keys() ?? [])].sort(compareAscii),
    loadOriginMonth: (origin, yearMonth) => byOriginMonth.get(origin)?.get(yearMonth) ?? [],
    listAggregateDecades: (pl15Only) =>
      [...(pl15Only ? pl15Decades : allDecades).keys()]
        .sort(compareAscii)
        .map(parseAggregateDecadeKey),
    loadAggregateDecade: (yearMonth, decade, pl15Only) =>
      (pl15Only ? pl15Decades : allDecades).get(formatAggregateTermShardKey(yearMonth, decade)) ??
      [],
  };
}

export function* iterateHolidayV2Artifacts(
  offers: readonly HolidayScoredOffer[],
  options: HolidayV2BuildOptions,
): Generator<HolidayV2ArtifactEntry> {
  const source = createInMemoryOfferSource(offers, options.todayIso);
  yield* iterateHolidayV2ArtifactsFromSource(source, options);
}

export function collectHolidayV2Artifacts(
  offers: readonly HolidayScoredOffer[],
  options: HolidayV2BuildOptions,
): Map<string, string> {
  const artifacts = new Map<string, string>();
  for (const [objectPath, jsonString] of iterateHolidayV2Artifacts(offers, options)) {
    artifacts.set(objectPath, jsonString);
  }
  return artifacts;
}
