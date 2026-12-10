import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TravelEventRow } from '../../../travel/reachability';
import { resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { generateSportPages } from './index';

type MockTravelEvent = TravelEventRow & { meta?: string | null };

function stripJsonLdScripts(html: string): string {
  return html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
}

function extractJsonLdBlocks(html: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

function makeBaseData(mode: 'offline' | 'live', events: MockTravelEvent[] = []): LiveSiteData {
  return {
    generatedAt: '2026-12-10T06:00:00Z',
    mode,
    holidaysManifest: null,
    holidaysByOrigin: {},
    travelCities: [],
    travelEvents: events,
    localHighlightsByCity: {},
    localSearchByCity: {},
    fetchWarnings: [],
  };
}

function assertUniquePaths(pages: readonly GeneratedPage[]): void {
  const paths = new Set(pages.map((page) => page.path));
  const files = new Set(pages.map((page) => resolveOutputFilePath(page)));
  assert.equal(paths.size, pages.length);
  assert.equal(files.size, pages.length);
}

function makeMatch(id: string, title: string, league: string, city: string, country: string, iso: string): MockTravelEvent {
  return {
    provider: 'espn',
    external_id: id,
    title,
    lat: 41.38,
    lng: 2.17,
    city,
    country,
    start_ms: Date.parse(`${iso}T18:00:00Z`),
    tag: 'pilka-nozna',
    link: null,
    meta: JSON.stringify({ league, venue: `${city} Arena`, date: iso, time: '18:00' }),
  };
}

function makeRun(
  id: string,
  title: string,
  city: string,
  country: string,
  iso: string,
  distances: string[],
  provider = 'worldsmarathons',
  surface = 'road',
): MockTravelEvent {
  return {
    provider,
    external_id: id,
    title,
    lat: 39.47,
    lng: -0.37,
    city,
    country,
    start_ms: Date.parse(`${iso}T09:00:00Z`),
    tag: 'biegi',
    link: null,
    meta: JSON.stringify({ distances, surface, time: '09:00' }),
  };
}

test('generateSportPages offline builds evergreen matches hub, runs hub, and sport.md only', () => {
  const pages = generateSportPages(makeBaseData('offline'));

  assert.equal(pages.length, 3);
  assertUniquePaths(pages);
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'wydarzenia');
  }

  const matches = pages.find((page) => page.path === '/mecze-wyjazdowe');
  assert.ok(matches?.html);
  assert.ok(matches.html.includes('Premier League'));
  assert.ok(matches.html.includes('La Liga'));
  assert.ok(matches.html.includes('ct=seo_sport&amp;mt=8'));
  assert.ok(extractJsonLdBlocks(matches.html).some((node) => node['@type'] === 'CollectionPage'));

  const runs = pages.find((page) => page.path === '/biegi-w-europie');
  assert.ok(runs?.html);
  assert.ok(runs.html.includes('WorldsMarathons'));
  assert.ok(runs.html.includes('MaratonyPolskie'));
  assert.ok(runs.html.includes('/wydarzenia/biegi'));

  const md = pages.find((page) => page.path === '/sport.md');
  assert.equal(md?.filePath, 'sport.md');
  assert.ok(md?.text?.includes('# Mecze wyjazdowe i biegi w Europie'));
});

test('generateSportPages live builds league/country subpages, respects thresholds and caps, and escapes XSS', () => {
  const events: MockTravelEvent[] = [
    makeMatch('m1', 'FC Barcelona vs <script>xss()</script>', 'Spanish LALIGA', 'Barcelona', 'Spain', '2026-12-15'),
    makeMatch('m2', 'Real Madrid vs Sevilla', 'Spanish LALIGA', 'Madrid', 'Spain', '2026-12-16'),
    makeMatch('m3', 'Atletico vs Valencia', 'Spanish LALIGA', 'Madrid', 'Spain', '2026-12-17'),
    makeMatch('m-past', 'Past Match', 'Spanish LALIGA', 'Madrid', 'Spain', '2026-12-01'),
    makeMatch('m-small-1', 'Ajax vs PSV', 'Dutch Eredivisie', 'Amsterdam', 'Netherlands', '2026-12-18'),
    makeMatch('m-small-2', 'Feyenoord vs AZ', 'Dutch Eredivisie', 'Rotterdam', 'Netherlands', '2026-12-19'),
    makeRun('r1', 'Maraton <img onerror=alert(1)>', 'Valencia', 'Spain', '2026-12-20', ['Marathon', '10K']),
    makeRun('r2', 'Półmaraton Sevilla', 'Sevilla', 'Spain', '2026-12-21', ['Half Marathon']),
    makeRun('r3', 'Bieg w Madrycie', 'Madrid', 'Spain', '2026-12-22', ['5K']),
    makeRun('r-cz-1', 'Prague Run 1', 'Prague', 'Czechia', '2026-12-23', ['10K']),
    makeRun('r-cz-2', 'Prague Run 2', 'Brno', 'Czech Republic', '2026-12-24', ['Half Marathon']),
    makeRun('r-cz-3', 'Prague Run 3', 'Ostrava', 'Czechia', '2026-12-25', ['Marathon']),
    makeRun('r-pl-1', 'Bieg Sylwestrowy', 'Kraków', 'Poland', '2026-12-31', ['10 km'], 'maratonypolskie'),
    makeRun('r-pl-2', 'Bieg Noworoczny', 'Poznań', 'Poland', '2027-01-01', ['5 km'], 'maratonypolskie'),
    makeRun('r-pl-3', 'Półmaraton Zimowy', 'Warszawa', 'Poland', '2027-01-10', ['Half Marathon'], 'maratonypolskie'),
    makeRun('r-small-1', 'Tiny Run', 'Oslo', 'Norway', '2026-12-26', ['10K']),
  ];

  const pages = generateSportPages(makeBaseData('live', events));
  assertUniquePaths(pages);

  const laLiga = pages.find((page) => page.path === '/mecze-wyjazdowe/la-liga');
  assert.ok(laLiga?.html);
  assert.ok(!laLiga.html.includes('<script>xss()</script>'));
  assert.ok(laLiga.html.includes('&lt;script&gt;xss()&lt;/script&gt;'));
  assert.ok(!laLiga.html.includes('Past Match'));
  const laLigaSchemas = extractJsonLdBlocks(laLiga.html);
  assert.equal(laLigaSchemas.filter((node) => node['@type'] === 'SportsEvent').length, 3);

  assert.equal(pages.find((page) => page.path === '/mecze-wyjazdowe/eredivisie'), undefined);

  const spainRuns = pages.find((page) => page.path === '/biegi-w-europie/hiszpania');
  assert.ok(spainRuns?.html);
  assert.ok(spainRuns.html.includes('<h1>Biegi i maratony w Hiszpanii</h1>'));
  assert.ok(spainRuns.html.includes('Maraton, 10 km'));
  assert.ok(spainRuns.html.includes('Półmaraton'));
  assert.ok(!stripJsonLdScripts(spainRuns.html).includes('<img onerror=alert(1)>'));
  assert.ok(stripJsonLdScripts(spainRuns.html).includes('&lt;img onerror=alert(1)&gt;'));
  assert.equal(extractJsonLdBlocks(spainRuns.html).filter((node) => node['@type'] === 'SportsEvent').length, 3);

  const czechRuns = pages.find((page) => page.path === '/biegi-w-europie/czechy');
  assert.ok(czechRuns?.html?.includes('<h1>Biegi i maratony w Czechach</h1>'));

  const polandRuns = pages.find((page) => page.path === '/biegi-w-europie/polska');
  assert.ok(polandRuns?.html?.includes('/wydarzenia/biegi'));

  assert.equal(pages.find((page) => page.path === '/biegi-w-europie/norwegia'), undefined);
});

