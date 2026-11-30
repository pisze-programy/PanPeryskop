import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { authRoutes } from './api/auth';
import { postsRoutes } from './api/posts';
import { storiesRoutes } from './api/stories';
import { actionsRoutes } from './api/actions';
import { adminRoutes } from './api/admin';
import { vpsAdminRoutes } from './api/vpsAdmin';
import { facebookSeedRoutes } from './api/facebookSeed';
import { dashboardRoutes } from './admin/dashboard';
import { usersRoutes } from './api/users';
import { clientErrorRoutes } from './api/clientErrors';
import { appleEventsRoutes } from './api/appleEvents';
import { reportsRoutes } from './api/reports';
import { travelRoutes } from './api/travel';
import { planRoutes, contentRoutes } from './api/plan';
import { docUrls } from './travel/content';
import { submitIndexNow } from './travel/indexnow';
import { PUBLIC_BASE } from './travel/webpage';
import { usageObserver } from './analytics/observer';
import { redirectRoutes } from './analytics/redirect';
import { metaRoutes } from './api/meta';
import { withSentry } from '@sentry/cloudflare';
import { sentryOptions } from './analytics/sentry';
import { drainCleanupTask, isCleanupTaskName } from './seed/pipeline/cleanupRunner';
import { configureNominatimPace } from './seed/core/geo';

// OSM policy caps shared datacenter IP geocoding at 4 req/min.
configureNominatimPace(15_000);

const app = new Hono<{ Bindings: Env }>();

app.use(
  '*',
  cors({
    // String '*' emits ACAO for extension origins; Hono treats arrays as exact matches.
    origin: '*',
    allowMethods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'x-pp-client'],
    maxAge: 86_400,
  }),
);

app.use('*', usageObserver());

app.route('/', redirectRoutes);
app.route('/meta', metaRoutes);

app.route('/auth', authRoutes);
app.route('/users', usersRoutes);
app.route('/posts', postsRoutes);
app.route('/stories', storiesRoutes);
app.route('/actions', actionsRoutes);
app.route('/admin', adminRoutes);
app.route('/admin', facebookSeedRoutes);
app.route('/admin', vpsAdminRoutes);

