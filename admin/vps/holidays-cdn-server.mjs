#!/usr/bin/env node
import {
  closeSync,
  constants,
  createReadStream,
  existsSync,
  fstatSync,
  openSync,
  realpathSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8788;
const DEFAULT_CDN_DIR = '/var/lib/panperyskop/holidays-cdn';
export const DEFAULT_MAX_CONCURRENT_GUNZIP = 8;

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const MANIFEST_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=3600';

const SAFE_V2_ROUTE_RE = /^\/v2\/(?:[A-Za-z0-9_-]+\/){1,4}[A-Za-z0-9._-]+\.json$/;
const RAW_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)|\\|\0|%2e|%2f|%5c|%00|\/\//i;
const ACCEPT_GZIP_RE = /\bgzip\b(?!\s*;\s*q\s*=\s*0(?:\.0+)?(?:\s*,|$))/i;
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'If-None-Match, Accept-Encoding',
  'Access-Control-Max-Age': '86400',
  'X-Content-Type-Options': 'nosniff',
};

export function cacheControlForPath(pathname) {
  return pathname === '/manifest.json' ? MANIFEST_CACHE_CONTROL : IMMUTABLE_CACHE_CONTROL;
}

export function clientAcceptsGzip(headerValue) {
  if (typeof headerValue !== 'string' || headerValue.length === 0) return false;
  return ACCEPT_GZIP_RE.test(headerValue);
}

function hasQueryString(rawUrl) {
  return typeof rawUrl === 'string' && rawUrl.includes('?');
}

function decodePathnameSafe(rawPathname) {
  try {
    return decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
}

function isAllowedStaticRoute(pathname) {
  return pathname === '/manifest.json' || SAFE_V2_ROUTE_RE.test(pathname);
}

export function resolveSafeCdnPath(cdnDir, rawUrl) {
  const rawPath = rawUrl || '/';
  if (hasQueryString(rawPath) || !rawPath.startsWith('/') || RAW_TRAVERSAL_RE.test(rawPath)) {
    return { ok: false, status: 400 };
  }
  const decoded = decodePathnameSafe(rawPath);
  if (decoded === null || RAW_TRAVERSAL_RE.test(decoded)) {
    return { ok: false, status: 400 };
  }
  if (!isAllowedStaticRoute(decoded)) {
    return { ok: false, status: 404 };
  }
  const absRoot = resolve(cdnDir);
  const absTarget = resolve(absRoot, decoded.slice(1));
  if (!absTarget.startsWith(`${absRoot}${sep}`)) {
    return { ok: false, status: 400 };
  }
  return { ok: true, pathname: decoded, absRoot, absTarget };
}

function closeFdSafe(fd) {
  try {
    closeSync(fd);
  } catch {
    return;
  }
}

function resolveRootRealPath(absRoot) {
  try {
    return realpathSync(absRoot);
  } catch {
    return null;
  }
}

function resolveContainedRealPath(rootRealPath, filePath) {
  try {
    const targetRealPath = realpathSync(filePath);
    return targetRealPath.startsWith(`${rootRealPath}${sep}`) ? targetRealPath : null;
  } catch {
    return null;
  }
}

function fstatSafe(fd) {
  try {
    return fstatSync(fd);
  } catch {
    return null;
  }
}

function validateOpenFile(fd) {
  const stats = fstatSafe(fd);
  if (stats && stats.isFile()) return { fd, stats };
  closeFdSafe(fd);
  return null;
}

function openContainedFile(rootRealPath, filePath) {
  const targetRealPath = resolveContainedRealPath(rootRealPath, filePath);
  if (!targetRealPath) return null;
  try {
    const fd = openSync(targetRealPath, OPEN_FLAGS);
    return validateOpenFile(fd);
  } catch {
    return null;
  }
}

function locateArtifactFile(absRoot, absTarget) {
  const rootRealPath = resolveRootRealPath(absRoot);
  if (!rootRealPath) return null;
  const gzFile = openContainedFile(rootRealPath, `${absTarget}.gz`);
  if (gzFile) return { ...gzFile, precompressed: true };
  const plainFile = openContainedFile(rootRealPath, absTarget);
  if (plainFile) return { ...plainFile, precompressed: false };
  return null;
}

function buildEtag(stats, sendGzip) {
  const sizeHex = stats.size.toString(16);
  const mtimeHex = Math.trunc(stats.mtimeMs).toString(16);
  const suffix = sendGzip ? '-gz' : '';
  return `"${sizeHex}-${mtimeHex}${suffix}"`;
}

function stripWeakPrefix(tag) {
  return tag.startsWith('W/') ? tag.slice(2) : tag;
}

function matchesIfNoneMatch(headerValue, etag) {
  if (typeof headerValue !== 'string' || headerValue.trim().length === 0) return false;
  const target = stripWeakPrefix(etag);
  return headerValue
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || stripWeakPrefix(part) === target);
}

function sendJsonResponse(res, status, payload, method, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(body.byteLength),
    ...extraHeaders,
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function handleHealthz(cdnDir, method, res) {
  const manifestExists =
    existsSync(resolve(cdnDir, 'manifest.json.gz')) ||
    existsSync(resolve(cdnDir, 'manifest.json'));
  sendJsonResponse(res, 200, { ok: true, manifest: manifestExists }, method);
}

function destroyStreamSafe(stream) {
  if (stream && !stream.destroyed) stream.destroy();
}

function openFdReadStream(fd) {
  try {
    return createReadStream('', { fd, autoClose: true });
  } catch {
    closeFdSafe(fd);
    return null;
  }
}

function createGunzipRelease(state) {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.activeGunzip = Math.max(0, state.activeGunzip - 1);
  };
}

