import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import {
  DEFAULT_HOLIDAYS_CDN_DIR,
  DEFAULT_HOLIDAYS_R2_BUCKET,
  MANIFEST_OBJECT_PATH,
  signR2Request,
} from '../../../../holidays/infra/cdnPublisher';
import { logHolidays } from './log';
import type { HolidaysJobOptions, V2BaselineSnapshot } from './types';
import {
  isValidGenerationId,
  persistV2PublishedBaseline,
  readStoredGenHistory,
  readStoredV2OfferCount,
  readStoredV2OriginCounts,
  recordValidOriginCount,
} from './v2MetaStore';

export { persistV2PublishedBaseline };

export const DEFAULT_HOLIDAYS_CDN_BASE_URL = 'https://holidays-cdn.panperyskop.app';
const REMOTE_MANIFEST_TIMEOUT_MS = 15_000;

export interface ParsedManifestSnapshot {
  gen: string | null;
  totalOffers: number | null;
  originCounts: Map<string, number>;
  enabled: boolean | null;
  disabledMessage: string | null;
}

interface R2ManifestReadConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function resolveCdnMode(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): string {
  return (cdnEnv?.HOLIDAYS_CDN_MODE ?? process.env.HOLIDAYS_CDN_MODE ?? 'local')
    .trim()
    .toLowerCase();
}

export function resolveHolidaysCdnBaseUrl(
  opts: Pick<HolidaysJobOptions, 'cdnBaseUrl' | 'cdnEnv'>,
): string | null {
  const explicit = opts.cdnBaseUrl?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const fromCdnEnv = opts.cdnEnv?.HOLIDAYS_CDN_BASE_URL?.trim();
  if (fromCdnEnv) return fromCdnEnv.replace(/\/+$/, '');
  const fromProcess = process.env.HOLIDAYS_CDN_BASE_URL?.trim();
  if (fromProcess) return fromProcess.replace(/\/+$/, '');
  const configuredMode = (opts.cdnEnv?.HOLIDAYS_CDN_MODE ?? process.env.HOLIDAYS_CDN_MODE ?? '')
    .trim()
    .toLowerCase();
  return configuredMode === 'r2' ? DEFAULT_HOLIDAYS_CDN_BASE_URL : null;
}

function decodeMaybeGzipBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return gunzipSync(bytes).toString('utf8');
  }
  return Buffer.from(bytes).toString('utf8');
}

function readLocalManifestFile(cdnDir: string): string | null {
  const plainPath = join(cdnDir, MANIFEST_OBJECT_PATH);
  if (existsSync(plainPath)) return readFileSync(plainPath, 'utf8');
  const gzPath = join(cdnDir, `${MANIFEST_OBJECT_PATH}.gz`);
  if (existsSync(gzPath)) return gunzipSync(readFileSync(gzPath)).toString('utf8');
  return null;
}

function resolveR2ReadConfig(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): R2ManifestReadConfig | null {
  const env = cdnEnv ?? process.env;
  const accessKeyId = env.HOLIDAYS_R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = env.HOLIDAYS_R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const accountId =
    env.HOLIDAYS_R2_ACCOUNT_ID?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
  if (!accessKeyId || !secretAccessKey) return null;
  const endpoint = (
    env.HOLIDAYS_R2_ENDPOINT?.trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  ).replace(/\/+$/, '');
  if (!endpoint) return null;
  const bucket = env.HOLIDAYS_R2_BUCKET?.trim() || DEFAULT_HOLIDAYS_R2_BUCKET;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

async function readResponseAsManifestText(res: Response, label: string): Promise<string | null> {
  if (!res.ok) {
    logHolidays(`WARN: ${label} returned HTTP ${res.status}`);
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return decodeMaybeGzipBytes(bytes);
}

async function fetchR2SignedManifestJson(
  config: R2ManifestReadConfig,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const url = `${config.endpoint}/${encodeURIComponent(config.bucket)}/${MANIFEST_OBJECT_PATH}`;
  const signed = signR2Request({
    method: 'GET',
    url,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { ...signed },
      signal: AbortSignal.timeout(REMOTE_MANIFEST_TIMEOUT_MS),
    });
    return await readResponseAsManifestText(res, 'R2 manifest read');
  } catch (err) {
    logHolidays(`WARN: R2 manifest read failed (${(err as Error).message})`);
    return null;
  }
}

async function fetchRemotePublicManifestJson(
  cdnBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const url = `${cdnBaseUrl}/${MANIFEST_OBJECT_PATH}`;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REMOTE_MANIFEST_TIMEOUT_MS),
    });
    return await readResponseAsManifestText(res, `remote manifest fetch ${url}`);
  } catch (err) {
    logHolidays(`WARN: remote manifest fetch ${url} failed (${(err as Error).message})`);
    return null;
  }
}

function recordManifestOriginEntry(map: Map<string, number>, item: unknown): void {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return;
  const record = item as { code?: unknown; offerCount?: unknown };
  if (typeof record.code !== 'string') return;
  recordValidOriginCount(map, record.code, record.offerCount);
}

