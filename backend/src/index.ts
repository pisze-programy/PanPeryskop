import { CONFIG } from './config/index';
import {Hono} from 'hono';
import {cors} from 'hono/cors';
import {authRoutes} from './api/auth';
import {postsRoutes} from './api/posts';
import {storiesRoutes} from './api/stories';
import {actionsRoutes} from './api/actions';
import {adminRoutes} from './api/admin';
import {facebookSeedRoutes} from './api/facebookSeed';
import {dashboardRoutes} from './admin/dashboard';
import {usersRoutes} from './api/users';
import {clientErrorRoutes} from './api/clientErrors';
import {appleEventsRoutes} from './api/appleEvents';
import {reportsRoutes} from './api/reports';
import {travelRoutes} from './api/travel';
import {planRoutes, contentRoutes} from './api/plan';
import {buildNextStale, docUrls, storeOriginBundle} from './travel/content';
import {submitIndexNow} from './travel/indexnow';
import {ORIGIN_PAGES, PUBLIC_BASE} from './travel/webpage';
import {usageObserver} from './analytics/observer';
import {redirectRoutes} from './analytics/redirect';
import {metaRoutes} from './api/meta';
import {withSentry} from '@sentry/cloudflare';
import {sentryOptions} from './analytics/sentry';
import {tomorrowWarsaw, todayWarsaw, addDaysWarsaw} from './seed';
import {produceSeedWindow, runQueue, SeedQueueMessage, watchdogUnits} from './seed/pipeline/queue';
import {drainCleanupTask, isCleanupTaskName, runCleanupCron} from './seed/pipeline/cleanupRunner';
import {alertFailedUnits, daysReadyToReconcile, sweepStuckRaw} from './seed/reconcile';
import {getLastSeedDay, setLastSeedDay, seedDue} from './seed/cadence';
import {refreshViatorDestinations} from './travel/viator';
// Nominatim pace per executor: the Worker egresses from Cloudflare's shared
// datacenter IPs — the OSM policy caps regular (daily cron) bulk geocoding at
// 4 req/min (the VPS rotates residential IPs via Webshare and keeps 1/s).
import {configureNominatimPace} from './seed/core/geo';
configureNominatimPace(15_000);

const SEED_CRON = '0 2 * * *';        // 02:00 UTC daily — roll the seed window one day forward
const CLEANUP_CRON = '0 4 * * *';
const WATCHDOG_CRON = '0 * * * *';    // hourly — mark stuck batches failed
const CONTENT_CRON = '*/30 * * * *';
const VIATOR_CRON = '0 3 * * 1';      // Monday 03:00 UTC — refresh the Viator destination catalogue
// The app browses [today, today+SEED_DAYS_AHEAD]; the morning cron seeds the
// new far edge (today+SEED_DAYS_AHEAD). Single-flight skips already-active days.

const app = new Hono<{ Bindings: Env }>();

app.use(
  '*',
  cors({
    // NOTE: a string '*' — hono treats an ARRAY origin as an exact-match list
    // (`['*'].includes(origin)`), so an array would never emit
    // Access-Control-Allow-Origin for the addon's moz-extension:// origin.
    origin: '*',
    allowMethods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'x-pp-client'],
    maxAge: 86_400,
  })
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

  const size = object.size;
  const rangeHeader = c.req.header('Range');
  if (rangeHeader) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : size - 1;
      if (isNaN(start) || start > size - 1) {
        headers.set('Content-Range', `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      const validEnd = isNaN(end) || end >= size ? size - 1 : end;
      if (start > validEnd) {
        headers.set('Content-Range', `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      const partial = await c.env.MEDIA.get(key, { range: { offset: start, length: validEnd - start + 1 } });
      if (!partial) return c.notFound();
      headers.set('Content-Range', `bytes ${start}-${validEnd}/${size}`);
      headers.set('Content-Length', String(validEnd - start + 1));
      return new Response(partial.body, { status: 206, headers });
    }
  }

  headers.set('Content-Length', String(size));
  const response = new Response(object.body, { status: 200, headers });
  storeInEdgeCache(c, cacheReq, response.clone());
  return response;
});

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

app.get('/health', (c) => c.json({ ok: true, ts: Date.now() }));

// Manual seed trigger (admin-only). day = YYYY-MM-DD (default: tomorrow).
// Plans the durable work-list for the whole window and wakes the consumers; the
// drain is asynchronous (same path as the cron). Admin-only.
app.post('/admin/seed', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!(await tokenMatches(token, c.env.ADMIN_SECRET))) return c.json({ error: 'Forbidden' }, 403);
  const body = (await c.req.json<{ day?: string }>().catch(() => ({}))) as { day?: string };
  const day = body?.day;
  if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return c.json({ error: 'Invalid day' }, 400);
  }
  const target = day ?? tomorrowWarsaw();
  try {
    const { batchId, generation, units } = await produceSeedWindow(c.env, target, 'manual');
    return c.json({ planned: true, windowStart: target, batchId, generation, units }, 202);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 500);
  }
});