async function tokenMatches(a: string | undefined, b: string | undefined): Promise<boolean> {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

async function hasAdminBearer(authHeader: string | undefined, secret: string | undefined): Promise<boolean> {
  const token = authHeader?.replace('Bearer ', '');
  return tokenMatches(token, secret);
}

// Register Bearer-protected admin routes before dashboardRoutes cookie auth middleware.
app.post('/admin/seed', async (c) => {
  if (!(await hasAdminBearer(c.req.header('Authorization'), c.env.ADMIN_SECRET))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return c.json({ error: 'Seed moved to VPS runner', runner: 'admin/vps/seed-job.mjs' }, 410);
});

app.post('/admin/content/build', async (c) => {
  if (!(await hasAdminBearer(c.req.header('Authorization'), c.env.ADMIN_SECRET))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return c.json({ error: 'Content build moved to VPS runner', runner: 'admin/vps/content-job.mjs' }, 410);
});

app.post('/admin/cleanup/drain', async (c) => {
  if (!(await hasAdminBearer(c.req.header('Authorization'), c.env.ADMIN_SECRET))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const body = (await c.req.json<{ task?: unknown; batchSize?: number; maxBatches?: number }>().catch(() => ({}))) as {
    task?: unknown;
    batchSize?: number;
    maxBatches?: number;
  };
  if (!isCleanupTaskName(body.task)) return c.json({ error: 'Invalid task' }, 400);
  const result = await drainCleanupTask(c.env, body.task, body.batchSize, body.maxBatches);
  return c.json(result);
});

app.post('/admin/content/indexnow', async (c) => {
  if (!(await hasAdminBearer(c.req.header('Authorization'), c.env.ADMIN_SECRET))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const subs = await docUrls(c.env, PUBLIC_BASE);
  const urlList = [PUBLIC_BASE, ...subs];
  let submitted = 0;
  for (let i = 0; i < urlList.length; i += 500) {
    submitted += await submitIndexNow(urlList.slice(i, i + 500));
  }
  return c.json({ submitted, total: urlList.length });
});

app.route('/admin', dashboardRoutes);
app.route('/client', clientErrorRoutes);
app.route('/apple', appleEventsRoutes);
app.route('/reports', reportsRoutes);
app.route('/travel', travelRoutes);
app.route('/plan', planRoutes);
app.route('/', contentRoutes);

function edgeCache(): Cache | null {
  return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
}

function isStaticMediaKey(key: string): boolean {
  return key.startsWith('partners/') || key.startsWith('crests/');
}

interface WaitUntilContext {
  executionCtx: { waitUntil(promise: Promise<unknown>): void };
}

function storeInEdgeCache(c: WaitUntilContext, req: Request | null, res: Response): void {
  const cache = edgeCache();
  if (!cache || !req) return;
  try {
    c.executionCtx.waitUntil(cache.put(req, res));
  } catch {
    void cache.put(req, res);
  }
}

function cachedCrestNotFound(c: WaitUntilContext, cacheReq: Request): Response {
  const res = new Response('404 Not Found', {
    status: 404,
    headers: { 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' },
  });
  storeInEdgeCache(c, cacheReq, res.clone());
  return res;
}

function rangeNotSatisfiable(size: number, headers: Headers): Response {
  headers.set('Content-Range', `bytes */${size}`);
  return new Response(null, { status: 416, headers });
}

async function serveMediaRange(
  media: R2Bucket,
  key: string,
  size: number,
  rangeHeader: string,
  headers: Headers,
): Promise<Response | null> {
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!match) return null;
  const start = match[1] ? parseInt(match[1], 10) : 0;
  const end = match[2] ? parseInt(match[2], 10) : size - 1;
  if (isNaN(start) || start > size - 1) return rangeNotSatisfiable(size, headers);
  const validEnd = isNaN(end) || end >= size ? size - 1 : end;
  if (start > validEnd) return rangeNotSatisfiable(size, headers);
  const partial = await media.get(key, { range: { offset: start, length: validEnd - start + 1 } });
  if (!partial) return new Response('404 Not Found', { status: 404 });
  headers.set('Content-Range', `bytes ${start}-${validEnd}/${size}`);
  headers.set('Content-Length', String(validEnd - start + 1));
  return new Response(partial.body, { status: 206, headers });
}

app.all('/media/*', async (c) => {
  const key = c.req.path.replace(/^\/media\//, '');
  const staticAsset = isStaticMediaKey(key);
  const cacheReq = staticAsset && c.req.method === 'GET' && !c.req.header('Range')
    ? new Request(c.req.url, { method: 'GET' })
    : null;
  const edgeHit = cacheReq ? await edgeCache()?.match(cacheReq) : undefined;
  if (edgeHit) return edgeHit;

  const object = await c.env.MEDIA.get(key);
  if (!object) return cacheReq && key.startsWith('crests/') ? cachedCrestNotFound(c, cacheReq) : c.notFound();

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Cache-Control', staticAsset ? 'public, max-age=2592000, immutable' : 'public, max-age=3600');
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Accept-Ranges', 'bytes');

  const rangeHeader = c.req.header('Range');
  const rangeResponse = rangeHeader ? await serveMediaRange(c.env.MEDIA, key, object.size, rangeHeader, headers) : null;
  if (rangeResponse) return rangeResponse;

  headers.set('Content-Length', String(object.size));
  const response = new Response(object.body, { status: 200, headers });
  storeInEdgeCache(c, cacheReq, response.clone());
  return response;
});

app.get('/health', (c) => c.json({ ok: true, ts: Date.now() }));

function passthroughPages(req: Request): Promise<Response> | Response {
  if (new URL(req.url).hostname === 'panperyskop.app') return fetch(req);
  return new Response('404 Not Found', { status: 404 });
}

app.notFound((c) => passthroughPages(c.req.raw));

export default withSentry<Env>(
  (env) => sentryOptions(env),
  {
    fetch: app.fetch.bind(app),
  },
);
