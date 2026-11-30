#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { createRedirectSigner } from '../../../analytics/redirect';
import { foldCity } from '../../../travel/airports';
import { semanticHash, TEMPLATE_VERSION } from '../../../travel/content';
import { submitIndexNow } from '../../../travel/indexnow';
import {
  dealSlug,
  destinationSlug,
  groupPlaces,
  monthOptions,
  monthParts,
  ORIGIN_PAGES,
  originData,
  PUBLIC_BASE,
  renderConnectionsPage,
  renderDealPage,
  renderDestinationPage,
  renderIndexPage,
  renderJson,
  renderMonthPage,
  renderPage,
  type FeaturedDeal,
  type OriginData,
  type OriginPage,
  type Place,
} from '../../../travel/webpage';
import { addDaysWarsaw, todayWarsaw } from '../../core/dates';
import {
  DEFAULT_VPS_STATE_DIR,
  loadVpsEnv,
  openLocalDb,
  replaceLocalTravelEvents,
  type LocalDbHandle,
  type LocalTravelEventInput,
} from './localDb';
import { findRepoDir } from './runtime';

export const CONTENT_UPLOAD_CHUNK = 12;

const EVENTS_LOOKAHEAD_DAYS = 110;

export interface ContentPageUpload {
  slug: string;
  originId: string;
  kind: string;
  html: string;
  hash: string;
  bytes: number;
}

export interface RemoteContentState {
  originId: string | null;
  r2Available?: boolean;
  state: {
    origin_id: string;
    slug: string;
    generated_at: number;
    updated_at: number;
    template_version: number;
  } | null;
  hashes: Record<string, string>;
  indexHash: string | null;
  destinations: string[];
  templateVersion: number;
}

function log(msg: string): void {
  console.log(`[content-job] ${new Date().toISOString()} ${msg}`);
}

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function assertNoProxy(): void {
  if (!process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) return;
  throw new Error('proxy env must not be set for content-job; launch via no-proxy.sh');
}

function makeUploadPage(slug: string, originId: string, kind: string, html: string): ContentPageUpload {
  return { slug, originId, kind, html, hash: semanticHash(html), bytes: html.length };
}

function labelFromSlug(origin: OriginPage, slug: string): string {
  const tail = slug.slice(slug.lastIndexOf('-do-') + 4);
  const cut = tail.lastIndexOf(`-z-${origin.slug.replace('tanie-loty-z-', '')}`);
  const city = cut > 0 ? tail.slice(0, cut) : tail;
  return city.charAt(0).toUpperCase() + city.slice(1);
}

function renderDealDocsForMonth(
  origin: OriginPage,
  places: Place[],
  dealByCity: Map<string, FeaturedDeal>,
  monthKey: string,
  generatedAt: string,
): ContentPageUpload[] {
  return places
    .filter((place) => monthOptions(place, monthKey).length > 0)
    .map((place) =>
      makeUploadPage(
        dealSlug(origin, place, monthKey),
        origin.id,
        'deal',
        renderDealPage(origin, place, dealByCity.get(foldCity(place.city)), monthKey, generatedAt),
      ),
    );
}

function renderMonthDocs(
  origin: OriginPage,
  places: Place[],
  featured: FeaturedDeal[],
  dealByCity: Map<string, FeaturedDeal>,
  monthKey: string,
  generatedAt: string,
): ContentPageUpload[] {
  const slug = `${origin.slug}/${monthParts(monthKey).slug}`;
  const monthDoc = makeUploadPage(slug, origin.id, 'month', renderMonthPage(origin, places, featured, monthKey, generatedAt));
  return [monthDoc, ...renderDealDocsForMonth(origin, places, dealByCity, monthKey, generatedAt)];
}