function parseManifestOrigins(rawOrigins: unknown): Map<string, number> {
  const map = new Map<string, number>();
  if (!Array.isArray(rawOrigins)) return map;
  rawOrigins.forEach((entry) => recordManifestOriginEntry(map, entry));
  return map;
}

function parseManifestObject(parsed: unknown): ParsedManifestSnapshot | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.v !== 2) return null;
  const rawGen = typeof record.gen === 'string' ? record.gen.trim() : '';
  const gen = isValidGenerationId(rawGen) ? rawGen : null;
  const rawTotal = Number(record.totalOffers);
  const totalOffers = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : null;
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : null;
  const disabledMessage =
    typeof record.disabledMessage === 'string' ? record.disabledMessage : null;
  return {
    gen,
    totalOffers,
    originCounts: parseManifestOrigins(record.origins),
    enabled,
    disabledMessage,
  };
}

export function parseManifestBaseline(manifestJson: string): ParsedManifestSnapshot | null {
  try {
    return parseManifestObject(JSON.parse(manifestJson) as unknown);
  } catch {
    return null;
  }
}

function tryReadLocalManifestFromEnv(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): string | null {
  if (!cdnEnv || resolveCdnMode(cdnEnv) !== 'local') return null;
  const cdnDir = cdnEnv.HOLIDAYS_CDN_DIR?.trim() || DEFAULT_HOLIDAYS_CDN_DIR;
  return readLocalManifestFile(cdnDir);
}

async function tryReadR2Manifest(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const r2Config = resolveR2ReadConfig(cdnEnv);
  if (!r2Config) return null;
  return fetchR2SignedManifestJson(r2Config, fetchImpl);
}

async function tryReadRemotePublicManifest(
  opts: Pick<HolidaysJobOptions, 'cdnEnv' | 'cdnBaseUrl'>,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const cdnBaseUrl = resolveHolidaysCdnBaseUrl(opts);
  if (!cdnBaseUrl) return null;
  return fetchRemotePublicManifestJson(cdnBaseUrl, fetchImpl);
}

async function fetchFallbackManifestJson(
  opts: Pick<HolidaysJobOptions, 'cdnEnv' | 'cdnBaseUrl' | 'fetchImpl'>,
): Promise<string | null> {
  const localJson = tryReadLocalManifestFromEnv(opts.cdnEnv);
  if (localJson) return localJson;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const remoteJson = await tryReadRemotePublicManifest(opts, fetchImpl);
  if (remoteJson) return remoteJson;
  if (resolveCdnMode(opts.cdnEnv) !== 'r2') return null;
  return tryReadR2Manifest(opts.cdnEnv, fetchImpl);
}

function readLocalManifestOrThrow(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): string {
  const cdnDir =
    cdnEnv?.HOLIDAYS_CDN_DIR?.trim() ||
    process.env.HOLIDAYS_CDN_DIR?.trim() ||
    DEFAULT_HOLIDAYS_CDN_DIR;
  const localJson = readLocalManifestFile(cdnDir);
  if (!localJson) {
    throw new Error(`Published manifest.json not found in ${cdnDir}`);
  }
  return localJson;
}

export async function readPublishedManifestJson(
  opts: Pick<HolidaysJobOptions, 'cdnEnv' | 'cdnBaseUrl' | 'fetchImpl'>,
): Promise<string> {
  if (resolveCdnMode(opts.cdnEnv) === 'local') {
    return readLocalManifestOrThrow(opts.cdnEnv);
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const fromR2 = await tryReadR2Manifest(opts.cdnEnv, fetchImpl);
  if (fromR2) return fromR2;
  const fromRemote = await tryReadRemotePublicManifest(opts, fetchImpl);
  if (fromRemote) return fromRemote;
  throw new Error('Unable to read published manifest.json from configured CDN');
}

export async function resolveV2BaselineSnapshot(
  sqlite: DatabaseSync,
  opts: Pick<HolidaysJobOptions, 'cdnEnv' | 'cdnBaseUrl' | 'fetchImpl'>,
): Promise<V2BaselineSnapshot> {
  const storedGens = readStoredGenHistory(sqlite);
  const storedOfferCount = readStoredV2OfferCount(sqlite);
  const storedOriginCounts = readStoredV2OriginCounts(sqlite);
  const needsManifestFallback =
    storedGens.length === 0 || storedOfferCount === null || storedOriginCounts === null;
  const fallbackJson = needsManifestFallback ? await fetchFallbackManifestJson(opts) : null;
  const manifestSnap = fallbackJson ? parseManifestBaseline(fallbackJson) : null;

  const previousGens =
    storedGens.length > 0 ? storedGens : manifestSnap?.gen ? [manifestSnap.gen] : [];
  const previousOfferCount =
    storedOfferCount !== null ? storedOfferCount : (manifestSnap?.totalOffers ?? 0);
  const previousOriginCounts =
    storedOriginCounts !== null
      ? storedOriginCounts
      : (manifestSnap?.originCounts ?? new Map<string, number>());

  return {
    previousGens,
    previousOfferCount,
    previousOriginCounts,
    previousEnabled: manifestSnap?.enabled ?? null,
    previousDisabledMessage: manifestSnap?.disabledMessage ?? null,
  };
}
