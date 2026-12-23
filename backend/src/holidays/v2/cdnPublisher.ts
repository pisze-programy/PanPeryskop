import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

export const DEFAULT_HOLIDAYS_CDN_DIR = '/var/lib/panperyskop/holidays-cdn';
export const DEFAULT_HOLIDAYS_R2_BUCKET = 'panperyskop-holidays';
export const DEFAULT_GZIP_LEVEL = 6;
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const MANIFEST_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=3600';

const MANIFEST_OBJECT_PATH = 'manifest.json';
const SAFE_V2_OBJECT_PATH_RE = /^v2\/(?:[A-Za-z0-9_-]+\/){1,4}[A-Za-z0-9._-]+\.json$/;
const GENERATION_SUFFIX_RE = /\.([A-Za-z0-9_-]+)\.json(?:\.gz)?$/;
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

export interface HolidayCdnPublisher {
  publishGeneration(
    gen: string,
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
  ): Promise<HolidayCdnPublishResult>;
  pruneOldGenerations(keepGens: readonly string[]): Promise<HolidayCdnPruneResult>;
}

export interface LocalStaticCdnConfig {
  cdnDir: string;
  gzipLevel?: number;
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
  unsignedPayload?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => Date;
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

export function assertSafeCdnObjectPath(objectPath: string): void {
  if (objectPath === MANIFEST_OBJECT_PATH) return;
  if (objectPath.includes('..') || !SAFE_V2_OBJECT_PATH_RE.test(objectPath)) {
    throw new Error(`Invalid holiday CDN object path: ${objectPath}`);
  }
}

export function cacheControlForObjectPath(objectPath: string): string {
  return objectPath === MANIFEST_OBJECT_PATH ? MANIFEST_CACHE_CONTROL : IMMUTABLE_CACHE_CONTROL;
}

export function extractGenerationFromPath(filePath: string): string | null {
  const match = GENERATION_SUFFIX_RE.exec(filePath);
  return match ? match[1] : null;
}

function normalizeKeepSet(keepGens: readonly string[]): Set<string> {
  const keepSet = new Set(keepGens.map((gen) => gen.trim()).filter((gen) => gen.length > 0));
  if (keepSet.size === 0) {
    throw new Error('keepGens must include at least one generation');
  }
  return keepSet;
}

function resolveContainedPath(rootDir: string, relativePath: string): string {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(absRoot, relativePath);
  if (absTarget !== absRoot && !absTarget.startsWith(`${absRoot}${sep}`)) {
    throw new Error(`Path escapes CDN root: ${relativePath}`);
  }
  return absTarget;
}

function writeFileAtomically(targetPath: string, data: Uint8Array): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, data);
  renameSync(tmpPath, targetPath);
}

function collectFilesRecursively(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const entries = readdirSync(dirPath);
  return entries.flatMap((entry) => collectEntryFiles(join(dirPath, entry)));
}

function collectEntryFiles(fullPath: string): string[] {
  const stats = statSync(fullPath);
  if (stats.isDirectory()) return collectFilesRecursively(fullPath);
  return [fullPath];
}

function isStaleGenerationFile(filePath: string, keepSet: ReadonlySet<string>): boolean {
  if (filePath.includes('.tmp.')) return false;
  const gen = extractGenerationFromPath(filePath);
  return gen !== null && !keepSet.has(gen);
}

