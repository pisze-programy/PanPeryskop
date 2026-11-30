import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config/index';
import { addDaysWarsaw, todayWarsaw } from '../seed/core/dates';
import { keepEuropeanCityEvent } from './airports';
import { validTeamId } from './espn';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE = join(__dirname, '..', '..', '..', '_internal', 'crests-cache');
const OUT = join(__dirname, '..', '..', '..', 'ios', 'PanPeryskop', 'Resources', 'Crests');
const CWEBP_HOMEBREW = '/opt/homebrew/bin/cwebp';
const GIF2WEBP_HOMEBREW = '/opt/homebrew/bin/gif2webp';
// ESPN blocks custom User-Agent strings with HTTP 403.
const AGENT = 'Mozilla/5.0';

const EUROPEAN_LEAGUE_PREFIXES = new Set([
  'uefa', 'eng', 'esp', 'ger', 'ita', 'fra', 'ned', 'por', 'bel', 'sco',
  'aut', 'den', 'nor', 'swe', 'sui', 'gre', 'tur', 'rus', 'pol', 'cze',
  'cro', 'ukr', 'rou', 'hun', 'srb', 'svk', 'svn', 'bul', 'fin', 'irl',
  'nir', 'wal', 'isl', 'cyp', 'isr', 'bih', 'mkd', 'alb', 'mne', 'kos',
  'ltu', 'lva', 'est', 'geo', 'arm', 'aze', 'blr', 'mda', 'lux', 'mlt',
  'and', 'smr', 'gib', 'fro', 'lie', 'kaz',
]);

const EXTRA_LEAGUE_SLUGS = [
  'fifa.world',
  'fifa.wwc',
  'fifa.friendly',
  'fifa.friendly.w',
  'fifa.worldq.uefa',
  'fifa.wworldq.uefa',
  'friendly.emirates_cup',
  'global.pinatar_cup',
  'global.arnold.clark_cup',
];

// ESPN returns 404 for pol.1.
const EXCLUDED_LEAGUE_SLUGS = new Set(['pol.1']);

interface LeagueRefItem {
  $ref?: string;
}

interface LeagueTeamEntry {
  team?: { id?: string; logos?: Array<{ href?: string }> };
}

interface ScoreboardEvent {
  competitions?: Array<{
    venue?: { address?: { city?: string; country?: string } } | null;
    competitors?: Array<{ team?: { id?: string; logo?: string } }>;
  }>;
}

interface GenStats {
  rawBytes: number;
  encodedBytes: number;
  written: number;
  failed: number;
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function crestCombinerUrl(logoUrl: string): string {
  const parsed = parseUrl(logoUrl);
  if (!parsed || parsed.hostname !== CONFIG.travel.espn.cdnHost || !parsed.pathname.startsWith('/i/')) {
    return logoUrl;
  }
  const size = CONFIG.travel.espn.crests.pixelSize;
  return `https://${CONFIG.travel.espn.cdnHost}/combiner/i?img=${encodeURIComponent(parsed.pathname)}&w=${size}&h=${size}`;
}

export function isValidWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  return riff === 'RIFF' && webp === 'WEBP';
}

export function isEuropeanLeagueSlug(slug: string): boolean {
  if (EXCLUDED_LEAGUE_SLUGS.has(slug)) return false;
  if (EXTRA_LEAGUE_SLUGS.includes(slug)) return true;
  const prefix = slug.split('.')[0];
  return EUROPEAN_LEAGUE_PREFIXES.has(prefix);
}

function extractSlugFromRef(item: LeagueRefItem): string | null {
  const match = /\/leagues\/([^?]+)/.exec(item.$ref ?? '');
  return match ? match[1] : null;
}

function addIfEuropeanSlug(slugs: Set<string>, item: LeagueRefItem): void {
  const slug = extractSlugFromRef(item);
  if (!slug || !isEuropeanLeagueSlug(slug)) return;
  slugs.add(slug);
}

function addDiscoveredSlugs(slugs: Set<string>, body: Record<string, unknown> | null): void {
  const items = Array.isArray(body?.items) ? (body.items as LeagueRefItem[]) : [];
  for (const item of items) addIfEuropeanSlug(slugs, item);
}