function makeLeagueBatch(leagueIndex: number): MockTravelEvent[] {
  return [1, 2, 3].map((j) =>
    makeMatch(`lg-${leagueIndex}-${j}`, `Team A vs Team B ${leagueIndex}-${j}`, `Liga Testowa ${leagueIndex}`, 'City', 'Spain', '2026-12-20'),
  );
}

function makeCountryRunBatch(countryIndex: number): MockTravelEvent[] {
  return [1, 2, 3].map((j) =>
    makeRun(`cn-${countryIndex}-${j}`, `Race ${countryIndex}-${j}`, 'City', `KrajTestowy ${countryIndex}`, '2026-12-21', ['10K']),
  );
}

test('generateSportPages caps league subpages at 15 and running country subpages at 25', () => {
  const matchEvents = Array.from({ length: 18 }, (_, idx) => idx + 1).flatMap(makeLeagueBatch);
  const runEvents = Array.from({ length: 28 }, (_, idx) => idx + 1).flatMap(makeCountryRunBatch);
  const pages = generateSportPages(makeBaseData('live', [...matchEvents, ...runEvents]));
  assertUniquePaths(pages);
  const leaguePages = pages.filter((page) => page.section === 'sport-league');
  const countryPages = pages.filter((page) => page.section === 'sport-run-country');
  assert.equal(leaguePages.length, 15);
  assert.equal(countryPages.length, 25);
});

test('generateSportPages counts numeric and title-based marathons and translates Asphalt/Terrain/Urban trail surfaces', () => {
  const events: MockTravelEvent[] = [
    makeRun('wm-1', 'XM Limassol Race', 'Limassol', 'Cyprus', '2026-12-20', ['42.20km', '21.10km', '10km'], 'worldsmarathons', 'Asphalt'),
    makeRun('wm-2', 'Cyprus Ridge Run', 'Paphos', 'Cyprus', '2026-12-21', ['21.10km'], 'worldsmarathons', 'Terrain'),
    makeRun('wm-3', 'Nicosia City Loop', 'Nicosia', 'Cyprus', '2026-12-22', ['10km'], 'worldsmarathons', 'Urban trail'),
    makeRun('mp-1', 'VII Zimowy Półmaraton Myszkowski', 'Myszków', 'Poland', '2026-12-23', [], 'maratonypolskie', ''),
  ];
  const pages = generateSportPages(makeBaseData('live', events));
  const runsHub = pages.find((page) => page.path === '/biegi-w-europie');
  assert.ok(runsHub?.html);
  assert.ok(runsHub.html.includes('<span class="seo-stat-value">3</span><span class="seo-stat-label">Maratony i półmaratony</span>'));
  assert.ok(runsHub.html.includes('42,2 km, 21,1 km, 10 km'));
  assert.ok(runsHub.html.includes('Asfalt'));
  assert.ok(runsHub.html.includes('Teren'));
  assert.ok(runsHub.html.includes('Trail miejski'));
  assert.ok(!runsHub.html.includes('>Asphalt<'));
  assert.ok(!runsHub.html.includes('>Terrain<'));
  assert.ok(!runsHub.html.includes('>Urban trail<'));

  const cyprus = pages.find((page) => page.path === '/biegi-w-europie/cypr');
  assert.ok(cyprus?.html);
  assert.ok(cyprus.html.includes('Trail miejski'));
  assert.ok(!cyprus.html.includes('>Asphalt<'));
  assert.ok(!cyprus.html.includes('>Terrain<'));
  assert.ok(!cyprus.html.includes('>Urban trail<'));
});