function toPosixRelative(rootDir: string, fullPath: string): string {
  return relative(rootDir, fullPath).split(sep).join('/');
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

  constructor(config: LocalStaticCdnConfig) {
    this.cdnDir = resolve(config.cdnDir);
    this.gzipLevel = config.gzipLevel ?? DEFAULT_GZIP_LEVEL;
  }

  private writeImmutableArtifact(objectPath: string, jsonString: string): {
    rawBytes: number;
    gzipBytes: number;
  } {
    const rawBuf = Buffer.from(jsonString, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    const targetGz = resolveContainedPath(this.cdnDir, `${objectPath}.gz`);
    writeFileAtomically(targetGz, gzBuf);
    return { rawBytes: rawBuf.byteLength, gzipBytes: gzBuf.byteLength };
  }

  private writeManifestArtifacts(jsonString: string): { rawBytes: number; gzipBytes: number } {
    const rawBuf = Buffer.from(jsonString, 'utf8');
    const gzBuf = gzipSync(rawBuf, { level: this.gzipLevel });
    writeFileAtomically(resolveContainedPath(this.cdnDir, `${MANIFEST_OBJECT_PATH}.gz`), gzBuf);
    writeFileAtomically(resolveContainedPath(this.cdnDir, MANIFEST_OBJECT_PATH), rawBuf);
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
    mkdirSync(this.cdnDir, { recursive: true });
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

  async pruneOldGenerations(keepGens: readonly string[]): Promise<HolidayCdnPruneResult> {
    const keepSet = normalizeKeepSet(keepGens);
    const v2Dir = resolveContainedPath(this.cdnDir, 'v2');
    const staleFiles = collectFilesRecursively(v2Dir).filter((filePath) =>
      isStaleGenerationFile(filePath, keepSet),
    );
    const deletedPaths = staleFiles.map((filePath) => {
      unlinkSync(filePath);
      return toPosixRelative(this.cdnDir, filePath);
    });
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

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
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

function resolvePayloadHash(body: Uint8Array | undefined, unsignedPayload: boolean): string {
  if (unsignedPayload) return 'UNSIGNED-PAYLOAD';
  if (!body || body.byteLength === 0) return EMPTY_PAYLOAD_SHA256;
  return sha256Hex(body);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseListObjectsV2Xml(xml: string): {
  keys: string[];
  nextContinuationToken: string | null;
} {
  const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((match) =>
    decodeXmlEntities(match[1]),
  );
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const tokenMatch = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
  const nextContinuationToken = truncated && tokenMatch ? decodeXmlEntities(tokenMatch[1]) : null;
  return { keys, nextContinuationToken };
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
  if (pool.active.size >= pool.concurrency) {
    await Promise.race(pool.active);
  }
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
  for (const item of items) {
    await enqueuePoolTask(pool, () => worker(item));
  }
  await drainTaskPool(pool);
}

export class R2SigV4CdnPublisher implements HolidayCdnPublisher {
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly endpoint: string;
  private readonly region: string;
  private readonly gzipLevel: number;
  private readonly concurrency: number;
  private readonly unsignedPayload: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(config: R2SigV4Config) {
    this.bucket = config.bucket;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    this.endpoint = (
      config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`
    ).replace(/\/+$/, '');
    this.region = config.region ?? 'auto';
    this.gzipLevel = config.gzipLevel ?? DEFAULT_GZIP_LEVEL;
    this.concurrency = Math.max(1, config.concurrency ?? 4);
    this.unsignedPayload = config.unsignedPayload ?? false;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.now = config.now ?? (() => new Date());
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

  private async putGzipObject(objectPath: string, gzBuf: Buffer): Promise<void> {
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
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      throw new Error(`R2 PUT ${objectPath} failed (${res.status}): ${detail}`);
    }
  }

  private async deleteObject(objectPath: string): Promise<void> {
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
    });
    if (!res.ok && res.status !== 404) {
      const detail = (await res.text()).slice(0, 200);
      throw new Error(`R2 DELETE ${objectPath} failed (${res.status}): ${detail}`);
    }
  }

  private async fetchListV2Page(
    continuationToken: string | null,
  ): Promise<{ keys: string[]; nextContinuationToken: string | null }> {
    const url = this.listUrl('v2/', continuationToken);
    const signed = signR2Request({
      method: 'GET',
      url,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: this.region,
      date: this.now(),
    });
    const res = await this.fetchImpl(url, { method: 'GET', headers: { ...signed } });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      throw new Error(`R2 ListObjectsV2 failed (${res.status}): ${detail}`);
    }
    return parseListObjectsV2Xml(await res.text());
  }

  private async listV2Keys(): Promise<string[]> {
    const allKeys: string[] = [];
    let token: string | null = '';
    while (token !== null) {
      const page = await this.fetchListV2Page(token || null);
      allKeys.push(...page.keys);
      token = page.nextContinuationToken;
    }
    return allKeys;
  }

  private async queueImmutableUpload(
    objectPath: string,
    jsonString: string,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<void> {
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

  private async publishStreamedEntries(
    entries: Iterable<HolidayCdnArtifactEntry> | AsyncIterable<HolidayCdnArtifactEntry>,
    pool: BoundedTaskPool,
    state: LocalPublishState,
  ): Promise<void> {
    for await (const [objectPath, jsonString] of entries) {
      await this.processEntry(state, pool, objectPath, jsonString);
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

  async pruneOldGenerations(keepGens: readonly string[]): Promise<HolidayCdnPruneResult> {
    const keepSet = normalizeKeepSet(keepGens);
    const keys = await this.listV2Keys();
    const staleKeys = keys.filter((key) => isStaleGenerationFile(key, keepSet));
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