function removeExcludedSlugs(slugs: Set<string>): void {
  for (const slug of EXCLUDED_LEAGUE_SLUGS) slugs.delete(slug);
}

async function fetchJsonRaw(url: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(CONFIG.travel.espn.crests.timeoutMs),
  });
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

async function fetchJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    return await fetchJsonRaw(url);
  } catch {
    return null;
  }
}

async function discoverLeagueSlugs(): Promise<string[]> {
  const slugs = new Set<string>([
    ...CONFIG.travel.espn.crests.europeanLeagueSlugs,
    ...EXTRA_LEAGUE_SLUGS,
  ]);
  const body = await fetchJson(`${CONFIG.travel.espn.coreHost}/v2/sports/soccer/leagues?limit=500`);
  addDiscoveredSlugs(slugs, body);
  removeExcludedSlugs(slugs);
  return [...slugs].sort();
}

function recordCrest(crests: Map<string, string>, rawId: string | undefined, logo: string | undefined): void {
  const id = validTeamId(rawId);
  if (!id || !logo) return;
  crests.set(id, logo);
}

function extractLeagueTeams(body: Record<string, unknown>): LeagueTeamEntry[] {
  const sports = Array.isArray(body.sports) ? (body.sports as Array<Record<string, unknown>>) : [];
  const leagues = Array.isArray(sports[0]?.leagues) ? (sports[0].leagues as Array<Record<string, unknown>>) : [];
  const teams = leagues[0]?.teams;
  return Array.isArray(teams) ? (teams as LeagueTeamEntry[]) : [];
}

async function collectLeagueTeams(slug: string, crests: Map<string, string>): Promise<void> {
  const url = `${CONFIG.travel.espn.host}/apis/site/v2/sports/soccer/${slug}/teams?limit=500`;
  const body = await fetchJson(url);
  if (!body) return;
  for (const entry of extractLeagueTeams(body)) {
    recordCrest(crests, entry.team?.id, entry.team?.logos?.[0]?.href);
  }
}

function collectEventCrests(event: ScoreboardEvent, crests: Map<string, string>): void {
  const comp = event.competitions?.[0];
  const city = comp?.venue?.address?.city?.trim();
  const country = comp?.venue?.address?.country?.trim();
  if (!city || !country || !keepEuropeanCityEvent(country, city)) return;
  for (const competitor of comp?.competitors ?? []) {
    recordCrest(crests, competitor.team?.id, competitor.team?.logo);
  }
}

async function collectScoreboardDay(day: string, crests: Map<string, string>): Promise<void> {
  const compact = day.replace(/-/g, '');
  const url = `${CONFIG.travel.espn.host}/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=${CONFIG.travel.espn.limit}`;
  const body = await fetchJson(url);
  const events = Array.isArray(body?.events) ? (body.events as ScoreboardEvent[]) : [];
  for (const event of events) collectEventCrests(event, crests);
}

async function drainQueue<T>(
  items: T[],
  nextIndex: () => number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  for (let index = nextIndex(); index < items.length; index = nextIndex()) {
    await worker(items[index]);
  }
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const nextIndex = () => cursor++;
  const count = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: count }, () => drainQueue(items, nextIndex, worker)));
}

async function fetchImageBytesRaw(url: string): Promise<Buffer | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': AGENT },
    signal: AbortSignal.timeout(CONFIG.travel.espn.crests.timeoutMs),
  });
  if (!res.ok) return null;
  const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!contentType.startsWith('image/')) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > CONFIG.travel.espn.crests.maxBytes) return null;
  return bytes;
}

async function fetchImageBytes(url: string): Promise<Buffer | null> {
  try {
    return await fetchImageBytesRaw(url);
  } catch {
    return null;
  }
}

function cachedSourceUrl(srcFile: string): string {
  return existsSync(srcFile) ? readFileSync(srcFile, 'utf8').trim() : '';
}

