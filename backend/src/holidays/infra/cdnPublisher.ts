import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  assertSafeCdnObjectPath,
  cacheControlForObjectPath,
  compareAscii,
  DEFAULT_GZIP_LEVEL,
  DEFAULT_HOLIDAYS_CDN_DIR,
  DEFAULT_HOLIDAYS_R2_BUCKET,
  DEFAULT_MIN_KEPT_GENERATIONS,
  extractGenerationFromPath,
  IMMUTABLE_CACHE_CONTROL,
  MANIFEST_CACHE_CONTROL,
  MANIFEST_OBJECT_PATH,
} from '../../config/holidays';

export {
  assertSafeCdnObjectPath,
  cacheControlForObjectPath,
  DEFAULT_GZIP_LEVEL,
  DEFAULT_HOLIDAYS_CDN_DIR,
  DEFAULT_HOLIDAYS_R2_BUCKET,
  DEFAULT_MIN_KEPT_GENERATIONS,
  extractGenerationFromPath,
  IMMUTABLE_CACHE_CONTROL,
  MANIFEST_CACHE_CONTROL,
  MANIFEST_OBJECT_PATH,
};

export const DEFAULT_R2_CONCURRENCY = 2;
export const DEFAULT_R2_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_R2_MAX_RETRIES = 3;
export const DEFAULT_R2_RETRY_BASE_DELAY_MS = 250;
export const DEFAULT_ORPHAN_TMP_MAX_AGE_MS = 5 * 60 * 1000;

const TMP_PID_RE = /\.tmp\.(\d+)\./;
const PUBLIC_DIR_MODE = 0o755;
const PUBLIC_FILE_MODE = 0o644;
const EMPTY_PAYLOAD_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export type HolidayCdnArtifactEntry = readonly [objectPath: string, jsonString: string];

export interface HolidayCdnPublishResult {
  generation: string;
  filesPublished: number;
  rawBytes: number;
  gzipBytes: number;
  manifestPublished: boolean;
}

export interface HolidayCdnPruneResult {
  deletedCount: number;
  deletedPaths: string[];
}

export interface HolidayCdnPruneOptions {
  minKeepGenerations?: number;
  orphanTmpMaxAgeMs?: number;
  nowMs?: number;
}

export interface HolidayCdnPublisher {
  publishGeneration(
    gen: string,
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
  ): Promise<HolidayCdnPublishResult>;
  pruneOldGenerations(
    keepGens: readonly string[],
    options?: HolidayCdnPruneOptions,
  ): Promise<HolidayCdnPruneResult>;
}

export interface LocalStaticCdnConfig {
  cdnDir: string;
  gzipLevel?: number;
  minKeepGenerations?: number;
  orphanTmpMaxAgeMs?: number;
  nowMs?: () => number;
}

export interface R2SigV4Config {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string;
  region?: string;
  gzipLevel?: number;
  concurrency?: number;
  minKeepGenerations?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  unsignedPayload?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sleepMs?: (ms: number) => Promise<void>;
}

export interface R2SigV4SignInput {
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  url: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  service?: string;
  body?: Uint8Array;
  unsignedPayload?: boolean;
  date?: Date;
}

export interface R2SignedHeaders {
  Authorization: string;
  'x-amz-date': string;
  'x-amz-content-sha256': string;
}

export interface ListedR2Object {
  key: string;
  lastModifiedMs: number;
}

class NonRetryableR2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableR2Error';
  }
}

export function selectKeptGenerations(
  currentGen: string,
  previousGens: readonly string[],
  minKeep = DEFAULT_MIN_KEPT_GENERATIONS,
): string[] {
  const cap = Math.max(DEFAULT_MIN_KEPT_GENERATIONS, Math.floor(minKeep));
  const cleanCurrent = currentGen.trim();
  const dedupedPrev = previousGens
    .map((gen) => gen.trim())
    .filter((gen) => gen.length > 0 && gen !== cleanCurrent);
  const ordered = cleanCurrent ? [cleanCurrent, ...dedupedPrev] : dedupedPrev;
  return [...new Set(ordered)].slice(0, cap);
}

function normalizeKeepSet(keepGens: readonly string[]): Set<string> {
  const keepSet = new Set(keepGens.map((gen) => gen.trim()).filter((gen) => gen.length > 0));
  if (keepSet.size === 0) {
    throw new Error('keepGens must include at least one generation');
  }
  return keepSet;
}