function renderConnectionsDoc(
  origin: OriginPage,
  places: Place[],
  existingDestSlugs: string[],
  generatedAt: string,
): ContentPageUpload {
  const allDestSlugs = new Set([...existingDestSlugs, ...places.map((p) => destinationSlug(origin, p))]);
  const extra = [...allDestSlugs].map((slug) => ({ slug, label: labelFromSlug(origin, slug) }));
  return makeUploadPage(
    `${origin.slug}/polaczenia`,
    origin.id,
    'connections',
    renderConnectionsPage(origin, places, generatedAt, extra),
  );
}

export function renderOriginBundlePages(
  origin: OriginPage,
  data: OriginData,
  existingDestSlugs: string[],
): ContentPageUpload[] {
  const places = groupPlaces(data.sections);
  const dealByCity = new Map(data.featured.map((deal) => [foldCity(deal.offer.city), deal]));
  const indexDoc = makeUploadPage('tanie-loty', 'index', 'index', renderIndexPage(data.generatedAt));
  const originDoc = makeUploadPage(origin.slug, origin.id, 'origin', renderPage(data));
  const destDocs = places.map((place) =>
    makeUploadPage(
      destinationSlug(origin, place),
      origin.id,
      'destination',
      renderDestinationPage(origin, place, dealByCity.get(foldCity(place.city)), places, data.generatedAt),
    ),
  );
  const monthKeys = [...new Set(places.flatMap((p) => p.options.map((o) => o.start.slice(0, 7))))];
  const monthDocs = monthKeys.flatMap((key) =>
    renderMonthDocs(origin, places, data.featured, dealByCity, key, data.generatedAt),
  );
  const connDoc = renderConnectionsDoc(origin, places, existingDestSlugs, data.generatedAt);
  return [indexDoc, originDoc, ...destDocs, ...monthDocs, connDoc];
}

export function selectPagesToUpload(
  pages: ContentPageUpload[],
  remote: Pick<RemoteContentState, 'state' | 'hashes' | 'indexHash'>,
  forceWrite: boolean,
): { changed: ContentPageUpload[]; toWrite: ContentPageUpload[] } {
  const before = new Map<string, string>(Object.entries(remote.hashes));
  if (remote.indexHash !== null) before.set('tanie-loty', remote.indexHash);
  const changed = pages.filter((p) => (before.get(p.slug) ?? '') !== p.hash);
  const mustWrite = forceWrite || !remote.state || remote.state.template_version !== TEMPLATE_VERSION;
  return { changed, toWrite: mustWrite ? pages : changed };
}

export function chunkContentPages(
  pages: ContentPageUpload[],
  chunkSize = CONTENT_UPLOAD_CHUNK,
): ContentPageUpload[][] {
  const out: ContentPageUpload[][] = [];
  for (let i = 0; i < pages.length; i += chunkSize) {
    out.push(pages.slice(i, i + chunkSize));
  }
  return out;
}