function streamRawFd(fd, res) {
  const readStream = openFdReadStream(fd);
  if (!readStream) {
    destroyStreamSafe(res);
    return;
  }
  pipeline(readStream, res, (err) => {
    destroyStreamSafe(readStream);
    if (err) destroyStreamSafe(res);
  });
}

function streamDecompressedFd(fd, res, release) {
  const gunzip = createGunzip();
  const readStream = openFdReadStream(fd);
  if (!readStream) {
    destroyStreamSafe(gunzip);
    release();
    destroyStreamSafe(res);
    return;
  }
  gunzip.once('close', release);
  pipeline(readStream, gunzip, res, (err) => {
    release();
    destroyStreamSafe(readStream);
    destroyStreamSafe(gunzip);
    if (err) destroyStreamSafe(res);
  });
}

function buildArtifactResponseHeaders(baseHeaders, located, sendGzip) {
  if (sendGzip) {
    return {
      ...baseHeaders,
      'Content-Encoding': 'gzip',
      'Content-Length': String(located.stats.size),
    };
  }
  if (!located.precompressed) {
    return {
      ...baseHeaders,
      'Content-Length': String(located.stats.size),
    };
  }
  return baseHeaders;
}

function serveDecompressedArtifact(state, res, baseHeaders, located) {
  if (state.activeGunzip >= state.maxConcurrentGunzip) {
    closeFdSafe(located.fd);
    sendJsonResponse(res, 503, { error: 'service_unavailable' }, 'GET', {
      'Retry-After': '2',
    });
    return;
  }
  state.activeGunzip += 1;
  const release = createGunzipRelease(state);
  res.writeHead(200, buildArtifactResponseHeaders(baseHeaders, located, false));
  streamDecompressedFd(located.fd, res, release);
}

function serveLocatedArtifact(state, req, res, pathname, located) {
  const method = req.method || 'GET';
  const sendGzip = located.precompressed && clientAcceptsGzip(req.headers['accept-encoding']);
  const etag = buildEtag(located.stats, sendGzip);
  const baseHeaders = {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControlForPath(pathname),
    ETag: etag,
    Vary: 'Accept-Encoding',
  };

  if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) {
    closeFdSafe(located.fd);
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  if (method === 'HEAD') {
    closeFdSafe(located.fd);
    res.writeHead(200, buildArtifactResponseHeaders(baseHeaders, located, sendGzip));
    res.end();
    return;
  }

  if (located.precompressed && !sendGzip) {
    serveDecompressedArtifact(state, res, baseHeaders, located);
    return;
  }

  res.writeHead(200, buildArtifactResponseHeaders(baseHeaders, located, sendGzip));
  streamRawFd(located.fd, res);
}

function handleRequest(state, req, res) {
  const method = req.method || 'GET';
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    sendJsonResponse(res, 405, { error: 'method_not_allowed' }, method, {
      Allow: 'GET, HEAD, OPTIONS',
    });
    return;
  }

  const rawUrl = req.url || '/';
  if (hasQueryString(rawUrl)) {
    sendJsonResponse(res, 400, { error: 'bad_request' }, method);
    return;
  }
  if (rawUrl === '/healthz') {
    handleHealthz(state.cdnDir, method, res);
    return;
  }

  const resolved = resolveSafeCdnPath(state.cdnDir, rawUrl);
  if (!resolved.ok) {
    const errorCode = resolved.status === 400 ? 'bad_request' : 'not_found';
    sendJsonResponse(res, resolved.status, { error: errorCode }, method);
    return;
  }

  const located = locateArtifactFile(resolved.absRoot, resolved.absTarget);
  if (!located) {
    sendJsonResponse(res, 404, { error: 'not_found' }, method);
    return;
  }

  serveLocatedArtifact(state, req, res, resolved.pathname, located);
}

function resolveMaxConcurrentGunzip(value) {
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed >= 1) return parsed;
  return DEFAULT_MAX_CONCURRENT_GUNZIP;
}

function sendFallbackServerError(req, res) {
  if (res.headersSent) {
    destroyStreamSafe(res);
    return;
  }
  sendJsonResponse(res, 500, { error: 'internal_error' }, req.method || 'GET');
}

function handleSafeRequest(state, req, res) {
  try {
    handleRequest(state, req, res);
  } catch {
    sendFallbackServerError(req, res);
  }
}

export function createHolidaysCdnServer(options = {}) {
  const state = {
    cdnDir: resolve(options.cdnDir || process.env.HOLIDAYS_CDN_DIR || DEFAULT_CDN_DIR),
    maxConcurrentGunzip: resolveMaxConcurrentGunzip(
      options.maxConcurrentGunzip ?? process.env.HOLIDAYS_CDN_MAX_GUNZIP,
    ),
    activeGunzip: 0,
  };
  return createServer((req, res) => {
    handleSafeRequest(state, req, res);
  });
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  const host = process.env.HOLIDAYS_CDN_HOST || DEFAULT_HOST;
  const port = Number(process.env.PORT || process.env.HOLIDAYS_CDN_PORT || DEFAULT_PORT);
  const cdnDir = resolve(process.env.HOLIDAYS_CDN_DIR || DEFAULT_CDN_DIR);
  const server = createHolidaysCdnServer({ cdnDir });

  server.listen(port, host, () => {
    console.log(`[holidays-cdn] listening on http://${host}:${port} dir=${cdnDir}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