function expandKeepSetWithNewest(
  baseKeep: ReadonlySet<string>,
  discoveredGenTimes: ReadonlyMap<string, number>,
  minKeepGenerations: number,
): Set<string> {
  const result = new Set(baseKeep);
  if (result.size >= minKeepGenerations) return result;
  const remaining = [...discoveredGenTimes.entries()]
    .filter(([gen]) => !result.has(gen))
    .sort((a, b) => b[1] - a[1] || compareAscii(b[0], a[0]));
  const needed = minKeepGenerations - result.size;
  remaining.slice(0, needed).forEach(([gen]) => result.add(gen));
  return result;
}

function recordGenerationTimestamp(
  map: Map<string, number>,
  gen: string | null,
  timestampMs: number,
): void {
  if (!gen) return;
  const prev = map.get(gen);
  if (prev === undefined || timestampMs > prev) {
    map.set(gen, timestampMs);
  }
}

function resolveContainedPath(rootDir: string, relativePath: string): string {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(absRoot, relativePath);
  if (absTarget !== absRoot && !absTarget.startsWith(`${absRoot}${sep}`)) {
    throw new Error(`Path escapes CDN root: ${relativePath}`);
  }
  return absTarget;
}

function collectDirectoryAncestors(dirPath: string, rootDir?: string): string[] {
  const target = resolve(dirPath);
  if (!rootDir) return [target];
  const absRoot = resolve(rootDir);
  const rel = relative(absRoot, target);
  if (!rel || rel.startsWith('..')) return [absRoot];
  const segments = rel.split(sep).filter((segment) => segment.length > 0);
  const dirs = [absRoot];
  let current = absRoot;
  for (const segment of segments) {
    current = join(current, segment);
    dirs.push(current);
  }
  return dirs;
}

function ensurePublicDir(dirPath: string, rootDir?: string): void {
  mkdirSync(dirPath, { recursive: true, mode: PUBLIC_DIR_MODE });
  for (const dir of collectDirectoryAncestors(dirPath, rootDir)) {
    chmodSync(dir, PUBLIC_DIR_MODE);
  }
}

