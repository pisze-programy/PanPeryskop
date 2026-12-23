#!/usr/bin/env node
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8788;
const DEFAULT_CDN_DIR = '/var/lib/panperyskop/holidays-cdn';

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const MANIFEST_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=3600';

const SAFE_V2_ROUTE_RE = /^\/v2\/(?:[A-Za-z0-9_-]+\/){1,4}[A-Za-z0-9._-]+\.json$/;
const RAW_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)|\\|\0|%2e|%2f|%5c|%00|\/\//i;
const ACCEPT_GZIP_RE = /\bgzip\b(?!\s*;\s*q\s*=\s*0(?:\.0+)?(?:\s*,|$))/i;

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

function stripQueryString(rawUrl) {
  const queryIdx = rawUrl.indexOf('?');
  return queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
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
  const rawPath = stripQueryString(rawUrl || '/');
  if (!rawPath.startsWith('/') || RAW_TRAVERSAL_RE.test(rawPath)) {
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

function isContainedRealPath(rootRealPath, filePath) {
  try {
    const targetRealPath = realpathSync(filePath);
    return targetRealPath.startsWith(`${rootRealPath}${sep}`);
  } catch {
    return false;
  }
}

function statContainedFile(rootRealPath, filePath) {
  if (!existsSync(filePath) || !isContainedRealPath(rootRealPath, filePath)) return null;
  const stats = statSync(filePath);
  return stats.isFile() ? stats : null;
}

function locateArtifactFile(absRoot, absTarget) {
  if (!existsSync(absRoot)) return null;
  const rootRealPath = realpathSync(absRoot);
  const gzPath = `${absTarget}.gz`;
  const gzStat = statContainedFile(rootRealPath, gzPath);
  if (gzStat) return { filePath: gzPath, stats: gzStat, precompressed: true };
  const plainStat = statContainedFile(rootRealPath, absTarget);
  if (plainStat) return { filePath: absTarget, stats: plainStat, precompressed: false };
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

function streamDecompressed(filePath, res) {
  pipeline(createReadStream(filePath), createGunzip(), res, (err) => {
    if (err && !res.destroyed) res.destroy(err);
  });
}

function streamRawFile(filePath, res) {
  pipeline(createReadStream(filePath), res, (err) => {
    if (err && !res.destroyed) res.destroy(err);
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

function serveLocatedArtifact(req, res, pathname, located) {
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
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  const headers = buildArtifactResponseHeaders(baseHeaders, located, sendGzip);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  if (located.precompressed && !sendGzip) {
    streamDecompressed(located.filePath, res);
    return;
  }
  streamRawFile(located.filePath, res);
}

function handleRequest(cdnDir, req, res) {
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

  const rawPath = stripQueryString(req.url || '/');
  if (rawPath === '/healthz') {
    handleHealthz(cdnDir, method, res);
    return;
  }

  const resolved = resolveSafeCdnPath(cdnDir, req.url || '/');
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

  serveLocatedArtifact(req, res, resolved.pathname, located);
}

export function createHolidaysCdnServer(options = {}) {
  const cdnDir = resolve(options.cdnDir || process.env.HOLIDAYS_CDN_DIR || DEFAULT_CDN_DIR);
  return createServer((req, res) => {
    handleRequest(cdnDir, req, res);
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