async function fetchRemoteState(base: string, secret: string, originParam: string | null): Promise<RemoteContentState> {
  const qs = originParam ? `?origin=${encodeURIComponent(originParam)}` : '';
  const res = await fetch(`${base}/admin/content/state${qs}`, {
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`content/state -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as RemoteContentState;
}

async function fetchRemoteEvents(base: string, secret: string, from: string, to: string): Promise<LocalTravelEventInput[]> {
  const url = `${base}/admin/content/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`content/events -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { events?: LocalTravelEventInput[] };
  return Array.isArray(body.events) ? body.events : [];
}

async function uploadPageChunk(base: string, secret: string, pages: ContentPageUpload[]): Promise<void> {
  const res = await fetch(`${base}/admin/content/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pages }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`content/upload -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function finishOriginRemote(
  base: string,
  secret: string,
  origin: OriginPage,
  json: string | undefined,
): Promise<void> {
  const res = await fetch(`${base}/admin/content/finish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ originId: origin.id, slug: origin.slug, json, templateVersion: TEMPLATE_VERSION }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`content/finish -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

function findOrigin(originIdOrSlug: string): OriginPage | null {
  return ORIGIN_PAGES.find((o) => o.id === originIdOrSlug || o.slug === originIdOrSlug) ?? null;
}

function buildLocalContentEnv(handle: LocalDbHandle, env: Record<string, string>): Env {
  return {
    DB: handle.d1,
    STAY22_AID: env.STAY22_AID,
    VIATOR_API_KEY: env.VIATOR_API_KEY,
    VIATOR_API_KEY_SANDBOX: env.VIATOR_API_KEY_SANDBOX,
    VIATOR_ENV: env.VIATOR_ENV,
    REDIRECT_BASE: env.REDIRECT_BASE || PUBLIC_BASE,
    REDIRECT_SIGNING_SECRET: env.REDIRECT_SIGNING_SECRET,
    ADMIN_COOKIE_SECRET: env.ADMIN_COOKIE_SECRET,
  } as unknown as Env;
}

async function runContentBuild(
  handle: LocalDbHandle,
  env: Record<string, string>,
  base: string,
  secret: string,
  requestedOrigin: string | null,
  forceWrite: boolean,
): Promise<void> {
  const resolvedReq = requestedOrigin ? findOrigin(requestedOrigin) : null;
  if (requestedOrigin && !resolvedReq) throw new Error(`unknown origin "${requestedOrigin}"`);

  const remote = await fetchRemoteState(base, secret, resolvedReq?.id ?? null);
  if (remote.r2Available === false) {
    log('R2 storage unavailable — skip');
    return;
  }
  if (!remote.originId) {
    log('all origins are fresh — skip');
    return;
  }
  const origin = findOrigin(remote.originId);
  if (!origin) throw new Error(`unknown origin "${remote.originId}" from state`);

  const today = todayWarsaw();
  const events = await fetchRemoteEvents(base, secret, today, addDaysWarsaw(today, EVENTS_LOOKAHEAD_DAYS));
  replaceLocalTravelEvents(handle.sqlite, events);

  const localEnv = buildLocalContentEnv(handle, env);
  const signer = await createRedirectSigner(localEnv);
  if (!signer) log('warning: REDIRECT_SIGNING_SECRET and ADMIN_COOKIE_SECRET missing; links will not be signed');

  const data = await originData(localEnv, origin.id, true);
  if (!data) throw new Error(`originData returned null for ${origin.id}`);

  const pages = renderOriginBundlePages(origin, data, remote.destinations);
  const { changed, toWrite } = selectPagesToUpload(pages, remote, forceWrite);

  const chunks = chunkContentPages(toWrite, CONTENT_UPLOAD_CHUNK);
  for (const chunk of chunks) {
    await uploadPageChunk(base, secret, chunk);
  }
  const json = toWrite.length > 0 ? renderJson(data) : undefined;
  await finishOriginRemote(base, secret, origin, json);

  const changedUrls = changed.map((p) => `${PUBLIC_BASE}/${p.slug}`);
  const submitted = await submitIndexNow(changedUrls);
  log(
    `origin=${origin.id} rendered=${pages.length} changed=${changed.length} uploaded=${toWrite.length} chunks=${chunks.length} indexNow=${submitted}`,
  );
}

function safeRealpath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

function isMainModule(metaUrl: string): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  return safeRealpath(arg) === safeRealpath(fileURLToPath(metaUrl));
}

async function main(): Promise<void> {
  assertNoProxy();
  const argv = process.argv.slice(2);
  const repoDir = findRepoDir(dirname(fileURLToPath(import.meta.url)));
  const env = loadVpsEnv(join(repoDir, 'admin', 'vps', '.env'));
  const base = env.BASE_URL || 'https://api.panperyskop.app';
  const secret = env.ADMIN_SECRET || '';
  if (!secret) throw new Error('ADMIN_SECRET missing');

  const stateDir = argValue(argv, 'state-dir') || env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;
  const requestedOrigin = argValue(argv, 'origin');
  const forceWrite = argv.includes('--force');

  const handle = openLocalDb(join(stateDir, 'state.sqlite'));
  try {
    await runContentBuild(handle, env, base, secret, requestedOrigin, forceWrite);
  } finally {
    handle.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(`[content-job] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