// Manual content rebuild (admin-only). Builds one origin page into R2 and D1.
// No origin = build the next stale origin. Paced: one page per call.
app.post('/admin/content/build', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!(await tokenMatches(token, c.env.ADMIN_SECRET))) return c.json({ error: 'Forbidden' }, 403);
  const body = (await c.req.json<{ origin?: string }>().catch(() => ({}))) as { origin?: string };
  if (!body.origin) {
    const built = await buildNextStale(c.env);
    return c.json({ built: built?.slug ?? null });
  }
  const origin = ORIGIN_PAGES.find((page) => page.id === body.origin || page.slug === body.origin);
  if (!origin) return c.json({ error: 'Unknown origin' }, 400);
  const result = await storeOriginBundle(c.env, origin);
  return c.json(result);
});

app.post('/admin/cleanup/drain', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!(await tokenMatches(token, c.env.ADMIN_SECRET))) return c.json({ error: 'Forbidden' }, 403);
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
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!(await tokenMatches(token, c.env.ADMIN_SECRET))) return c.json({ error: 'Forbidden' }, 403);
  const subs = await docUrls(c.env, PUBLIC_BASE);
  const urlList = [PUBLIC_BASE, ...subs];
  let submitted = 0;
  for (let i = 0; i < urlList.length; i += 500) {
    submitted += await submitIndexNow(urlList.slice(i, i + 500));
  }
  return c.json({ submitted, total: urlList.length });
});

function passthroughPages(req: Request): Promise<Response> | Response {
  if (new URL(req.url).hostname === 'panperyskop.app') return fetch(req);
  return new Response('404 Not Found', { status: 404 });
}

app.notFound((c) => passthroughPages(c.req.raw));

export default withSentry<Env, SeedQueueMessage>(
  (env) => sentryOptions(env),
  {
  fetch: app.fetch.bind(app),
  async queue(batch: MessageBatch<SeedQueueMessage>, env: Env): Promise<void> {
    await runQueue(env, batch);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === CONTENT_CRON) {
      ctx.waitUntil(
        buildNextStale(env)
          .then((origin) => console.log(origin ? `content cron: rebuilt ${origin.slug}` : 'content cron: all fresh'))
          .catch((e) => console.error(`content cron failed: ${(e as Error).message}`))
      );
      return;
    }
    if (controller.cron === VIATOR_CRON) {
      // Weekly copy of the Viator destination catalogue (their recommended cadence);
      // the product pages themselves are cached lazily per city.
      ctx.waitUntil(
        refreshViatorDestinations(env.DB, env)
          .then((n) => console.log(`viator cron: ${n} destinations refreshed`))
          .catch((e) => console.error(`viator cron failed: ${(e as Error).message}`))
      );
      return;
    }
    if (controller.cron === CLEANUP_CRON) {
      ctx.waitUntil(runCleanupCron(env));
      return;
    }
    if (controller.cron === WATCHDOG_CRON) {
      // Hourly liveness + self-heal: requeue stuck units/raw rows, wake the
      // consumers whenever ANY worker unit is waiting (a lost wake must never
      // strand a run), enqueue finalize for days whose completion wake was lost,
      // and email when units are terminally failed.
      ctx.waitUntil(
        (async () => {
          const { requeued } = await watchdogUnits(env.DB);
          const sweep = await sweepStuckRaw(env.DB);
          const pending = await env.DB
            .prepare(`SELECT COUNT(*) AS n FROM seed_units WHERE executor='worker' AND status='pending'`)
            .first<{ n: number }>();
          if ((pending?.n ?? 0) > 0 || requeued > 0 || sweep.reopened > 0) {
            await env.SEED_FETCH_QUEUE.send({ type: 'unit' });
          }
          const today = todayWarsaw();
          const ready = await daysReadyToReconcile(env, addDaysWarsaw(today, -1));
          for (const d of ready) {
            await env.SEED_FETCH_QUEUE.send({ type: 'finalize', day: d.day, batchId: d.batchId });
          }
          await alertFailedUnits(env);
        })().catch((e) => console.error(`seed watchdog cron failed: ${(e as Error).message}`))
      );
      return;
    }
    // Seed (SEED_CRON): on a seed day, plan the whole window [today..today+SEED_REFILL_AHEAD]
    // into the durable work-list (seed_units) and wake the CF consumers. The VPS
    // consumer drains its own units. Cadence gate via the D1 marker keeps it to
    // every SEED_INTERVAL_DAYS. Idempotent per run (generation + INSERT OR IGNORE).
    ctx.waitUntil(
      (async () => {
        const today = todayWarsaw();
        const last = await getLastSeedDay(env.DB);
        if (!seedDue(last, today)) {
          console.log(`seed cron: not due (last ${last ?? 'never'}, interval ${CONFIG.seed.window.intervalDays}) — skip`);
          return;
        }
        const { batchId, generation, units } = await produceSeedWindow(env, today);
        console.log(`seed cron: window planned day=${today} batch=${batchId} gen=${generation} units=${units}`);
        // Commit the cadence only after the window was planned — a partial failure
        // retries on the next cron.
        await setLastSeedDay(env.DB, today);
      })().catch((e) => console.error(`seed cron failed: ${(e as Error).message}`))
    );
  },
  }
);