async function downloadPng(id: string, logoUrl: string): Promise<string> {
  const url = crestCombinerUrl(logoUrl);
  const file = join(CACHE, `${id}.png`);
  // Store source URL next to cache so team logo updates invalidate stale PNGs.
  const srcFile = join(CACHE, `${id}.src`);
  if (existsSync(file) && cachedSourceUrl(srcFile) === url) return file;
  const primary = await fetchImageBytes(url);
  const bytes = primary ?? (url !== logoUrl ? await fetchImageBytes(logoUrl) : null);
  if (!bytes) throw new Error(`download failed (${url})`);
  writeFileSync(file, bytes);
  writeFileSync(srcFile, url);
  return file;
}

function webpTool(homebrewPath: string, fallback: string): string {
  return existsSync(homebrewPath) ? homebrewPath : fallback;
}

function isGifFile(path: string): boolean {
  const bytes = readFileSync(path);
  if (bytes.length < 4) return false;
  return String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'GIF8';
}

function assertValidWebpFile(target: string): number {
  const bytes = readFileSync(target);
  if (bytes.length > 0 && isValidWebp(bytes)) return bytes.length;
  rmSync(target, { force: true });
  throw new Error(`invalid webp output: ${target}`);
}

function encodeWebp(source: string, target: string): number {
  // Some ESPN combiner .png URLs return GIF89a bytes.
  if (isGifFile(source)) {
    execFileSync(webpTool(GIF2WEBP_HOMEBREW, 'gif2webp'), ['-quiet', '-q', '80', source, '-o', target]);
    return assertValidWebpFile(target);
  }
  execFileSync(webpTool(CWEBP_HOMEBREW, 'cwebp'), ['-quiet', '-q', '80', '-alpha_q', '90', source, '-o', target]);
  return assertValidWebpFile(target);
}

async function processCrestAttempt(id: string, logoUrl: string, stats: GenStats): Promise<void> {
  const validId = validTeamId(id);
  if (!validId) throw new Error(`invalid teamId: ${id}`);
  const source = await downloadPng(validId, logoUrl);
  const target = join(OUT, `${validId}.webp`);
  stats.rawBytes += statSync(source).size;
  stats.encodedBytes += encodeWebp(source, target);
  stats.written += 1;
}

async function processCrest(id: string, logoUrl: string, stats: GenStats): Promise<void> {
  try {
    await processCrestAttempt(id, logoUrl, stats);
  } catch (error) {
    stats.failed += 1;
    console.log(`${id}: ${(error as Error).message}`);
  }
}

function parseDaysArg(): number {
  const arg = process.argv.find((a) => a.startsWith('--days='));
  if (!arg) return CONFIG.travel.backfillDays;
  const parsed = Number(arg.split('=')[1]);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`Invalid --days value: ${arg}`);
  return Math.floor(parsed);
}

function scoreboardDays(days: number): string[] {
  const start = todayWarsaw();
  return Array.from({ length: days }, (_, offset) => addDaysWarsaw(start, offset));
}

function isMainModule(metaUrl: string): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  return resolve(arg) === resolve(fileURLToPath(metaUrl));
}

async function main(): Promise<void> {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const concurrency = CONFIG.travel.espn.crests.downloadConcurrency;
  const slugs = await discoverLeagueSlugs();
  const crests = new Map<string, string>();
  await runPool(slugs, concurrency, (slug) => collectLeagueTeams(slug, crests));
  const leagueTeamsCount = crests.size;
  const days = scoreboardDays(parseDaysArg());
  await runPool(days, concurrency, (day) => collectScoreboardDay(day, crests));
  const entries = [...crests.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) throw new Error('no ESPN teams discovered');
  const stats: GenStats = { rawBytes: 0, encodedBytes: 0, written: 0, failed: 0 };
  await runPool(entries, concurrency, ([id, logoUrl]) => processCrest(id, logoUrl, stats));
  const avgKb = stats.written > 0 ? (stats.encodedBytes / stats.written / 1024).toFixed(1) : '0.0';
  console.log(`leagues: ${slugs.length}, league teams: ${leagueTeamsCount}, with ${days.length}d scoreboard: ${entries.length}`);
  console.log(`crests: ${entries.length} total, ${stats.written} written, ${stats.failed} failed`);
  console.log(`downloaded: ${(stats.rawBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`bundle: ${(stats.encodedBytes / 1024 / 1024).toFixed(2)} MB (${avgKb} KB each)`);
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
