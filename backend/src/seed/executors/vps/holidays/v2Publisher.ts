import { createHash, randomBytes, type Hash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import type { HolidaySourceHost } from '../../../../config/holidayProviders';
import {
  ISO_DATE_RE,
  KNOWN_ORIGIN_IATAS,
  v2SingleOriginTermsPath,
  type BoardGroup,
  type HolidayDiscountSource,
  type HolidayV2BoardCode,
  type HolidayV2Catalog,
  type HolidayV2Manifest,
  type HolidayV2OriginManifestEntry,
  type HolidayV2TermsShard,
} from '../../../../config/holidays';
import {
  diffIsoDays,
  HOLIDAY_SIGNAL_CITY_BREAK,
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LAST_MINUTE,
  HOLIDAY_SIGNAL_OP_PROMO,
  HOLIDAY_SIGNAL_ROUND_TRIP,
  isValidIsoDate,
  TG_CITY_BREAK,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../../../../config/holidaySignals';
import {
  countStagedScoredOffers,
  iterateStagedScoredAggregateDecade,
  iterateStagedScoredOffers,
  iterateStagedScoredOriginMonth,
  listStagedScoredAggregateDecades,
  listStagedScoredOriginMonths,
  stageScoredOfferBatch,
  type HolidaysLocalDb,
} from '../../../../holidays/holidaysLocalDb';
import {
  createHolidayCdnPublisher,
  DEFAULT_HOLIDAYS_CDN_DIR,
  DEFAULT_MIN_KEPT_GENERATIONS,
  MANIFEST_OBJECT_PATH,
  selectKeptGenerations,
  type HolidayCdnPruneResult,
  type HolidayCdnPublisher,
  type HolidayCdnPublishResult,
} from '../../../../holidays/infra/cdnPublisher';
import type { HolidayProviderResult } from '../../../../holidays/provider';
import type { HolidayScoredOffer } from '../../../../holidays/types';
import {
  decodeV2OfferUrl,
  iterateHolidayV2ArtifactsFromSource,
  rebuildManifestJsonWithEnabledState,
  type HolidayV2OfferSource,
} from '../../../../holidays/v2';
import { snitchReport, type SnitchEnv } from '../../../alert';
import {
  checkPerAirportRetentionGuard,
  evaluateV2PublishGuard,
  type PrimaryFlyGuardResult,
} from './guards';
import { fetchWorkerKillSwitchStatus, type WorkerStateResponse } from './killSwitch';
import { logHolidays } from './log';
import type {
  HolidaysJobOptions,
  ToggleManifestOptions,
  ToggleManifestResult,
} from './types';
import {
  persistV2PublishedBaseline,
  readPublishedManifestJson,
  resolveV2BaselineSnapshot,
} from './v2ManifestStore';

export const DEGRADED_MARKER_FILENAME = '.v2-degraded-gen';
export const META_V2_CARRIED_ORIGIN_SINCE_KEY = 'v2_carried_origin_since';
export const MAX_CARRY_FORWARD_DAYS = 2;

const VALID_GENERATION_RE = /^[A-Za-z0-9_-]+$/;
const SCORED_STREAM_BATCH_SIZE = 2_000;
const MARKER_DIR_MODE = 0o755;
const MARKER_FILE_MODE = 0o644;

const BOARD_METADATA_BY_CODE: Readonly<
  Record<HolidayV2BoardCode, { group: BoardGroup; desc: string; extraTags: number }>
> = {
  AI: { group: 'all_inclusive', desc: 'All Inclusive', extraTags: 0 },
  UAI: {
    group: 'all_inclusive',
    desc: 'Ultra All Inclusive',
    extraTags: TG_ULTRA_OR_24H_ALL_INCLUSIVE,
  },
  HB: { group: 'hb', desc: 'Śniadania i obiadokolacje', extraTags: 0 },
  BB: { group: 'bb', desc: 'Śniadania', extraTags: 0 },
  FB: { group: 'fb', desc: 'Pełne wyżywienie', extraTags: 0 },
  RO: { group: 'ro', desc: 'Bez wyżywienia', extraTags: 0 },
  PROG: { group: 'prog', desc: 'Wg programu', extraTags: 0 },
};

export function computeKeptGenerations(
  currentGen: string,
  previousGens: readonly string[],
): string[] {
  return selectKeptGenerations(currentGen, previousGens, DEFAULT_MIN_KEPT_GENERATIONS);
}

export function updateContentHashForBatch(hash: Hash, scored: readonly HolidayScoredOffer[]): void {
  for (const offer of scored) {
    hash.update(`${offer.sourceHost}:${offer.sourceOfferId}:${offer.pricePln}|`);
  }
}

function formatUtcGenerationStamp(nowMs: number): string {
  return new Date(nowMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function validateExplicitGeneration(explicit: string): string {
  if (!VALID_GENERATION_RE.test(explicit)) {
    throw new Error(`Invalid v2Generation value: ${explicit}`);
  }
  return explicit;
}

export function resolveV2GenerationFromHash(
  contentHashHex: string,
  opts: Pick<HolidaysJobOptions, 'nowMs' | 'v2Generation'>,
): string {
  const explicit = opts.v2Generation?.trim();
  if (explicit) return validateExplicitGeneration(explicit);
  return `${formatUtcGenerationStamp(opts.nowMs)}-${contentHashHex}`;
}

export function resolveV2Generation(
  offers: readonly HolidayScoredOffer[],
  opts: Pick<HolidaysJobOptions, 'nowMs' | 'v2Generation'>,
): string {
  const hash = createHash('sha256');
  updateContentHashForBatch(hash, offers);
  return resolveV2GenerationFromHash(hash.digest('hex').slice(0, 8), opts);
}

function computeArtifactEtag(jsonString: string): string {
  const digest = createHash('sha256').update(jsonString).digest('hex').slice(0, 16);
  return `"${digest}"`;
}

export function resolveCdnPublisher(
  opts: Pick<HolidaysJobOptions, 'dryRun' | 'cdnPublisher' | 'cdnEnv'>,
): HolidayCdnPublisher | null {
  if (opts.dryRun) return null;
  if (opts.cdnPublisher) return opts.cdnPublisher;
  if (opts.cdnEnv) return createHolidayCdnPublisher(opts.cdnEnv);
  if (process.env.HOLIDAYS_CDN_MODE || process.env.HOLIDAYS_CDN_DIR) {
    return createHolidayCdnPublisher(process.env);
  }
  return null;
}

export function createSqliteV2OfferSource(sqlite: DatabaseSync): HolidayV2OfferSource {
  return {
    iterateAllBatches: () => iterateStagedScoredOffers(sqlite, SCORED_STREAM_BATCH_SIZE),
    listOriginMonths: (origin) => listStagedScoredOriginMonths(sqlite, origin),
    loadOriginMonth: (origin, yearMonth) =>
      iterateStagedScoredOriginMonth(sqlite, origin, yearMonth),
    iterateOriginMonth: (origin, yearMonth) =>
      iterateStagedScoredOriginMonth(sqlite, origin, yearMonth),
    listAggregateDecades: (pl15Only) => listStagedScoredAggregateDecades(sqlite, pl15Only),
    loadAggregateDecade: (yearMonth, decade, pl15Only) =>
      iterateStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only),
    iterateAggregateDecade: (yearMonth, decade, pl15Only) =>
      iterateStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only),
  };
}

export interface PublishV2ShardsResult {
  publish: HolidayCdnPublishResult | null;
  prune: HolidayCdnPruneResult | null;
  warning: string | null;
}

async function reportV2PublishGuardAbort(
  guardReason: string,
  previousOfferCount: number,
  nextOfferCount: number,
  previousGens: readonly string[],
  snitchEnv: SnitchEnv,
): Promise<void> {
  logHolidays(`aborting v2 CDN publish: ${guardReason}`);
  if (nextOfferCount === 0 && previousGens.length === 0) return;
  await snitchReport(snitchEnv, 'panperyskop/holidays/v2-publish-guard', 'failed', {
    message: `Aborted v2 CDN publish to preserve live catalog: ${guardReason}`,
    data: { guardReason, previousOfferCount, nextOfferCount, previousGens },
  });
}

async function reportV2PublishDegradedWarning(
  warning: string,
  flyGuard: PrimaryFlyGuardResult,
  generation: string,
  nextOfferCount: number,
  snitchEnv: SnitchEnv,
): Promise<void> {
  await snitchReport(snitchEnv, 'panperyskop/holidays/v2-publish-degraded', 'partial', {
    message: `Published v2 CDN with degraded coverage: ${warning}`,
    data: {
      generation,
      warning,
      completedCount: flyGuard.completedCount,
      requiredCount: flyGuard.requiredCount,
      missingOrigins: flyGuard.missingOrigins,
      nextOfferCount,
    },
  });
}

function resolveLocalCdnDir(
  opts: Pick<HolidaysJobOptions, 'cdnEnv' | 'cdnPublisher'>,
): string | null {
  const mode = (opts.cdnEnv?.HOLIDAYS_CDN_MODE ?? process.env.HOLIDAYS_CDN_MODE ?? '')
    .trim()
    .toLowerCase();
  if (mode && mode !== 'local') return null;
  const dir = opts.cdnEnv?.HOLIDAYS_CDN_DIR?.trim() || process.env.HOLIDAYS_CDN_DIR?.trim();
  if (dir) return dir;
  if (!opts.cdnPublisher && mode === 'local') return DEFAULT_HOLIDAYS_CDN_DIR;
  return null;
}

function readDegradedMarkerSafe(cdnDir: string): string | null {
  const markerPath = join(cdnDir, DEGRADED_MARKER_FILENAME);
  if (!existsSync(markerPath)) return null;
  try {
    const content = readFileSync(markerPath, 'utf8').trim();
    return content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

function unlinkIgnoreMissing(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
  }
}

function unlinkBestEffort(filePath: string): void {
  try {
    unlinkIgnoreMissing(filePath);
  } catch {
    return;
  }
}

function writeDegradedMarker(cdnDir: string, gen: string): void {
  mkdirSync(cdnDir, { recursive: true, mode: MARKER_DIR_MODE });
  chmodSync(cdnDir, MARKER_DIR_MODE);
  const markerPath = join(cdnDir, DEGRADED_MARKER_FILENAME);
  const tmpPath = `${markerPath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmpPath, `${gen}\n`, { mode: MARKER_FILE_MODE });
    chmodSync(tmpPath, MARKER_FILE_MODE);
    renameSync(tmpPath, markerPath);
  } catch (err) {
    unlinkBestEffort(tmpPath);
    throw err;
  }
}

function writeDegradedMarkerSafely(cdnDir: string | null, gen: string): boolean {
  if (!cdnDir) return false;
  try {
    writeDegradedMarker(cdnDir, gen);
    return true;
  } catch (err) {
    logHolidays(`WARN: failed to write degraded marker for ${gen}: ${(err as Error).message}`);
    return false;
  }
}

function clearDegradedMarkerSafely(cdnDir: string | null): void {
  if (!cdnDir) return;
  try {
    unlinkIgnoreMissing(join(cdnDir, DEGRADED_MARKER_FILENAME));
  } catch (err) {
    logHolidays(`WARN: failed to clear degraded marker: ${(err as Error).message}`);
  }
}

function restoreDegradedMarkerSafely(
  cdnDir: string | null,
  previousMarkerGen: string | null,
): void {
  if (!cdnDir) return;
  if (previousMarkerGen) {
    writeDegradedMarkerSafely(cdnDir, previousMarkerGen);
    return;
  }
  clearDegradedMarkerSafely(cdnDir);
}

function ensureCarriedMetaTable(sqlite: DatabaseSync): void {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS local_holidays_meta (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL,
       updated_at INTEGER NOT NULL
     );`,
  );
}

function recordValidCarriedOriginSince(
  target: Map<string, string>,
  code: string,
  rawSince: unknown,
): void {
  if (!KNOWN_ORIGIN_IATAS.has(code)) return;
  if (typeof rawSince !== 'string' || !isValidIsoDate(rawSince)) return;
  target.set(code, rawSince);
}

function parseCarriedOriginSinceObject(parsed: unknown): Map<string, string> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
  const map = new Map<string, string>();
  Object.entries(parsed as Record<string, unknown>).forEach(([code, value]) =>
    recordValidCarriedOriginSince(map, code, value),
  );
  return map;
}

function parseCarriedOriginSinceJson(raw: string): Map<string, string> {
  try {
    return parseCarriedOriginSinceObject(JSON.parse(raw) as unknown);
  } catch {
    return new Map();
  }
}

export function readStoredCarriedOriginSince(sqlite: DatabaseSync): Map<string, string> {
  ensureCarriedMetaTable(sqlite);
  const row = sqlite
    .prepare('SELECT value FROM local_holidays_meta WHERE key = ?')
    .get(META_V2_CARRIED_ORIGIN_SINCE_KEY) as { value?: string } | undefined;
  if (!row?.value) return new Map();
  return parseCarriedOriginSinceJson(row.value);
}

export function persistCarriedOriginSince(
  sqlite: DatabaseSync,
  carriedSince: ReadonlyMap<string, string>,
  nowMs: number,
): void {
  ensureCarriedMetaTable(sqlite);
  const serialized = JSON.stringify(Object.fromEntries(carriedSince.entries()));
  sqlite
    .prepare(
      `INSERT INTO local_holidays_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .run(META_V2_CARRIED_ORIGIN_SINCE_KEY, serialized, nowMs);
}

export function computeNextCarriedOriginSince(
  previousSince: ReadonlyMap<string, string>,
  carriedCounts: ReadonlyMap<string, number>,
  missingOrigins: readonly string[],
  freshOriginCounts: ReadonlyMap<string, number>,
  todayIso: string,
): Map<string, string> {
  const missingSet = new Set(missingOrigins);
  const next = new Map<string, string>();
  [...previousSince.entries()]
    .filter(([code]) => missingSet.has(code) && (freshOriginCounts.get(code) ?? 0) === 0)
    .forEach(([code, sinceIso]) => next.set(code, sinceIso));
  [...carriedCounts.keys()]
    .filter((code) => !next.has(code))
    .forEach((code) => next.set(code, todayIso));
  return next;
}

export function mergeDegradedOriginCounts(
  previousCounts: ReadonlyMap<string, number>,
  nextCounts: ReadonlyMap<string, number>,
  missingOrigins: readonly string[] = [],
): Map<string, number> {
  const missingSet = new Set(missingOrigins);
  const merged = new Map<string, number>();
  nextCounts.forEach((next, code) => {
    const prev = previousCounts.get(code) ?? 0;
    merged.set(code, missingSet.has(code) ? Math.max(prev, next) : next);
  });
  [...missingSet]
    .filter((code) => !merged.has(code) && previousCounts.has(code))
    .forEach((code) => {
      merged.set(code, previousCounts.get(code)!);
    });
  return merged;
}

function mergeOriginCountsWithCarried(
  nextCounts: ReadonlyMap<string, number>,
  carriedCounts: ReadonlyMap<string, number>,
): Map<string, number> {
  const merged = new Map<string, number>();
  for (const [code, count] of nextCounts) {
    merged.set(code, count);
  }
  for (const [code, count] of carriedCounts) {
    merged.set(code, (merged.get(code) ?? 0) + count);
  }
  return merged;
}

export function resolvePersistedV2Baseline(
  isDegraded: boolean,
  previousOfferCount: number,
  nextOfferCount: number,
  previousOriginCounts: ReadonlyMap<string, number>,
  nextOriginCounts: ReadonlyMap<string, number>,
  missingOrigins: readonly string[] = [],
): { offerCount: number; originCounts: ReadonlyMap<string, number> } {
  if (!isDegraded) {
    return { offerCount: nextOfferCount, originCounts: nextOriginCounts };
  }
  return {
    offerCount: Math.max(previousOfferCount, nextOfferCount),
    originCounts: mergeDegradedOriginCounts(
      previousOriginCounts,
      nextOriginCounts,
      missingOrigins,
    ),
  };
}

function readLocalFileOrGzip(absPlain: string): string | null {
  if (existsSync(absPlain)) return readFileSync(absPlain, 'utf8');
  const absGz = `${absPlain}.gz`;
  if (existsSync(absGz)) return gunzipSync(readFileSync(absGz)).toString('utf8');
  return null;
}

function readLocalJsonArtifact<T>(cdnDir: string, relativePath: string): T | null {
  const absRoot = resolve(cdnDir);
  const absPlain = resolve(absRoot, relativePath);
  if (!absPlain.startsWith(`${absRoot}${sep}`)) return null;
  const raw = readLocalFileOrGzip(absPlain);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function parseCatalogHotelKey(
  hotelId: string,
  sourceHost: HolidaySourceHost,
): { hotelKey: string; giataCode: string | null } {
  if (hotelId.startsWith('giata:')) {
    const giataCode = hotelId.slice('giata:'.length).trim();
    return { hotelKey: giataCode || hotelId, giataCode: giataCode || null };
  }
  const hostPrefix = `${sourceHost}:`;
  if (hotelId.startsWith(hostPrefix)) {
    return { hotelKey: hotelId.slice(hostPrefix.length).trim() || hotelId, giataCode: null };
  }
  const colonIdx = hotelId.indexOf(':');
  const suffix = colonIdx >= 0 ? hotelId.slice(colonIdx + 1).trim() : hotelId.trim();
  return { hotelKey: suffix || hotelId, giataCode: null };
}

function resolveCarriedDiscountSource(flagsMask: number): HolidayDiscountSource | null {
  if ((flagsMask & HOLIDAY_SIGNAL_HIST_DROP) !== 0) return 'hist';
  if ((flagsMask & HOLIDAY_SIGNAL_OP_PROMO) !== 0) return 'op';
  return null;
}

function reconstructCarriedSignalTags(flagsMask: number): number {
  let tags = 0;
  if ((flagsMask & HOLIDAY_SIGNAL_FIRST_MINUTE) !== 0) tags |= TG_FIRST_MINUTE;
  if ((flagsMask & HOLIDAY_SIGNAL_LAST_MINUTE) !== 0) tags |= TG_LAST_MINUTE;
  if ((flagsMask & HOLIDAY_SIGNAL_CITY_BREAK) !== 0) tags |= TG_CITY_BREAK;
  if ((flagsMask & HOLIDAY_SIGNAL_ROUND_TRIP) !== 0) tags |= TG_ROUND_TRIP;
  return tags;
}

function resolveCarriedDiscount(
  pricePln: number,
  refPricePln: number,
  flagsMask: number,
): Pick<
  HolidayScoredOffer,
  'previousPricePln' | 'discountPercent' | 'discountSource' | 'operatorRefPln'
> {
  if (!Number.isFinite(refPricePln) || refPricePln <= pricePln) {
    return {
      previousPricePln: null,
      discountPercent: null,
      discountSource: null,
      operatorRefPln: null,
    };
  }
  const discountPercent = Math.round(((refPricePln - pricePln) / refPricePln) * 100);
  const discountSource = resolveCarriedDiscountSource(flagsMask);
  return {
    previousPricePln: refPricePln,
    discountPercent,
    discountSource,
    operatorRefPln: discountSource === 'op' ? refPricePln : null,
  };
}

function buildDepartureIso(baseDay: string, dayOffset: number): string | null {
  if (!ISO_DATE_RE.test(baseDay)) return null;
  const day = Math.floor(dayOffset) + 1;
  if (day < 1 || day > 31) return null;
  const iso = `${baseDay.slice(0, 8)}${String(day).padStart(2, '0')}`;
  return ISO_DATE_RE.test(iso) ? iso : null;
}

function decodeCarriedTermsRow(
  shard: HolidayV2TermsShard,
  catalog: HolidayV2Catalog,
  originCode: string,
  idx: number,
  todayIso: string,
  nowMs: number,
): HolidayScoredOffer | null {
  const hotel = catalog.hotels[shard.h[idx]];
  const sourceHost = catalog.sources[shard.src[idx]];
  const tourOperator = catalog.operators[shard.op[idx]];
  const boardCode = catalog.boards[shard.b[idx]];
  if (!hotel || !sourceHost || !tourOperator || !boardCode) return null;

  const country = catalog.countries[hotel[2]];
  const region = catalog.regions[hotel[3]];
  const boardMeta = BOARD_METADATA_BY_CODE[boardCode];
  const departureDate = buildDepartureIso(shard.baseDay, shard.d[idx]);
  if (!country || !region || !boardMeta || !departureDate || departureDate < todayIso) {
    return null;
  }

  const token = shard.u[idx];
  const offerUrl = token ? decodeV2OfferUrl(sourceHost, hotel[8], token) : null;
  if (!offerUrl) return null;

  const pricePln = shard.z[idx];
  const flagsMask = shard.fl[idx] ?? 0;
  const tagsMask = (hotel[9] ?? 0) | boardMeta.extraTags | reconstructCarriedSignalTags(flagsMask);
  const { hotelKey, giataCode } = parseCatalogHotelKey(hotel[0], sourceHost);
  const discount = resolveCarriedDiscount(pricePln, shard.r[idx] ?? 0, flagsMask);
  const rawMaxOp = shard.mp?.[idx] ?? 0;
  const sourceOfferId = `${originCode}:${shard.shardKey}:${idx}:${token}`;

  return {
    sourceHost,
    sourceOfferId,
    offerKey: `${sourceHost}:${sourceOfferId}`,
    routeMonthKey: `${hotelKey}:${originCode}:${departureDate.slice(0, 7)}`,
    hotelKey,
    hotelName: hotel[1],
    country,
    region,
    city: null,
    tourOperator,
    operatorCode: '',
    stars: hotel[4],
    rating5: hotel[5] > 0 ? hotel[5] / 100 : null,
    reviewsCount: hotel[6] > 0 ? hotel[6] : null,
    originIata: originCode,
    departureDate,
    nights: shard.ni[idx],
    boardGroup: boardMeta.group,
    boardDesc: boardMeta.desc,
    pricePln,
    operatorRefPln: discount.operatorRefPln,
    imageUrl: hotel[7],
    offerUrl,
    tagsMask,
    flagsMask,
    giataCode,
    regionCluster: region.toLowerCase(),
    firstSeenAt: catalog.updatedAt || nowMs,
    discountPercent: discount.discountPercent,
    previousPricePln: discount.previousPricePln,
    discountSource: discount.discountSource,
    cornerBadge: null,
    operatorCount: Math.max(1, shard.oc[idx] ?? 1),
    maxOperatorPricePln: rawMaxOp > pricePln ? rawMaxOp : null,
    score: (shard.sc[idx] ?? 0) / 10,
  };
}

function stageCarriedTermsShard(
  sqlite: DatabaseSync,
  shard: HolidayV2TermsShard,
  catalog: HolidayV2Catalog,
  originCode: string,
  todayIso: string,
  nowMs: number,
): number {
  const batch: HolidayScoredOffer[] = [];
  let stagedCount = 0;
  for (let idx = 0; idx < shard.count; idx += 1) {
    const offer = decodeCarriedTermsRow(shard, catalog, originCode, idx, todayIso, nowMs);
    if (!offer) continue;
    batch.push(offer);
    if (batch.length < SCORED_STREAM_BATCH_SIZE) continue;
    stageScoredOfferBatch(sqlite, batch);
    stagedCount += batch.length;
    batch.length = 0;
  }
  if (batch.length > 0) {
    stageScoredOfferBatch(sqlite, batch);
    stagedCount += batch.length;
  }
  return stagedCount;
}

function carryForwardSingleOrigin(
  sqlite: DatabaseSync,
  cdnDir: string,
  priorGen: string,
  catalog: HolidayV2Catalog,
  originEntry: HolidayV2OriginManifestEntry,
  todayIso: string,
  nowMs: number,
): number {
  let originCount = 0;
  for (const yearMonth of originEntry.termShards) {
    const shardPath = v2SingleOriginTermsPath(originEntry.code, yearMonth, priorGen);
    const shard = readLocalJsonArtifact<HolidayV2TermsShard>(cdnDir, shardPath);
    if (!shard || shard.v !== 2 || !Array.isArray(shard.h)) continue;
    originCount += stageCarriedTermsShard(sqlite, shard, catalog, originEntry.code, todayIso, nowMs);
  }
  return originCount;
}

function isOriginCarryExpired(
  originCode: string,
  carriedSince: ReadonlyMap<string, string>,
  todayIso: string,
): boolean {
  const sinceIso = carriedSince.get(originCode);
  if (!sinceIso) return false;
  const ageDays = diffIsoDays(sinceIso, todayIso);
  if (ageDays === null || ageDays <= MAX_CARRY_FORWARD_DAYS) return false;
  logHolidays(
    `WARN: skipping carry-forward for ${originCode}: carried since ${sinceIso} (${ageDays}d > ${MAX_CARRY_FORWARD_DAYS}d cap)`,
  );
  return true;
}

function selectCarryForwardTargets(
  sqlite: DatabaseSync,
  missingOrigins: readonly string[],
  priorManifest: HolidayV2Manifest,
  carriedSince: ReadonlyMap<string, string>,
  todayIso: string,
): HolidayV2OriginManifestEntry[] {
  const missingSet = new Set(missingOrigins);
  return priorManifest.origins.filter(
    (entry) =>
      missingSet.has(entry.code) &&
      entry.termShards.length > 0 &&
      listStagedScoredOriginMonths(sqlite, entry.code).length === 0 &&
      !isOriginCarryExpired(entry.code, carriedSince, todayIso),
  );
}

function carryForwardMissingOrigins(
  sqlite: DatabaseSync,
  cdnDir: string | null,
  missingOrigins: readonly string[],
  carriedSince: ReadonlyMap<string, string>,
  todayIso: string,
  nowMs: number,
): Map<string, number> {
  const carried = new Map<string, number>();
  if (!cdnDir || missingOrigins.length === 0) return carried;
  const priorManifest = readLocalJsonArtifact<HolidayV2Manifest>(cdnDir, MANIFEST_OBJECT_PATH);
  if (!priorManifest || priorManifest.v !== 2 || !Array.isArray(priorManifest.origins)) {
    return carried;
  }
  const targets = selectCarryForwardTargets(
    sqlite,
    missingOrigins,
    priorManifest,
    carriedSince,
    todayIso,
  );
  if (targets.length === 0) return carried;
  const priorCatalog = readLocalJsonArtifact<HolidayV2Catalog>(cdnDir, priorManifest.catalogPath);
  if (!priorCatalog || priorCatalog.v !== 2 || !Array.isArray(priorCatalog.hotels)) {
    return carried;
  }
  for (const entry of targets) {
    const count = carryForwardSingleOrigin(
      sqlite,
      cdnDir,
      priorManifest.gen,
      priorCatalog,
      entry,
      todayIso,
      nowMs,
    );
    if (count > 0) carried.set(entry.code, count);
  }
  return carried;
}

function logCarriedOriginsIfAny(carried: ReadonlyMap<string, number>): void {
  if (carried.size === 0) return;
  const summary = [...carried.entries()].map(([code, count]) => `${code}=${count}`).join(', ');
  logHolidays(`carried forward prior-generation v2 offers for missing origins: ${summary}`);
}

interface EffectivePublishCounts {
  offerCount: number;
  originCounts: ReadonlyMap<string, number>;
  carried: ReadonlyMap<string, number>;
}

function prepareEffectivePublishCounts(
  sqlite: DatabaseSync,
  localCdnDir: string | null,
  warning: string | null,
  missingOrigins: readonly string[],
  carriedSince: ReadonlyMap<string, string>,
  nextOfferCount: number,
  nextOriginCounts: ReadonlyMap<string, number>,
  todayIso: string,
  nowMs: number,
): EffectivePublishCounts {
  if (!warning) {
    return { offerCount: nextOfferCount, originCounts: nextOriginCounts, carried: new Map() };
  }
  logHolidays(`WARN: ${warning}; proceeding with degraded v2 CDN publish`);
  const carried = carryForwardMissingOrigins(
    sqlite,
    localCdnDir,
    missingOrigins,
    carriedSince,
    todayIso,
    nowMs,
  );
  logCarriedOriginsIfAny(carried);
  return {
    offerCount: countStagedScoredOffers(sqlite),
    originCounts: mergeOriginCountsWithCarried(nextOriginCounts, carried),
    carried,
  };
}

function rollbackDegradedMarkerSafely(
  cdnDir: string | null,
  markerWritten: boolean,
  previousMarkerGen: string | null,
): void {
  if (!markerWritten) return;
  restoreDegradedMarkerSafely(cdnDir, previousMarkerGen);
}

async function publishGenerationWithDegradedMarker(
  publisher: HolidayCdnPublisher,
  localCdnDir: string | null,
  gen: string,
  artifacts: Iterable<readonly [string, string]>,
  isDegraded: boolean,
): Promise<HolidayCdnPublishResult> {
  if (!isDegraded) {
    return publisher.publishGeneration(gen, artifacts);
  }
  const previousMarkerGen = localCdnDir ? readDegradedMarkerSafe(localCdnDir) : null;
  const markerWritten = writeDegradedMarkerSafely(localCdnDir, gen);
  try {
    return await publisher.publishGeneration(gen, artifacts);
  } catch (err) {
    rollbackDegradedMarkerSafely(localCdnDir, markerWritten, previousMarkerGen);
    throw err;
  }
}

export async function publishV2Shards(
  db: HolidaysLocalDb,
  contentHashHex: string,
  nextOriginCounts: ReadonlyMap<string, number>,
  providerResults: readonly HolidayProviderResult[],
  cachedAdminState: WorkerStateResponse | null,
  opts: HolidaysJobOptions,
): Promise<PublishV2ShardsResult> {
  const publisher = resolveCdnPublisher(opts);
  if (!publisher) return { publish: null, prune: null, warning: null };

  const nextOfferCount = countStagedScoredOffers(db.sqlite);
  const baseline = await resolveV2BaselineSnapshot(db.sqlite, opts);
  const guard = evaluateV2PublishGuard({
    previousOfferCount: baseline.previousOfferCount,
    nextOfferCount,
    hasPreviousGeneration: baseline.previousGens.length > 0,
    providerResults,
    previousOriginCounts: baseline.previousOriginCounts,
    nextOriginCounts,
  });
  if (guard.abortReason) {
    await reportV2PublishGuardAbort(
      guard.abortReason,
      baseline.previousOfferCount,
      nextOfferCount,
      baseline.previousGens,
      opts.snitchEnv,
    );
    return { publish: null, prune: null, warning: null };
  }

  const isDegraded = guard.warning !== null;
  const localCdnDir = resolveLocalCdnDir(opts);
  const carriedSince = readStoredCarriedOriginSince(db.sqlite);
  const effective = prepareEffectivePublishCounts(
    db.sqlite,
    localCdnDir,
    guard.warning,
    guard.flyGuard.missingOrigins,
    carriedSince,
    nextOfferCount,
    nextOriginCounts,
    opts.todayIso,
    opts.nowMs,
  );
  const postCarryAbort =
    guard.flyGuard.missingOrigins.length > 0
      ? checkPerAirportRetentionGuard(baseline.previousOriginCounts, effective.originCounts)
      : null;
  if (postCarryAbort) {
    await reportV2PublishGuardAbort(
      postCarryAbort,
      baseline.previousOfferCount,
      effective.offerCount,
      baseline.previousGens,
      opts.snitchEnv,
    );
    return { publish: null, prune: null, warning: null };
  }

  const killSwitch = await fetchWorkerKillSwitchStatus(
    opts,
    {
      enabled: baseline.previousEnabled ?? true,
      disabledMessage: baseline.previousDisabledMessage,
    },
    cachedAdminState,
  );

  const gen = resolveV2GenerationFromHash(contentHashHex, opts);
  const source = createSqliteV2OfferSource(db.sqlite);
  const artifacts = iterateHolidayV2ArtifactsFromSource(source, {
    gen,
    todayIso: opts.todayIso,
    updatedAt: opts.nowMs,
    enabled: killSwitch.enabled,
    disabledMessage: killSwitch.disabledMessage,
    computeEtag: computeArtifactEtag,
  });
  const publish = await publishGenerationWithDegradedMarker(
    publisher,
    localCdnDir,
    gen,
    artifacts,
    isDegraded,
  );
  const keepGens = computeKeptGenerations(gen, baseline.previousGens);
  const persistedBaseline = resolvePersistedV2Baseline(
    isDegraded,
    baseline.previousOfferCount,
    effective.offerCount,
    baseline.previousOriginCounts,
    effective.originCounts,
    guard.flyGuard.missingOrigins,
  );
  persistV2PublishedBaseline(
    db.sqlite,
    keepGens,
    persistedBaseline.offerCount,
    persistedBaseline.originCounts,
    opts.nowMs,
  );
  const nextCarriedSince = computeNextCarriedOriginSince(
    carriedSince,
    effective.carried,
    guard.flyGuard.missingOrigins,
    nextOriginCounts,
    opts.todayIso,
  );
  persistCarriedOriginSince(db.sqlite, nextCarriedSince, opts.nowMs);
  if (!isDegraded) {
    clearDegradedMarkerSafely(localCdnDir);
  }
  const prune = await publisher.pruneOldGenerations(keepGens, {
    minKeepGenerations: DEFAULT_MIN_KEPT_GENERATIONS,
  });
  logHolidays(
    `v2 CDN published: gen=${publish.generation} enabled=${killSwitch.enabled} files=${publish.filesPublished} rawBytes=${publish.rawBytes} gzipBytes=${publish.gzipBytes} pruned=${prune.deletedCount}`,
  );
  if (guard.warning) {
    await reportV2PublishDegradedWarning(
      guard.warning,
      guard.flyGuard,
      publish.generation,
      effective.offerCount,
      opts.snitchEnv,
    );
  }
  return { publish, prune, warning: guard.warning };
}

export async function toggleHolidaysManifestEnabled(
  opts: ToggleManifestOptions,
): Promise<ToggleManifestResult> {
  const existingJson = await readPublishedManifestJson(opts);
  const rebuiltJson = rebuildManifestJsonWithEnabledState(existingJson, {
    enabled: opts.enabled,
    disabledMessage: opts.disabledMessage,
    updatedAt: opts.nowMs,
  });
  const parsed = JSON.parse(rebuiltJson) as {
    gen: string;
    enabled: boolean;
    disabledMessage: string | null;
  };
  if (opts.dryRun) {
    return {
      generation: parsed.gen,
      enabled: parsed.enabled,
      disabledMessage: parsed.disabledMessage,
      publish: null,
    };
  }
  const publisher = resolveCdnPublisher({
    dryRun: false,
    cdnPublisher: opts.cdnPublisher,
    cdnEnv: opts.cdnEnv,
  });
  if (!publisher) {
    throw new Error('No holiday CDN publisher configured for --set-enabled');
  }
  const publish = await publisher.publishGeneration(parsed.gen, [
    [MANIFEST_OBJECT_PATH, rebuiltJson],
  ]);
  logHolidays(
    `v2 manifest toggled: gen=${parsed.gen} enabled=${parsed.enabled} files=${publish.filesPublished}`,
  );
  return {
    generation: parsed.gen,
    enabled: parsed.enabled,
    disabledMessage: parsed.disabledMessage,
    publish,
  };
}