function writeFileAtomically(targetPath: string, data: Uint8Array, rootDir?: string): void {
  ensurePublicDir(dirname(targetPath), rootDir);
  const tmpPath = `${targetPath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, data, { mode: PUBLIC_FILE_MODE });
  chmodSync(tmpPath, PUBLIC_FILE_MODE);
  renameSync(tmpPath, targetPath);
}

interface ScannedLocalFile {
  fullPath: string;
  mtimeMs: number;
}

function statFileSafe(fullPath: string): Stats | null {
  try {
    return statSync(fullPath);
  } catch {
    return null;
  }
}

function collectEntryFiles(fullPath: string): ScannedLocalFile[] {
  const stats = statFileSafe(fullPath);
  if (!stats) return [];
  if (stats.isDirectory()) return collectFilesRecursively(fullPath);
  return [{ fullPath, mtimeMs: stats.mtimeMs }];
}

function collectFilesRecursively(dirPath: string): ScannedLocalFile[] {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath).flatMap((entry) => collectEntryFiles(join(dirPath, entry)));
}

function collectTopLevelFiles(dirPath: string): ScannedLocalFile[] {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath).flatMap((entry) => {
    const fullPath = join(dirPath, entry);
    const stats = statFileSafe(fullPath);
    return stats && stats.isFile() ? [{ fullPath, mtimeMs: stats.mtimeMs }] : [];
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    return code === 'EPERM';
  }
}

function isOrphanTmpFile(
  filePath: string,
  mtimeMs: number,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  if (!filePath.includes('.tmp.')) return false;
  if (nowMs - mtimeMs >= maxAgeMs) return true;
  const pidMatch = TMP_PID_RE.exec(filePath);
  if (!pidMatch) return true;
  return !isProcessAlive(Number(pidMatch[1]));
}

function isStaleGenerationFile(filePath: string, keepSet: ReadonlySet<string>): boolean {
  if (filePath.includes('.tmp.')) return false;
  const gen = extractGenerationFromPath(filePath);
  return gen !== null && !keepSet.has(gen);
}

function toPosixRelative(rootDir: string, fullPath: string): string {
  return relative(rootDir, fullPath).split(sep).join('/');
}

function isEnoentError(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

function rethrowUnlessEnoent(err: unknown): boolean {
  if (isEnoentError(err)) return false;
  throw err;
}

function unlinkIfPresent(fullPath: string): boolean {
  try {
    unlinkSync(fullPath);
    return true;
  } catch (err) {
    return rethrowUnlessEnoent(err);
  }
}

interface LocalPublishState {
  filesPublished: number;
  rawBytes: number;
  gzipBytes: number;
  deferredManifest: string | null;
}

export class LocalStaticCdnPublisher implements HolidayCdnPublisher {
  private readonly cdnDir: string;
  private readonly gzipLevel: number;
  private readonly minKeepGenerations: number;
  private readonly orphanTmpMaxAgeMs: number;
  private readonly nowMs: () => number;

  constructor(config: LocalStaticCdnConfig) {
    this.cdnDir = resolve(config.cdnDir);
    this.gzipLevel = config.gzipLevel ?? DEFAULT_GZIP_LEVEL;
    this.minKeepGenerations = Math.max(0, Math.floor(config.minKeepGenerations ?? 0));
    this.orphanTmpMaxAgeMs = Math.max(0, config.orphanTmpMaxAgeMs ?? DEFAULT_ORPHAN_TMP_MAX_AGE_MS);
    this.nowMs = config.nowMs ?? (() => Date.now());
  }

  private writeImmutableArtifact(objectPath: string, jsonString: string): {
    rawBytes: number;
    gzipBytes: number;
  } {
    const rawBuf = Buffer.from(jsonString, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    const targetGz = resolveContainedPath(this.cdnDir, `${objectPath}.gz`);
    writeFileAtomically(targetGz, gzBuf, this.cdnDir);
    return { rawBytes: rawBuf.byteLength, gzipBytes: gzBuf.byteLength };
  }

  private writeManifestArtifacts(jsonString: string): { rawBytes: number; gzipBytes: number } {
    const rawBuf = Buffer.from(jsonString, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    writeFileAtomically(
      resolveContainedPath(this.cdnDir, `${MANIFEST_OBJECT_PATH}.gz`),
      gzBuf,
      this.cdnDir,
    );
    writeFileAtomically(
      resolveContainedPath(this.cdnDir, MANIFEST_OBJECT_PATH),
      rawBuf,
      this.cdnDir,
    );
    return { rawBytes: rawBuf.byteLength, gzipBytes: gzBuf.byteLength };
  }

  private processEntry(state: LocalPublishState, objectPath: string, jsonString: string): void {
    assertSafeCdnObjectPath(objectPath);
    if (objectPath === MANIFEST_OBJECT_PATH) {
      state.deferredManifest = jsonString;
      return;
    }
    const written = this.writeImmutableArtifact(objectPath, jsonString);
    state.filesPublished += 1;
    state.rawBytes += written.rawBytes;
    state.gzipBytes += written.gzipBytes;
  }

  private finalizeManifest(state: LocalPublishState): boolean {
    if (state.deferredManifest === null) return false;
    const written = this.writeManifestArtifacts(state.deferredManifest);
    state.filesPublished += 1;
    state.rawBytes += written.rawBytes;
    state.gzipBytes += written.gzipBytes;
    return true;
  }

  async publishGeneration(
    gen: string,
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
  ): Promise<HolidayCdnPublishResult> {
    ensurePublicDir(this.cdnDir);
    const state: LocalPublishState = {
      filesPublished: 0,
      rawBytes: 0,
      gzipBytes: 0,
      deferredManifest: null,
    };

    for await (const [objectPath, jsonString] of entries) {
      this.processEntry(state, objectPath, jsonString);
    }

    const manifestPublished = this.finalizeManifest(state);
    return {
      generation: gen,
      filesPublished: state.filesPublished,
      rawBytes: state.rawBytes,
      gzipBytes: state.gzipBytes,
      manifestPublished,
    };
  }

  async pruneOldGenerations(
    keepGens: readonly string[],
    options?: HolidayCdnPruneOptions,
  ): Promise<HolidayCdnPruneResult> {
    const baseKeep = normalizeKeepSet(keepGens);
    const minKeep = Math.max(0, Math.floor(options?.minKeepGenerations ?? this.minKeepGenerations));
    const maxAgeMs = Math.max(0, options?.orphanTmpMaxAgeMs ?? this.orphanTmpMaxAgeMs);
    const nowMs = options?.nowMs ?? this.nowMs();

    const v2Dir = resolveContainedPath(this.cdnDir, 'v2');
    const v2Files = collectFilesRecursively(v2Dir);
    const topFiles = collectTopLevelFiles(this.cdnDir);

    const discoveredGenTimes = new Map<string, number>();
    v2Files
      .filter((file) => !file.fullPath.includes('.tmp.'))
      .forEach((file) =>
        recordGenerationTimestamp(
          discoveredGenTimes,
          extractGenerationFromPath(file.fullPath),
          file.mtimeMs,
        ),
      );
    const keepSet = expandKeepSetWithNewest(baseKeep, discoveredGenTimes, minKeep);

    const staleV2 = v2Files.filter(
      (file) =>
        isStaleGenerationFile(file.fullPath, keepSet) ||
        isOrphanTmpFile(file.fullPath, file.mtimeMs, nowMs, maxAgeMs),
    );
    const orphanTop = topFiles.filter((file) =>
      isOrphanTmpFile(file.fullPath, file.mtimeMs, nowMs, maxAgeMs),
    );
    const deletedPaths = [...staleV2, ...orphanTop]
      .filter((file) => unlinkIfPresent(file.fullPath))
      .map((file) => toPosixRelative(this.cdnDir, file.fullPath));
    return { deletedCount: deletedPaths.length, deletedPaths };
  }
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeObjectKey(objectPath: string): string {
  return objectPath.split('/').map(encodeRfc3986).join('/');
}

function formatAmzDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function buildCanonicalUri(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname
    .split('/')
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join('/');
}

function buildCanonicalQueryString(searchParams: URLSearchParams): string {
  return [...searchParams.entries()]
    .map(([k, v]): [string, string] => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((a, b) => (a[0] !== b[0] ? compareAscii(a[0], b[0]) : compareAscii(a[1], b[1])))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

function resolvePayloadHash(body: Uint8Array | undefined, unsignedPayload: boolean): string {
  if (unsignedPayload) return 'UNSIGNED-PAYLOAD';
  if (!body || body.byteLength === 0) return EMPTY_PAYLOAD_SHA256;
  return sha256Hex(body);
}

export function signR2Request(input: R2SigV4SignInput): R2SignedHeaders {
  const parsed = new URL(input.url);
  const region = input.region ?? 'auto';
  const service = input.service ?? 's3';
  const amzDate = formatAmzDate(input.date ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = resolvePayloadHash(input.body, input.unsignedPayload === true);
  const canonicalUri = buildCanonicalUri(parsed.pathname);
  const canonicalQuery = buildCanonicalQueryString(parsed.searchParams);
  const canonicalHeaders =
    `host:${parsed.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
  };
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseListedObjectBlock(block: string): ListedR2Object | null {
  const keyMatch = /<Key>([^<]+)<\/Key>/.exec(block);
  if (!keyMatch) return null;
  const modMatch = /<LastModified>([^<]+)<\/LastModified>/.exec(block);
  const parsedMs = modMatch ? Date.parse(decodeXmlEntities(modMatch[1])) : Number.NaN;
  return {
    key: decodeXmlEntities(keyMatch[1]),
    lastModifiedMs: Number.isFinite(parsedMs) ? parsedMs : 0,
  };
}

export function parseListObjectsV2Xml(xml: string): {
  objects: ListedR2Object[];
  keys: string[];
  nextContinuationToken: string | null;
} {
  const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)]
    .map((match) => parseListedObjectBlock(match[1]))
    .filter((entry): entry is ListedR2Object => entry !== null);
  const keys = objects.map((entry) => entry.key);
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const tokenMatch = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
  const nextContinuationToken = truncated && tokenMatch ? decodeXmlEntities(tokenMatch[1]) : null;
  return { objects, keys, nextContinuationToken };
}

function isRetryableHttpStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 408;
}

function defaultSleepMs(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function handleRetryFailure<T>(
  err: unknown,
  attempt: number,
  maxRetries: number,
  retryBaseDelayMs: number,
  sleepMs: (ms: number) => Promise<void>,
  operation: () => Promise<T>,
): Promise<T> {
  if (err instanceof NonRetryableR2Error || attempt >= maxRetries) {
    throw err;
  }
  await sleepMs(retryBaseDelayMs * 2 ** attempt);
  return executeRetryAttempt(attempt + 1, maxRetries, retryBaseDelayMs, sleepMs, operation);
}

async function executeRetryAttempt<T>(
  attempt: number,
  maxRetries: number,
  retryBaseDelayMs: number,
  sleepMs: (ms: number) => Promise<void>,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    return handleRetryFailure(err, attempt, maxRetries, retryBaseDelayMs, sleepMs, operation);
  }
}

async function runWithRetries<T>(
  maxRetries: number,
  retryBaseDelayMs: number,
  sleepMs: (ms: number) => Promise<void>,
  operation: () => Promise<T>,
): Promise<T> {
  return executeRetryAttempt(0, maxRetries, retryBaseDelayMs, sleepMs, operation);
}

interface BoundedTaskPool {
  readonly concurrency: number;
  readonly active: Set<Promise<void>>;
  firstError: unknown;
  hasError: boolean;
}

function createBoundedTaskPool(concurrency: number): BoundedTaskPool {
  return {
    concurrency: Math.max(1, concurrency),
    active: new Set<Promise<void>>(),
    firstError: undefined,
    hasError: false,
  };
}

function recordPoolFailure(pool: BoundedTaskPool, err: unknown): void {
  if (pool.hasError) return;
  pool.hasError = true;
  pool.firstError = err;
}

async function waitForPoolSlot(pool: BoundedTaskPool): Promise<void> {
  while (!pool.hasError && pool.active.size >= pool.concurrency) {
    await Promise.race(pool.active);
  }
}

async function enqueuePoolTask(pool: BoundedTaskPool, run: () => Promise<void>): Promise<void> {
  if (pool.hasError) return;
  const task = run()
    .catch((err) => {
      recordPoolFailure(pool, err);
    })
    .finally(() => {
      pool.active.delete(task);
    });
  pool.active.add(task);
  await waitForPoolSlot(pool);
}

async function drainTaskPool(pool: BoundedTaskPool): Promise<void> {
  await Promise.allSettled(pool.active);
  if (pool.hasError) throw pool.firstError;
}

async function runWithBoundedConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const pool = createBoundedTaskPool(limit);
  let idx = 0;
  while (idx < items.length && !pool.hasError) {
    const item = items[idx];
    idx += 1;
    await enqueuePoolTask(pool, () => worker(item));
  }
  await drainTaskPool(pool);
}

function openArtifactIterator(
  entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
): AsyncIterator<HolidayCdnArtifactEntry> | Iterator<HolidayCdnArtifactEntry> {
  if (Symbol.asyncIterator in entries) {
    return entries[Symbol.asyncIterator]();
  }
  return entries[Symbol.iterator]();
}

export class R2SigV4CdnPublisher implements HolidayCdnPublisher {
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly endpoint: string;
  private readonly region: string;
  private readonly gzipLevel: number;
  private readonly concurrency: number;
  private readonly minKeepGenerations: number;
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly unsignedPayload: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly sleepMs: (ms: number) => Promise<void>;

  constructor(config: R2SigV4Config) {
    this.bucket = config.bucket;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    this.endpoint = (
      config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`
    ).replace(/\/+$/, '');
    this.region = config.region ?? 'auto';
    this.gzipLevel = config.gzipLevel ?? DEFAULT_GZIP_LEVEL;
    this.concurrency = Math.max(1, config.concurrency ?? DEFAULT_R2_CONCURRENCY);
    this.minKeepGenerations = Math.max(0, Math.floor(config.minKeepGenerations ?? 0));
    this.requestTimeoutMs = Math.max(1, config.requestTimeoutMs ?? DEFAULT_R2_REQUEST_TIMEOUT_MS);
    this.maxRetries = Math.max(0, Math.floor(config.maxRetries ?? DEFAULT_R2_MAX_RETRIES));
    this.retryBaseDelayMs = Math.max(0, config.retryBaseDelayMs ?? DEFAULT_R2_RETRY_BASE_DELAY_MS);
    this.unsignedPayload = config.unsignedPayload ?? false;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.now = config.now ?? (() => new Date());
    this.sleepMs = config.sleepMs ?? defaultSleepMs;
  }

  private objectUrl(objectPath: string): string {
    return `${this.endpoint}/${encodeRfc3986(this.bucket)}/${encodeObjectKey(objectPath)}`;
  }

  private listUrl(prefix: string, continuationToken: string | null): string {
    const url = new URL(`${this.endpoint}/${encodeRfc3986(this.bucket)}`);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('prefix', prefix);
    if (continuationToken) {
      url.searchParams.set('continuation-token', continuationToken);
    }
    return url.toString();
  }

  private async throwHttpFailure(label: string, res: Response): Promise<never> {
    const detail = (await res.text()).slice(0, 200);
    const message = `${label} failed (${res.status}): ${detail}`;
    if (isRetryableHttpStatus(res.status)) {
      throw new Error(message);
    }
    throw new NonRetryableR2Error(message);
  }

  private async putGzipObjectOnce(objectPath: string, gzBuf: Buffer): Promise<void> {
    const url = this.objectUrl(objectPath);
    const signed = signR2Request({
      method: 'PUT',
      url,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: this.region,
      body: gzBuf,
      unsignedPayload: this.unsignedPayload,
      date: this.now(),
    });
    const res = await this.fetchImpl(url, {
      method: 'PUT',
      headers: {
        ...signed,
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
        'Cache-Control': cacheControlForObjectPath(objectPath),
      },
      body: gzBuf,
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      await this.throwHttpFailure(`R2 PUT ${objectPath}`, res);
    }
  }

  private async putGzipObject(objectPath: string, gzBuf: Buffer): Promise<void> {
    await runWithRetries(this.maxRetries, this.retryBaseDelayMs, this.sleepMs, () =>
      this.putGzipObjectOnce(objectPath, gzBuf),
    );
  }

  private async deleteObjectOnce(objectPath: string): Promise<void> {
    const url = this.objectUrl(objectPath);
    const signed = signR2Request({
      method: 'DELETE',
      url,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: this.region,
      date: this.now(),
    });
    const res = await this.fetchImpl(url, {
      method: 'DELETE',
      headers: { ...signed },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok && res.status !== 404) {
      await this.throwHttpFailure(`R2 DELETE ${objectPath}`, res);
    }
  }

  private async deleteObject(objectPath: string): Promise<void> {
    await runWithRetries(this.maxRetries, this.retryBaseDelayMs, this.sleepMs, () =>
      this.deleteObjectOnce(objectPath),
    );
  }

  private async fetchListV2PageOnce(
    continuationToken: string | null,
  ): Promise<{ objects: ListedR2Object[]; nextContinuationToken: string | null }> {
    const url = this.listUrl('v2/', continuationToken);
    const signed = signR2Request({
      method: 'GET',
      url,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: this.region,
      date: this.now(),
    });
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { ...signed },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      await this.throwHttpFailure('R2 ListObjectsV2', res);
    }
    const parsed = parseListObjectsV2Xml(await res.text());
    return { objects: parsed.objects, nextContinuationToken: parsed.nextContinuationToken };
  }

  private async fetchListV2Page(
    continuationToken: string | null,
  ): Promise<{ objects: ListedR2Object[]; nextContinuationToken: string | null }> {
    return runWithRetries(this.maxRetries, this.retryBaseDelayMs, this.sleepMs, () =>
      this.fetchListV2PageOnce(continuationToken),
    );
  }

  private async listV2Objects(): Promise<ListedR2Object[]> {
    const allObjects: ListedR2Object[] = [];
    let token: string | null = '';
    while (token !== null) {
      const page = await this.fetchListV2Page(token || null);
      allObjects.push(...page.objects);
      token = page.nextContinuationToken;
    }
    return allObjects;
  }

  private async queueImmutableUpload(
    objectPath: string,
    jsonString: string,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<void> {
    await waitForPoolSlot(pool);
    if (pool.hasError) return;
    const rawBuf = Buffer.from(jsonString, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    state.filesPublished += 1;
    state.rawBytes += rawBuf.byteLength;
    state.gzipBytes += gzBuf.byteLength;
    await enqueuePoolTask(pool, () => this.putGzipObject(objectPath, gzBuf));
  }

  private async processEntry(
    state: LocalPublishState,
    pool: BoundedTaskPool,
    objectPath: string,
    jsonString: string,
  ): Promise<void> {
    assertSafeCdnObjectPath(objectPath);
    if (objectPath === MANIFEST_OBJECT_PATH) {
      state.deferredManifest = jsonString;
      return;
    }
    await this.queueImmutableUpload(objectPath, jsonString, pool, state);
  }

  private async publishNextEntry(
    iterator: AsyncIterator<HolidayCdnArtifactEntry> | Iterator<HolidayCdnArtifactEntry>,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<boolean> {
    if (pool.hasError) return false;
    const next = await iterator.next();
    if (next.done) return false;
    await this.processEntry(state, pool, next.value[0], next.value[1]);
    return !pool.hasError;
  }

  private async drainArtifactIterator(
    iterator: AsyncIterator<HolidayCdnArtifactEntry> | Iterator<HolidayCdnArtifactEntry>,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<void> {
    while (await this.publishNextEntry(iterator, pool, state)) continue;
  }

  private async publishStreamedEntries(
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<void> {
    const iterator = openArtifactIterator(entries);
    try {
      await this.drainArtifactIterator(iterator, pool, state);
    } finally {
      await iterator.return?.();
    }
  }

  private async publishDeferredManifest(state: LocalPublishState): Promise<boolean> {
    if (state.deferredManifest === null) return false;
    const rawBuf = Buffer.from(state.deferredManifest, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    await this.putGzipObject(MANIFEST_OBJECT_PATH, gzBuf);
    state.filesPublished += 1;
    state.rawBytes += rawBuf.byteLength;
    state.gzipBytes += gzBuf.byteLength;
    return true;
  }

  async publishGeneration(
    gen: string,
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
  ): Promise<HolidayCdnPublishResult> {
    const state: LocalPublishState = {
      filesPublished: 0,
      rawBytes: 0,
      gzipBytes: 0,
      deferredManifest: null,
    };
    const pool = createBoundedTaskPool(this.concurrency);

    try {
      await this.publishStreamedEntries(entries, pool, state);
    } catch (err) {
      await Promise.allSettled(pool.active);
      throw err;
    }
    await drainTaskPool(pool);

    const manifestPublished = await this.publishDeferredManifest(state);
    return {
      generation: gen,
      filesPublished: state.filesPublished,
      rawBytes: state.rawBytes,
      gzipBytes: state.gzipBytes,
      manifestPublished,
    };
  }

  async pruneOldGenerations(
    keepGens: readonly string[],
    options?: HolidayCdnPruneOptions,
  ): Promise<HolidayCdnPruneResult> {
    const baseKeep = normalizeKeepSet(keepGens);
    const minKeep = Math.max(0, Math.floor(options?.minKeepGenerations ?? this.minKeepGenerations));
    const objects = await this.listV2Objects();
    const discoveredGenTimes = new Map<string, number>();
    objects.forEach((obj) =>
      recordGenerationTimestamp(
        discoveredGenTimes,
        extractGenerationFromPath(obj.key),
        obj.lastModifiedMs,
      ),
    );
    const keepSet = expandKeepSetWithNewest(baseKeep, discoveredGenTimes, minKeep);
    const staleKeys = objects
      .map((obj) => obj.key)
      .filter((key) => isStaleGenerationFile(key, keepSet));
    await runWithBoundedConcurrency(staleKeys, this.concurrency, (key) => this.deleteObject(key));
    return { deletedCount: staleKeys.length, deletedPaths: staleKeys };
  }
}

function requireEnvValue(env: Readonly<Record<string, string | undefined>>, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

export function createHolidayCdnPublisher(
  env: Readonly<Record<string, string | undefined>>,
): HolidayCdnPublisher {
  const mode = (env.HOLIDAYS_CDN_MODE ?? 'local').trim().toLowerCase();
  if (mode === 'local') {
    return new LocalStaticCdnPublisher({
      cdnDir: env.HOLIDAYS_CDN_DIR?.trim() || DEFAULT_HOLIDAYS_CDN_DIR,
    });
  }
  if (mode === 'r2') {
    const accountId =
      env.HOLIDAYS_R2_ACCOUNT_ID?.trim() || requireEnvValue(env, 'CLOUDFLARE_ACCOUNT_ID');
    return new R2SigV4CdnPublisher({
      accountId,
      bucket: env.HOLIDAYS_R2_BUCKET?.trim() || DEFAULT_HOLIDAYS_R2_BUCKET,
      accessKeyId: requireEnvValue(env, 'HOLIDAYS_R2_ACCESS_KEY_ID'),
      secretAccessKey: requireEnvValue(env, 'HOLIDAYS_R2_SECRET_ACCESS_KEY'),
      endpoint: env.HOLIDAYS_R2_ENDPOINT?.trim() || undefined,
    });
  }
  throw new Error(`Unsupported HOLIDAYS_CDN_MODE: ${mode}`);
}
