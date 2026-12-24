import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { HolidaySourceHost } from '../../../config/holidayProviders';
import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import {
  HOLIDAY_AIRPORTS,
  type HolidayOfferWire,
  type HolidayV2SeoSummary,
} from '../../../config/holidays';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../../../config/holidaySignals';
import { canonicalPath, resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { createDefaultBuildDeps } from '../../infra/defaultDeps';
import { buildSite } from '../../usecases/buildSite';
import { formatArbitrageBadgeHtml, renderOffersSectionHtml } from './components';
import {
  buildWakacjeDataset,
  isUsableOffer,
  MAX_AIRPORT_COUNTRY_PAGES,
  MAX_REGION_PAGES,
  safeOfferLaunchUrl,
} from './data';
import {
  countryInPhrase,
  countryToPhrase,
  formatAirportCountFromPl,
  formatAvailableOffersPl,
  formatCountryCountInPl,
  formatCountryCountToPl,
  formatOfferCountPl,
  WAKACJE_AIRPORTS,
  WAKACJE_THEMES,
} from './grammar';
import { generateWakacjePages } from './index';

const FIXED_GENERATED_AT = '2026-06-01T06:00:00.000Z';
const FIXED_UPDATED_MS = Date.parse('2026-06-01T05:15:00.000Z');

function makeBaseSiteData(mode: 'live' | 'offline'): LiveSiteData {
  return {
    generatedAt: FIXED_GENERATED_AT,
    mode,
    holidaysManifest: null,
    holidaysByOrigin: {},
    travelCities: [],
    travelEvents: [],
    localHighlightsByCity: {},
    localSearchByCity: {},
    fetchWarnings: [],
  };
}

function makeOffer(overrides: Partial<HolidayOfferWire> & { id: string }): HolidayOfferWire {
  return {
    h: 'Sunrise Royal Makadi',
    c: 'Egipt',
    r: 'Hurghada',
    o: 'Coral Travel',
    s: 5,
    rt: 4.7,
    rc: 420,
    or: 'WAW',
    d: '2026-06-10',
    n: 7,
    b: 'all_inclusive',
    bd: 'All Inclusive',
    z: 2499,
    im: 'https://i.wakacje.pl/hotels/sunrise-makadi.jpg',
    u: 'https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-royal-makadi-123456.html',
    sh: 'wakacje.pl',
    sc: 86,
    ...overrides,
  };
}

function extractJsonLdBlocks(html: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const regex = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let match = regex.exec(html);
  while (match !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
    match = regex.exec(html);
  }
  return blocks;
}

function extractInternalWakacjeHrefs(html: string): string[] {
  const hrefs: string[] = [];
  const regex = /href="(\/wakacje[^"]*)"/g;
  let match = regex.exec(html);
  while (match !== null) {
    hrefs.push(match[1]);
    match = regex.exec(html);
  }
  return hrefs;
}

function extractOutboundAnchors(html: string): Array<{ href: string; tag: string }> {
  const anchors: Array<{ href: string; tag: string }> = [];
  const regex =
    /<a\s+([^>]*href="(https:\/\/(?:www\.)?(?:fly|dreamtours|r|wakacje|urlop|tui)\.pl[^"]*)"[^>]*)>/g;
  let match = regex.exec(html);
  while (match !== null) {
    anchors.push({ href: match[2], tag: match[1] });
    match = regex.exec(html);
  }
  return anchors;
}

function extractMainContent(html: string): string {
  const match = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html);
  return match ? match[1] : html;
}

function extractAnswerBoxText(html: string): string {
  const match = /<div class="seo-answer"><p>([\s\S]*?)<\/p>/.exec(html);
  return match ? match[1] : '';
}

function assertPageInternalLinksValid(page: GeneratedPage, validPaths: ReadonlySet<string>): void {
  if (!page.html) return;
  const hrefs = extractInternalWakacjeHrefs(page.html);
  hrefs.forEach((href) => {
    assert.ok(validPaths.has(canonicalPath(href)), `Broken internal link ${href} on page ${page.path}`);
  });
}

function assertAllInternalWakacjeLinksValid(pages: readonly GeneratedPage[]): void {
  const validPaths = new Set(pages.map((page) => canonicalPath(page.path)));
  pages.forEach((page) => assertPageInternalLinksValid(page, validPaths));
}

function assertHtmlPageSchemaAndCta(page: GeneratedPage): void {
  if (!page.html) return;
  assert.ok(page.html.includes('ct=seo_wakacje'), `Missing seo_wakacje campaign on ${page.path}`);
  const answerText = extractAnswerBoxText(page.html);
  const words = answerText.trim().split(/\s+/).filter(Boolean).length;
  assert.ok(words >= 28 && words <= 75, `Answer box word count out of range (${words}) on ${page.path}`);
  const blocks = extractJsonLdBlocks(page.html);
  assert.ok(blocks.length >= 3, `Expected JSON-LD blocks on ${page.path}`);
  const types = new Set(blocks.map((b) => b['@type']));
  assert.ok(types.has('CollectionPage'), `Missing CollectionPage on ${page.path}`);
  assert.ok(types.has('BreadcrumbList'), `Missing BreadcrumbList on ${page.path}`);
  assert.ok(types.has('FAQPage'), `Missing FAQPage on ${page.path}`);
}

function assertUniqueFlatOutputPaths(pages: readonly GeneratedPage[]): void {
  const seenFiles = new Set<string>();
  const seenPaths = new Set<string>();
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'wakacje');
    assert.equal(page.path, canonicalPath(page.path), `Non-canonical path: ${page.path}`);
    assert.ok(!page.path.endsWith('/'), `Trailing slash found on ${page.path}`);
    const filePath = resolveOutputFilePath(page);
    assert.ok(!seenFiles.has(filePath), `Duplicate output file path: ${filePath}`);
    assert.ok(!seenPaths.has(page.path), `Duplicate page path: ${page.path}`);
    seenFiles.add(filePath);
    seenPaths.add(page.path);
  }
}

function buildRealisticLiveSiteData(): LiveSiteData {
  const wawOffers: HolidayOfferWire[] = [
    makeOffer({
      id: 'egy-waw-1',
      h: 'Sunrise Royal Makadi',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-06-08',
      z: 1899,
      dp: 24,
      pp: 2499,
      ds: 'hist',
      fl: HOLIDAY_SIGNAL_HIST_DROP | HOLIDAY_SIGNAL_LOWEST_30D,
      tg: TG_FAMILY | TG_ULTRA_OR_24H_ALL_INCLUSIVE,
      bd: 'Ultra All Inclusive 24h',
      sc: 95,
    }),
    makeOffer({
      id: 'egy-waw-2',
      h: 'Pickalbatros Jungle Aqua Park',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-06-12',
      z: 2299,
      tg: TG_FAMILY,
      sc: 91,
    }),
    makeOffer({
      id: 'egy-waw-3',
      h: 'Jaz Makadina Resort',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-07-04',
      z: 2599,
      oc: 3,
      mp: 2999,
      sc: 89,
    }),
    makeOffer({
      id: 'egy-waw-4',
      h: 'Titanic Beach Spa',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-07-15',
      z: 2150,
      b: 'hb',
      bd: 'Dwa posiłki',
      sc: 84,
    }),
    makeOffer({
      id: 'egy-waw-5',
      h: 'Rixos Sharm El Sheikh',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-08-03',
      z: 3499,
      sh: 'tui.pl',
      o: 'TUI',
      u: 'https://www.tui.pl/wypoczynek/egipt/hurghada/rixos-sharm/OfferCodeWS/WAWHRG202608030007AA',
      im: 'https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/rixos.jpg?dstw=360&dsth=270&type=1&quality=80',
      sc: 93,
    }),
    makeOffer({
      id: 'dom-waw-1',
      h: 'Iberostar Selection Bavaro',
      c: 'Dominikana',
      r: 'Punta Cana',
      or: 'WAW',
      d: '2026-11-12',
      n: 10,
      z: 5999,
      tg: TG_EXOTIC | TG_FAMILY,
      sc: 90,
    }),
    makeOffer({
      id: 'dom-waw-2',
      h: 'Majestic Elegance Punta Cana',
      c: 'Dominikana',
      r: 'Punta Cana',
      or: 'WAW',
      d: '2026-11-20',
      n: 10,
      z: 6299,
      sc: 87,
    }),
    makeOffer({
      id: 'ita-waw-1',
      h: 'Klasyczne Włochy Objazd',
      c: 'Włochy',
      r: 'Toskania i Rzym',
      or: 'WAW',
      d: '2026-09-10',
      n: 7,
      b: 'prog',
      bd: 'Zgodnie z programem',
      s: 3,
      z: 2799,
      tg: TG_ROUND_TRIP,
      sc: 85,
    }),
    makeOffer({
      id: 'ita-waw-2',
      h: 'Sycylia w Pigułce',
      c: 'Włochy',
      r: 'Sycylia',
      or: 'WAW',
      d: '2026-09-18',
      n: 7,
      b: 'hb',
      bd: 'Dwa posiłki',
      s: 4,
      z: 2999,
      tg: TG_ROUND_TRIP,
      sc: 83,
    }),
    makeOffer({
      id: 'mar-curated-1',
      h: 'Agadir Beach Club',
      c: 'Maroko',
      r: 'Agadir',
      or: 'WAW',
      d: '2026-07-02',
      z: 2399,
      sc: 82,
    }),
    makeOffer({
      id: 'jor-single-1',
      h: 'Aqaba Bay Hotel',
      c: 'Jordania',
      r: 'Akaba',
      or: 'WAW',
      d: '2026-10-10',
      z: 3199,
      sc: 78,
    }),
    makeOffer({
      id: 'reserved-collision',
      h: 'Fake Reserved Country',
      c: 'Okazje',
      r: 'Test',
      or: 'WAW',
      d: '2026-07-10',
      z: 1999,
      sc: 70,
    }),
  ];

  const szzOffers: HolidayOfferWire[] = [
    makeOffer({
      id: 'tur-szz-1',
      h: 'Delphin Imperial Lara',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-06-05',
      z: 2450,
      fl: HOLIDAY_SIGNAL_LOWEST_30D,
      sc: 92,
    }),
    makeOffer({
      id: 'tur-szz-2',
      h: 'Hotel <script>alert("xss")</script> & More',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      o: 'Evil <!-- Op -->',
      or: 'SZZ',
      d: '2026-06-25',
      z: 2199,
      sc: 88,
    }),
    makeOffer({
      id: 'tur-szz-3',
      h: 'Lara Barut Collection',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-07-01',
      z: 2890,
      sc: 86,
    }),
    makeOffer({
      id: 'tur-szz-bad-js',
      h: 'Blocked Javascript URL Hotel',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-06-28',
      z: 1499,
      u: 'javascript:alert(1)',
      sc: 99,
    }),
    makeOffer({
      id: 'tur-szz-bad-host',
      h: 'Blocked Foreign Host Hotel',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-07-02',
      z: 1599,
      u: 'https://evil.example/oferty/turcja/bad-123.html',
      sc: 98,
    }),
    makeOffer({
      id: 'tur-szz-4',
      h: 'Adalya Elite Lara',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-07-08',
      z: 2650,
      sc: 85,
    }),
    makeOffer({
      id: 'tur-szz-5',
      h: 'Limak Lara Deluxe',
      c: 'Turcja',
      r: 'Riwiera Turecka',
      or: 'SZZ',
      d: '2026-07-12',
      z: 2740,
      sc: 84,
    }),
  ];

  const berOffers: HolidayOfferWire[] = [
    makeOffer({
      id: 'cyp-ber-1',
      h: 'Olympic Lagoon Paphos',
      c: 'Cypr',
      r: 'Pafos',
      or: 'BER',
      d: '2026-06-14',
      z: 2690,
      sc: 90,
    }),
    makeOffer({
      id: 'cyp-ber-2',
      h: 'Constantinou Bros Athena',
      c: 'Cypr',
      r: 'Pafos',
      or: 'BER',
      d: '2026-06-22',
      z: 2590,
      sc: 87,
    }),
  ];

  const allOverlap: HolidayOfferWire[] = [
    makeOffer({
      id: 'egy-waw-1',
      h: 'Sunrise Royal Makadi',
      c: 'Egipt',
      r: 'Hurghada',
      or: 'WAW',
      d: '2026-06-08',
      z: 1899,
      sc: 60,
    }),
  ];

  const data = makeBaseSiteData('live');
  data.holidaysByOrigin = {
    ALL: { v: 1, origin: 'ALL', gen: 'gen1', updatedAt: FIXED_UPDATED_MS, offers: allOverlap },
    WAW: { v: 1, origin: 'WAW', gen: 'gen1', updatedAt: FIXED_UPDATED_MS, offers: wawOffers },
    SZZ: { v: 1, origin: 'SZZ', gen: 'gen1', updatedAt: FIXED_UPDATED_MS, offers: szzOffers },
    BER: { v: 1, origin: 'BER', gen: 'gen1', updatedAt: FIXED_UPDATED_MS, offers: berOffers },
  };
  return data;
}

test('offline mode generates complete curated hierarchy with zero broken links', () => {
  const pages = generateWakacjePages(makeBaseSiteData('offline'));
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);

  const expectedCount = 1 + WAKACJE_THEMES.length + HOLIDAY_AIRPORTS.length + 12 + 1;
  assert.equal(pages.length, expectedCount);

  const byPath = new Map(pages.map((page) => [page.path, page]));
  assert.ok(byPath.has('/wakacje'));
  assert.ok(byPath.has('/wakacje.md'));
  for (const theme of WAKACJE_THEMES) {
    assert.ok(byPath.has(`/wakacje/${theme.slug}`), `Missing theme page /wakacje/${theme.slug}`);
  }
  for (const airport of WAKACJE_AIRPORTS) {
    assert.ok(byPath.has(`/wakacje/${airport.slug}`), `Missing airport page /wakacje/${airport.slug}`);
  }
  for (const slug of [
    'egipt',
    'turcja',
    'grecja',
    'hiszpania',
    'tunezja',
    'bulgaria',
    'cypr',
    'wlochy',
    'portugalia',
    'chorwacja',
    'malta',
    'maroko',
  ]) {
    assert.ok(byPath.has(`/wakacje/${slug}`), `Missing curated country page /wakacje/${slug}`);
  }

  const szzMain = extractMainContent(byPath.get('/wakacje/z-szczecina')?.html ?? '');
  assert.match(szzMain, /<h1>Wakacje ze Szczecina<\/h1>/);
  assert.match(szzMain, /href="\/tanie-loty-z-szczecina"/);

  const berMain = extractMainContent(byPath.get('/wakacje/z-berlina')?.html ?? '');
  assert.match(berMain, /<h1>Wakacje z Berlina<\/h1>/);
  assert.ok(!berMain.includes('/tanie-loty-z-'), 'BER main content must not link to non-existent flight airport page');

  const prgMain = extractMainContent(byPath.get('/wakacje/z-pragi')?.html ?? '');
  assert.ok(!prgMain.includes('/tanie-loty-z-'), 'PRG main content must not link to non-existent flight airport page');

  const iegMain = extractMainContent(byPath.get('/wakacje/z-zielonej-gory')?.html ?? '');
  assert.ok(!iegMain.includes('/tanie-loty-z-'), 'IEG main content must not link to non-existent flight airport page');

  for (const flightAirport of FLIGHT_AIRPORT_LINKS) {
    const match = WAKACJE_AIRPORTS.find((a) => a.code === flightAirport.iata);
    assert.ok(match, `Missing wakacje airport for flight IATA ${flightAirport.iata}`);
    const pageMain = extractMainContent(byPath.get(`/wakacje/${match.slug}`)?.html ?? '');
    assert.ok(
      pageMain.includes(`href="/${flightAirport.slug}"`),
      `Airport ${match.code} main content should cross-link to /${flightAirport.slug}`,
    );
  }

  const cyprHtml = byPath.get('/wakacje/cypr')?.html ?? '';
  assert.match(cyprHtml, /<h1>Wakacje na Cyprze<\/h1>/);

  const wlochyHtml = byPath.get('/wakacje/wlochy')?.html ?? '';
  assert.match(wlochyHtml, /<h1>Wakacje we Włoszech<\/h1>/);

  const feedItems = pages.filter((p) => p.feedItem !== undefined);
  assert.equal(feedItems.length, 0);

  const mdPage = byPath.get('/wakacje.md');
  assert.equal(mdPage?.filePath, 'wakacje.md');
  assert.equal(mdPage?.html, undefined);
  assert.ok((mdPage?.text ?? '').includes('17 lotnisk wylotu'));
  assert.ok((mdPage?.text ?? '').includes('https://panperyskop.app/wakacje/z-szczecina'));

  pages.forEach(assertHtmlPageSchemaAndCta);
});

test('live mode deduplicates offers, applies all 6 themes, validates URLs, escapes XSS, and builds region/route pages', () => {
  const pages = generateWakacjePages(buildRealisticLiveSiteData());
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);

  const byPath = new Map(pages.map((page) => [page.path, page]));

  assert.ok(byPath.has('/wakacje/egipt'));
  assert.ok(byPath.has('/wakacje/turcja'));
  assert.ok(byPath.has('/wakacje/dominikana'));
  assert.ok(byPath.has('/wakacje/wlochy'));
  assert.ok(byPath.has('/wakacje/cypr'));
  assert.ok(byPath.has('/wakacje/maroko'), 'Curated country with 1 offer must publish');
  assert.ok(!byPath.has('/wakacje/jordania'), 'Non-curated country with 1 offer must not publish');

  assert.ok(byPath.has('/wakacje/egipt/hurghada'), 'Region with 5 offers must publish');
  assert.ok(byPath.has('/wakacje/turcja/riwiera-turecka'), 'Region with 5 offers must publish');
  assert.ok(!byPath.has('/wakacje/cypr/pafos'), 'Region with < 5 offers must not publish');

  assert.ok(byPath.has('/wakacje/z-warszawy/egipt'), 'Route WAW->Egipt with 5 offers must publish');
  assert.ok(byPath.has('/wakacje/z-szczecina/turcja'), 'Route SZZ->Turcja with 5 offers must publish');
  assert.ok(!byPath.has('/wakacje/z-berlina/cypr'), 'Route BER->Cypr with < 5 offers must not publish');

  const hubHtml = byPath.get('/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('1\u00a0899\u00a0zł'), 'Hub should show cheapest PLN price');
  assert.ok(hubHtml.includes('-24%'), 'Hub should highlight verified discount percent');
  assert.ok(hubHtml.includes('All Inclusive 24h'), 'Hub should label Ultra/24h All Inclusive');

  const lastMinuteHtml = byPath.get('/wakacje/last-minute')?.html ?? '';
  assert.ok(lastMinuteHtml.includes('Sunrise Royal Makadi'), 'Last minute includes departure in 7 days');
  assert.ok(lastMinuteHtml.includes('Delphin Imperial Lara'), 'Last minute includes departure in 4 days');
  assert.ok(lastMinuteHtml.includes('Olympic Lagoon Paphos'), 'Last minute includes departure in 13 days');
  assert.ok(!lastMinuteHtml.includes('Iberostar Selection Bavaro'), 'Last minute excludes departure > 14 days');

  const exoticHtml = byPath.get('/wakacje/egzotyka')?.html ?? '';
  assert.ok(exoticHtml.includes('Iberostar Selection Bavaro'));
  assert.ok(!exoticHtml.includes('Sunrise Royal Makadi'));

  const roundTripHtml = byPath.get('/wakacje/objazdowe')?.html ?? '';
  assert.ok(roundTripHtml.includes('Klasyczne Włochy Objazd'));
  assert.ok(!roundTripHtml.includes('Sunrise Royal Makadi'));

  const familyHtml = byPath.get('/wakacje/dla-rodzin')?.html ?? '';
  assert.ok(familyHtml.includes('Pickalbatros Jungle Aqua Park'));
  assert.ok(!familyHtml.includes('Klasyczne Włochy Objazd'));

  const dealsHtml = byPath.get('/wakacje/okazje')?.html ?? '';
  assert.ok(dealsHtml.includes('Sunrise Royal Makadi'));
  assert.ok(dealsHtml.includes('Jaz Makadina Resort'), 'Deals includes multi-operator arbitrage');
  assert.ok(dealsHtml.includes('Delphin Imperial Lara'), 'Deals includes lowest_30d signal');

  const turcjaHtml = byPath.get('/wakacje/turcja')?.html ?? '';
  assert.ok(!turcjaHtml.includes('<script>alert("xss")</script>'), 'XSS payload must be escaped');
  assert.ok(turcjaHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(!turcjaHtml.includes('href="javascript:alert(1)"'), 'Unsafe javascript: URL must never become anchor');
  assert.ok(!turcjaHtml.includes('href="https://evil.example'), 'Disallowed host must never become anchor');

  const outbound = extractOutboundAnchors(hubHtml);
  assert.ok(outbound.length > 0, 'Hub should render validated outbound offer anchors');
  for (const anchor of outbound) {
    assert.ok(
      anchor.tag.includes('rel="nofollow sponsored noopener noreferrer"'),
      `Missing sponsored nofollow rel on ${anchor.href}`,
    );
  }
  const wakacjeAnchor = outbound.find((a) => a.href.startsWith('https://www.wakacje.pl/'));
  assert.ok(wakacjeAnchor?.href.includes('?od-'), 'Wakacje.pl outbound URL should carry deep-link query');

  const tuiAnchor = outbound.find((a) => a.href.startsWith('https://www.tui.pl/'));
  assert.ok(tuiAnchor?.href.includes('/OfferCodeWS/'), 'TUI outbound URL should preserve OfferCodeWS');

  const hubSchemas = extractJsonLdBlocks(hubHtml);
  const agg = hubSchemas.find((node) => node['@type'] === 'AggregateOffer');
  const trip = hubSchemas.find((node) => node['@type'] === 'TouristTrip');
  assert.ok(agg, 'Live hub must include AggregateOffer JSON-LD');
  assert.equal(agg.lowPrice, 1899);
  assert.equal(agg.priceCurrency, 'PLN');
  assert.ok(trip, 'Live hub must include TouristTrip JSON-LD');

  const feedItems = pages.filter((p) => p.feedItem !== undefined);
  assert.ok(feedItems.length > 0 && feedItems.length <= 15, `Unexpected feed item count: ${feedItems.length}`);
  pages.forEach(assertHtmlPageSchemaAndCta);
});

test('safeOfferLaunchUrl rejects disallowed hosts and query injection while decorating wakacje.pl and dreamtours.pl URLs', () => {
  const validWakacje = makeOffer({ id: 'ok-1', or: 'SZZ', d: '2026-07-05', n: 7, b: 'all_inclusive' });
  assert.equal(
    safeOfferLaunchUrl(validWakacje),
    'https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-royal-makadi-123456.html?od-2026-07-05,7-dni,all-inclusive,ze-szczecina',
  );

  const validDreamtours = makeOffer({
    id: 'dt-ok-1',
    sh: 'dreamtours.pl',
    or: 'RZE',
    d: '2027-01-24',
    n: 7,
    b: 'all_inclusive',
    u: 'https://dreamtours.pl/egipt,sharm-el-sheikh,sharm-el-sheikh,rixos-sharm-el-sheikh,185342',
  });
  assert.equal(
    safeOfferLaunchUrl(validDreamtours),
    'https://dreamtours.pl/egipt,sharm-el-sheikh,sharm-el-sheikh,rixos-sharm-el-sheikh,185342?dateF=2027-01-24&dateT=2027-01-31&durF=7&durT=7&dep=RZE&board=AI&adl=2&drawer=true',
  );

  const validDreamtoursMerlinx = makeOffer({
    id: 'dt-ok-2',
    sh: 'dreamtours.pl',
    or: 'WAW',
    d: '2026-12-29',
    n: 7,
    b: 'hb',
    u: 'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m',
  });
  assert.equal(
    safeOfferLaunchUrl(validDreamtoursMerlinx),
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2026-12-29&dateT=2027-01-05&durF=7&durT=7&dep=WAW&board=HB&adl=2&drawer=true',
  );

  const dreamtoursWithExistingQuery = makeOffer({
    id: 'dt-ok-3',
    sh: 'dreamtours.pl',
    or: 'POZ',
    d: '2027-07-08',
    n: 10,
    b: 'bb',
    u: 'https://dreamtours.pl/malta,st-julians,the-district,648529?departureAirports=POZ&dateF=2027-07-08',
  });
  assert.equal(
    safeOfferLaunchUrl(dreamtoursWithExistingQuery),
    'https://dreamtours.pl/malta,st-julians,the-district,648529?dateF=2027-07-08&dateT=2027-07-18&durF=10&durT=10&dep=POZ&board=BB&adl=2&drawer=true',
  );

  const brokenDreamtours = makeOffer({
    id: 'dt-bad-1',
    sh: 'dreamtours.pl',
    u: 'https://dreamtours.pl/wakacje/turcja/dream-lara-beach/offer-99',
  });
  assert.equal(safeOfferLaunchUrl(brokenDreamtours), null);

  const legacyDreamtoursGiata = makeOffer({
    id: 'dt:giata_185342-RZE-20270124-7-all_inclusive-TOPT',
    sh: 'dreamtours.pl',
    or: 'RZE',
    d: '2027-01-24',
    n: 7,
    b: 'all_inclusive',
    u: 'https://dreamtours.pl/wakacje/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh/185342',
  });
  assert.equal(isUsableOffer(legacyDreamtoursGiata), true);
  assert.equal(
    safeOfferLaunchUrl(legacyDreamtoursGiata),
    'https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342?dateF=2027-01-24&dateT=2027-01-31&durF=7&durT=7&dep=RZE&board=AI&adl=2&drawer=true',
  );

  const legacyDreamtoursMerlinx = makeOffer({
    id: 'dt:merlinx_33-WAW-20261229-7-hb-TOPT',
    sh: 'dreamtours.pl',
    or: 'WAW',
    d: '2026-12-29',
    n: 7,
    b: 'hb',
    u: 'https://dreamtours.pl/wakacje/egipt,hurghada,sunrise-holidays-resort/33',
  });
  assert.equal(isUsableOffer(legacyDreamtoursMerlinx), true);
  assert.equal(
    safeOfferLaunchUrl(legacyDreamtoursMerlinx),
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2026-12-29&dateT=2027-01-05&durF=7&durT=7&dep=WAW&board=HB&adl=2&drawer=true',
  );

  const legacyDreamtoursUnprefixed = makeOffer({
    id: 'dt:33-WAW-20261229-7-hb-TOPT',
    sh: 'dreamtours.pl',
    or: 'WAW',
    d: '2026-12-29',
    n: 7,
    b: 'hb',
    u: 'https://dreamtours.pl/wakacje/egipt,hurghada,sunrise-holidays-resort/33?departureAirports=WAW&dateF=2026-12-29',
  });
  assert.equal(isUsableOffer(legacyDreamtoursUnprefixed), true);
  assert.equal(
    safeOfferLaunchUrl(legacyDreamtoursUnprefixed),
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2026-12-29&dateT=2027-01-05&durF=7&durT=7&dep=WAW&board=HB&adl=2&drawer=true',
  );

  const legacyDreamtoursInjected = makeOffer({
    id: 'dt:giata_185342-RZE-20270124-7-all_inclusive-TOPT',
    sh: 'dreamtours.pl',
    u: 'https://dreamtours.pl/wakacje/egipt,sharm-el-sheikh/185342?evil=1',
  });
  assert.equal(isUsableOffer(legacyDreamtoursInjected), false);
  assert.equal(safeOfferLaunchUrl(legacyDreamtoursInjected), null);

  const validRainbow = makeOffer({
    id: 'rpl:2002',
    sh: 'r.pl',
    or: 'POZ',
    d: '2026-06-11',
    n: 7,
    b: 'all_inclusive',
    u: 'https://r.pl/grecja-kreta/rainbow-grecja-club',
  });
  assert.equal(
    safeOfferLaunchUrl(validRainbow),
    'https://r.pl/grecja-kreta/rainbow-grecja-club?data=2026-06-11&dlugoscPobytu=8&iataWyjazdu=POZ&wyzywienie=all-inclusive&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01',
  );

  const validRainbowProg = makeOffer({
    id: 'rpl:2003',
    sh: 'r.pl',
    or: 'WAW',
    d: '2026-07-01',
    n: 10,
    b: 'prog',
    u: 'https://r.pl/grecja-objazd/klasyczna-kreta?unikalnyKluczOferty=EXPIRED_TOKEN',
  });
  assert.equal(
    safeOfferLaunchUrl(validRainbowProg),
    'https://r.pl/grecja-objazd/klasyczna-kreta?data=2026-07-01&dlugoscPobytu=11&iataWyjazdu=WAW&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01',
  );

  const injectedWakacje = makeOffer({
    id: 'bad-1',
    u: 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-1.html?evil=1',
  });
  assert.equal(safeOfferLaunchUrl(injectedWakacje), null);

  const wrongHost = makeOffer({
    id: 'bad-2',
    u: 'https://www.tui.pl/wypoczynek/egipt/hurghada/hotel/OfferCodeWS/WAWHRG202608030007AA',
    sh: 'wakacje.pl',
  });
  assert.equal(safeOfferLaunchUrl(wrongHost), null);
});

function buildCapStressOffersForCountry(countryIdx: number): HolidayOfferWire[] {
  const countryName = `KrajTestowy${countryIdx + 1}`;
  const airports = WAKACJE_AIRPORTS.slice(0, 10);
  return airports.flatMap((airport, airportIdx) =>
    Array.from({ length: 5 }, (_, regionIdx) => {
      const seq = countryIdx * 50 + airportIdx * 5 + regionIdx + 1;
      return makeOffer({
        id: `cap-${seq}`,
        h: `Hotel ${seq}`,
        c: countryName,
        r: `Region${countryIdx + 1}-${regionIdx + 1}`,
        or: airport.code,
        z: 2000 + (seq % 500),
      });
    }),
  );
}

test('hard caps limit region pages to 50 and airport x country pages to 120', () => {
  const data = makeBaseSiteData('live');
  const offers = Array.from({ length: 16 }, (_, countryIdx) => buildCapStressOffersForCountry(countryIdx)).flat();

  data.holidaysByOrigin = {
    ALL: { v: 1, origin: 'ALL', gen: 'capgen', updatedAt: FIXED_UPDATED_MS, offers },
  };

  const pages = generateWakacjePages(data);
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);

  const regionPages = pages.filter((p) => p.section === 'wakacje-region');
  const routePages = pages.filter((p) => p.section === 'wakacje-route');
  const feedPages = pages.filter((p) => p.feedItem !== undefined);

  assert.equal(regionPages.length, MAX_REGION_PAGES);
  assert.equal(routePages.length, MAX_AIRPORT_COUNTRY_PAGES);
  assert.ok(feedPages.length <= 15);
});

test('FAQ factual accuracy and Polish declensions for cheapest country, non-AI countries, and live European countries', () => {
  assert.equal(formatOfferCountPl(13461), '13\u00a0461 ofert');
  assert.equal(formatCountryCountInPl(1), 'w 1 kraju');
  assert.equal(formatCountryCountInPl(53), 'w 53 krajach');
  assert.equal(formatCountryCountToPl(1), 'do 1 kraju');
  assert.equal(formatCountryCountToPl(3), 'do 3 krajów');
  assert.equal(formatCountryCountToPl(32), 'do 32 krajów');
  assert.equal(formatAirportCountFromPl(1), 'z 1 lotniska');
  assert.equal(formatAirportCountFromPl(4), 'z 4 lotnisk');
  assert.equal(formatAvailableOffersPl(1), 'dostępna jest 1 oferta');
  assert.equal(formatAvailableOffersPl(2), 'dostępne są 2 oferty');
  assert.equal(formatAvailableOffersPl(5), 'dostępnych jest 5 ofert');

  const liveCountries = [
    ['Bośnia i Hercegowina', 'w Bośni i Hercegowinie', 'do Bośni i Hercegowiny'],
    ['Chiny', 'w Chinach', 'do Chin'],
    ['Czechy', 'w Czechach', 'do Czech'],
    ['Estonia', 'w Estonii', 'do Estonii'],
    ['Holandia', 'w Holandii', 'do Holandii'],
    ['Irlandia', 'w Irlandii', 'do Irlandii'],
    ['Kosowo', 'w Kosowie', 'do Kosowa'],
    ['Litwa', 'na Litwie', 'na Litwę'],
    ['Rumunia', 'w Rumunii', 'do Rumunii'],
    ['Węgry', 'na Węgrzech', 'na Węgry'],
    ['Wielka Brytania', 'w Wielkiej Brytanii', 'do Wielkiej Brytanii'],
  ] as const;
  for (const [name, expectedIn, expectedTo] of liveCountries) {
    assert.equal(countryInPhrase(name), expectedIn);
    assert.equal(countryToPhrase(name), expectedTo);
  }

  const data = makeBaseSiteData('live');
  data.holidaysByOrigin = {
    WAW: {
      v: 1,
      origin: 'WAW',
      gen: 'g-faq',
      updatedAt: FIXED_UPDATED_MS,
      offers: [
        makeOffer({ id: 'tr-1', h: 'Hotel A', c: 'Turcja', r: 'Alanya', b: 'hb', z: 2400 }),
        makeOffer({ id: 'tr-2', h: 'Hotel B', c: 'Turcja', r: 'Alanya', b: 'hb', z: 2500 }),
        makeOffer({ id: 'tr-3', h: 'Hotel C', c: 'Turcja', r: 'Alanya', b: 'hb', z: 2600 }),
        makeOffer({ id: 'tr-4', h: 'Hotel D', c: 'Turcja', r: 'Alanya', b: 'hb', z: 2700 }),
        makeOffer({ id: 'uk-1', h: 'London Stay', c: 'Wielka Brytania', r: 'Londyn', b: 'bb', z: 990 }),
        makeOffer({ id: 'uk-2', h: 'Edinburgh Inn', c: 'Wielka Brytania', r: 'Edynburg', b: 'ro', z: 1190 }),
      ],
    },
  };

  const pages = generateWakacjePages(data);
  const byPath = new Map(pages.map((p) => [p.path, p]));

  const hubHtml = byPath.get('/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('od 990\u00a0zł za osobę (kierunek: Wielka Brytania)'), 'Hub FAQ must pick true cheapest country');
  assert.ok(!hubHtml.includes('a pakiety All Inclusive od'), 'Hub FAQ must omit AI claim when no AI offers exist');
  assert.ok(hubHtml.includes('w 2 krajach'), 'Hub must use locative case for countries');

  const ukHtml = byPath.get('/wakacje/wielka-brytania')?.html ?? '';
  assert.match(ukHtml, /<h1>Wakacje w Wielkiej Brytanii<\/h1>/);
  assert.ok(ukHtml.includes('do Wielkiej Brytanii'));
  assert.ok(ukHtml.includes('z 1 lotniska'), 'Country page must use genitive z 1 lotniska');
  assert.ok(!ukHtml.includes('Opcja All Inclusive kosztuje od'), 'Non-AI country must not claim AI price');

  const wawHtml = byPath.get('/wakacje/z-warszawy')?.html ?? '';
  assert.ok(wawHtml.includes('do 2 krajów'), 'Airport page must use genitive do 2 krajów');
});

test('integrates cleanly with buildSite to emit flat HTML, wakacje.md, sitemap-wakacje.xml, and Atom feed', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'panperyskop-wakacje-build-'));
  try {
    const report = await buildSite(
      {
        outDir,
        data: buildRealisticLiveSiteData(),
        generators: [generateWakacjePages],
      },
      createDefaultBuildDeps(),
    );
    assert.ok(report.pagesByGroup.wakacje > 25);
    assert.ok(existsSync(join(outDir, 'wakacje.html')));
    assert.ok(existsSync(join(outDir, 'wakacje.md')));
    assert.ok(existsSync(join(outDir, 'wakacje/all-inclusive.html')));
    assert.ok(existsSync(join(outDir, 'wakacje/z-szczecina.html')));
    assert.ok(existsSync(join(outDir, 'wakacje/egipt/hurghada.html')));
    assert.ok(existsSync(join(outDir, 'wakacje/z-warszawy/egipt.html')));
    assert.ok(existsSync(join(outDir, 'sitemap-wakacje.xml')));

    const sitemap = readFileSync(join(outDir, 'sitemap-wakacje.xml'), 'utf8');
    assert.ok(sitemap.includes('<loc>https://panperyskop.app/wakacje</loc>'));
    assert.ok(sitemap.includes('<loc>https://panperyskop.app/wakacje/egipt/hurghada</loc>'));
    assert.ok(!sitemap.includes('wakacje.md'), 'Markdown companion must not be in HTML sitemap');

    const feedXml = readFileSync(join(outDir, 'feed.xml'), 'utf8');
    assert.ok(feedXml.includes('https://panperyskop.app/wakacje'));
    assert.ok(feedXml.includes('term="wakacje"'));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

function buildSampleV2Summary(
  activeSources: HolidayV2SeoSummary['activeSources'] = ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl'],
): HolidayV2SeoSummary {
  const flyOffer = makeOffer({
    id: 'fly:1001',
    h: 'Titanic Palace Resort',
    c: 'Egipt',
    r: 'Hurghada',
    o: 'Coral Travel',
    or: 'WAW',
    d: '2026-06-08',
    z: 1499,
    dp: 18,
    pp: 1829,
    u: 'https://fly.pl/wycieczka/egipt-hurghada/titanic-palace-resort/ABC1234567890123456/',
    im: 'https://cdn-1.fly.pl/hotels/titanic.jpg',
    sh: 'fly.pl',
    sc: 96,
  });
  const rainbowOffer = makeOffer({
    id: 'rpl:2002',
    h: 'Rainbow Grecja Club',
    c: 'Grecja',
    r: 'Kreta',
    o: 'Rainbow',
    or: 'POZ',
    d: '2026-06-11',
    z: 1799,
    u: 'https://r.pl/grecja-kreta/rainbow-grecja-club',
    im: 'https://static.r.pl/hotels/kreta.jpg',
    sh: 'r.pl',
    sc: 92,
  });
  const dreamtoursOffer = makeOffer({
    id: 'dt:3003',
    h: 'Dream Lara Beach',
    c: 'Turcja',
    r: 'Riwiera Turecka',
    o: 'Itaka',
    or: 'BER',
    d: '2026-07-04',
    z: 2099,
    u: 'https://dreamtours.pl/turcja,riwiera-turecka,dream-lara-beach,648529',
    im: 'https://cdn.dreamtours.pl/hotels/lara.jpg',
    sh: 'dreamtours.pl',
    sc: 90,
  });
  const blockedFlyOffer = makeOffer({
    id: 'fly:blocked',
    h: 'Tester Blocked Hotel',
    c: 'Egipt',
    r: 'Hurghada',
    o: 'TestOp',
    or: 'WAW',
    d: '2026-07-10',
    z: 1599,
    u: 'https://fbsmaster.fly.pl/tester/egipt/hotel/ABC1234567890123456/',
    im: 'https://cdn-1.fly.pl/hotels/test.jpg',
    sh: 'fly.pl',
    sc: 85,
  });
  const wakacjeOffer = makeOffer({
    id: 'wk:4004',
    h: 'Sunrise Royal Makadi',
    c: 'Egipt',
    r: 'Hurghada',
    o: 'TUI',
    or: 'WAW',
    d: '2026-06-14',
    z: 2199,
    sh: 'wakacje.pl',
    sc: 88,
  });
  const allSample = [flyOffer, rainbowOffer, dreamtoursOffer, blockedFlyOffer, wakacjeOffer];
  return {
    v: 2,
    gen: 'gen-v2-seo',
    updatedAt: FIXED_UPDATED_MS,
    totalOffers: 562_400,
    totalHotels: 21_500,
    activeOrigins: 17,
    activeSources,
    overall: {
      offerCount: 562_400,
      hotelCount: 21_500,
      minPricePln: 1299,
      maxPricePln: 19_900,
      allInclusiveMinPricePln: 1499,
      topRating: 4.9,
      months: [
        { yearMonth: '2026-11', offerCount: 18_400, minPricePln: 1299, minAiPricePln: 1499 },
        { yearMonth: '2026-07', offerCount: 95_000, minPricePln: 2199, minAiPricePln: 2499 },
      ],
      topOffers: allSample,
    },
    byOrigin: {
      WAW: {
        offerCount: 171_870,
        hotelCount: 15_200,
        minPricePln: 1299,
        maxPricePln: 18_000,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 12_000, minPricePln: 1299, minAiPricePln: 1499 }],
        topOffers: [flyOffer, wakacjeOffer, blockedFlyOffer],
      },
      POZ: {
        offerCount: 54_200,
        hotelCount: 8345,
        minPricePln: 1599,
        maxPricePln: 14_500,
        allInclusiveMinPricePln: 1799,
        topRating: 4.8,
        months: [{ yearMonth: '2026-10', offerCount: 4100, minPricePln: 1599, minAiPricePln: 1799 }],
        topOffers: [rainbowOffer],
      },
    },
    byCountry: {
      egipt: {
        offerCount: 128_500,
        hotelCount: 2400,
        minPricePln: 1399,
        maxPricePln: 12_000,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 14_500, minPricePln: 1399, minAiPricePln: 1499 }],
        topOffers: [flyOffer, wakacjeOffer],
      },
      grecja: {
        offerCount: 98_200,
        hotelCount: 3100,
        minPricePln: 1599,
        maxPricePln: 15_000,
        allInclusiveMinPricePln: 1799,
        topRating: 4.8,
        months: [{ yearMonth: '2026-10', offerCount: 9200, minPricePln: 1599, minAiPricePln: 1799 }],
        topOffers: [rainbowOffer],
      },
      turcja: {
        offerCount: 141_000,
        hotelCount: 2900,
        minPricePln: 1450,
        maxPricePln: 16_500,
        allInclusiveMinPricePln: 1590,
        topRating: 4.9,
        months: [{ yearMonth: '2026-10', offerCount: 13_400, minPricePln: 1450, minAiPricePln: 1590 }],
        topOffers: [dreamtoursOffer],
      },
    },
    byTheme: {
      'all-inclusive': {
        offerCount: 312_000,
        hotelCount: 11_200,
        minPricePln: 1499,
        maxPricePln: 18_500,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 22_000, minPricePln: 1499, minAiPricePln: 1499 }],
        topOffers: [flyOffer, rainbowOffer, dreamtoursOffer],
      },
      'last-minute': {
        offerCount: 44_800,
        hotelCount: 4100,
        minPricePln: 1399,
        maxPricePln: 9800,
        allInclusiveMinPricePln: 1499,
        topRating: 4.8,
        months: [{ yearMonth: '2026-06', offerCount: 44_800, minPricePln: 1399, minAiPricePln: 1499 }],
        topOffers: [flyOffer, rainbowOffer],
      },
    },
  };
}

test('v2 holidaySummary drives full-catalog counts, prices, months, multi-provider links, and dynamic source labels', () => {
  const data: LiveSiteData = {
    ...makeBaseSiteData('live'),
    holidaySummary: buildSampleV2Summary(),
  };
  const pages = generateWakacjePages(data);
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);
  pages.forEach(assertHtmlPageSchemaAndCta);

  const byPath = new Map(pages.map((page) => [page.path, page]));

  const hubHtml = byPath.get('/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('562\u00a0400 ofert wakacyjnych'));
  assert.ok(hubHtml.includes('1\u00a0299\u00a0zł'));
  assert.ok(hubHtml.includes('listopad 2026'));
  assert.ok(hubHtml.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));
  assert.ok(hubHtml.includes('Coral Travel · Fly.pl'));
  assert.ok(hubHtml.includes('Rainbow · Rainbow'));
  assert.ok(hubHtml.includes('Itaka · Dreamtours.pl'));
  assert.ok(!hubHtml.includes('fbsmaster.fly.pl'), 'Blocked fbsmaster URL must never render as link');

  const outbound = extractOutboundAnchors(hubHtml);
  assert.ok(outbound.some((a) => a.href.startsWith('https://fly.pl/wycieczka/')));
  assert.ok(
    outbound.some(
      (a) =>
        a.href ===
        'https://r.pl/grecja-kreta/rainbow-grecja-club?data=2026-06-11&amp;dlugoscPobytu=8&amp;iataWyjazdu=POZ&amp;wyzywienie=all-inclusive&amp;liczbaPokoi=1&amp;czyCenaZaWszystkich=1&amp;wiek=1990-01-01&amp;wiek=1990-01-01',
    ),
  );
  assert.ok(
    outbound.some(
      (a) =>
        a.href ===
        'https://dreamtours.pl/turcja,riwiera-turecka,dream-lara-beach,648529?dateF=2026-07-04&amp;dateT=2026-07-11&amp;durF=7&amp;durT=7&amp;dep=BER&amp;board=AI&amp;adl=2&amp;drawer=true',
    ),
  );
  assert.ok(outbound.some((a) => a.href.startsWith('https://www.wakacje.pl/oferty/')));
  assert.equal(hubHtml.includes('przygraniczne'), false, 'Hub page must not contain przygraniczne wording');

  const hubSchemas = extractJsonLdBlocks(hubHtml);
  const agg = hubSchemas.find((node) => node['@type'] === 'AggregateOffer');
  const trip = hubSchemas.find((node) => node['@type'] === 'TouristTrip');
  assert.equal(agg?.offerCount, 562_400);
  assert.equal(agg?.lowPrice, 1299);
  assert.equal(
    (trip?.provider as Record<string, unknown> | undefined)?.name,
    'Pan Peryskop (Fly.pl, Rainbow, Dreamtours.pl, Wakacje.pl)',
  );

  const aiHtml = byPath.get('/wakacje/all-inclusive')?.html ?? '';
  assert.ok(aiHtml.includes('312\u00a0000 ofert'));
  assert.ok(aiHtml.includes('1\u00a0499\u00a0zł'));
  assert.ok(aiHtml.includes('listopad 2026'));

  const wawHtml = byPath.get('/wakacje/z-warszawy')?.html ?? '';
  assert.ok(wawHtml.includes('171\u00a0870 ofert'));
  assert.ok(wawHtml.includes('1\u00a0299\u00a0zł'));

  const egiptHtml = byPath.get('/wakacje/egipt')?.html ?? '';
  assert.ok(egiptHtml.includes('128\u00a0500 ofert'));
  assert.ok(egiptHtml.includes('1\u00a0399\u00a0zł'));
  assert.ok(egiptHtml.includes('listopad 2026'));

  const mdText = byPath.get('/wakacje.md')?.text ?? '';
  assert.ok(mdText.includes('562\u00a0400 ofert wakacyjnych'));
  assert.ok(mdText.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));

  const customData: LiveSiteData = {
    ...makeBaseSiteData('live'),
    holidaySummary: buildSampleV2Summary(['fly.pl', 'r.pl']),
  };
  const customPages = generateWakacjePages(customData);
  const customHub = customPages.find((p) => p.path === '/wakacje')?.html ?? '';
  assert.ok(customHub.includes('Wakacje z biur podróży · Fly.pl i Rainbow'));
  assert.ok(customHub.includes('Dane z Fly.pl i Rainbow'));
  assert.ok(customHub.includes('Najtańsze pakiety z Fly.pl i Rainbow'));
  assert.ok(customHub.includes('Pan Peryskop (Fly.pl, Rainbow)'));
  assert.ok(!customHub.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));
});

function collectEntryTsFiles(fullPath: string): string[] {
  if (statSync(fullPath).isDirectory()) return walkTsFiles(fullPath);
  return fullPath.endsWith('.ts') ? [fullPath] : [];
}

function walkTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => collectEntryTsFiles(join(dir, entry)));
}

const HOLIDAYS_IMPORT_RE = /from\s+['"][^'"]*holidays\//;
const NODE_IMPORT_RE = /from\s+['"]node:/;
const LEGACY_SOURCE_PAIR_RE = /Wakacje\.pl\s*(?:i|oraz|,)\s*TUI/i;
const STALE_180D_COPY_RE = /180[\s-]dni/i;
const SIBLING_VERTICAL_IMPORT_RE = /from\s+['"]\.\.\/(wakacje|citybreak|loty|sport|michelin|wydarzenia)\b/;

function assertSeoFileGuardrails(filePath: string): void {
  const content = readFileSync(filePath, 'utf8');
  assert.ok(!HOLIDAYS_IMPORT_RE.test(content), `Forbidden seo -> holidays import in ${filePath}`);
  if (filePath.endsWith('.test.ts')) return;
  const isPureLayer =
    filePath.includes('/domain/') ||
    filePath.includes('/render/') ||
    filePath.includes('/usecases/') ||
    filePath.includes('/verticals/');
  assert.ok(!isPureLayer || !NODE_IMPORT_RE.test(content), `Forbidden node:* import in pure SEO file ${filePath}`);
  const isCopyLayer = filePath.includes('/verticals/') || filePath.includes('/render/');
  assert.ok(!isCopyLayer || !LEGACY_SOURCE_PAIR_RE.test(content), `Hardcoded legacy provider label in ${filePath}`);
  assert.ok(!isCopyLayer || !STALE_180D_COPY_RE.test(content), `Stale 180-day price history copy in ${filePath}`);
  assert.ok(
    !filePath.includes('/verticals/') || !SIBLING_VERTICAL_IMPORT_RE.test(content),
    `Forbidden cross-vertical import in ${filePath}`,
  );
}

test('SEO architecture guardrails: zero seo->holidays imports, zero node:* in pure layers, zero hardcoded legacy source labels', () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const seoRoot = resolve(testDir, '..', '..');
  const allTsFiles = walkTsFiles(seoRoot);
  assert.ok(allTsFiles.length > 30);
  allTsFiles.forEach(assertSeoFileGuardrails);
});

function buildCappedOffersForCountry(
  item: { c: string; r: string; or: string },
  countryIdx: number,
  perCountry: number,
): HolidayOfferWire[] {
  return Array.from({ length: perCountry }, (_, i) => {
    const seq = countryIdx * 10 + i + 1;
    return makeOffer({
      id: `fly:cap-${seq}`,
      h: `${item.c} Resort ${i + 1}`,
      c: item.c,
      r: item.r,
      or: item.or,
      d: '2026-07-10',
      z: 1800 + seq * 35,
      sh: 'fly.pl',
      u: `https://fly.pl/wycieczka/kraj-region/hotel-${seq}/TOKEN1234567890${String(seq).padStart(4, '0')}/`,
      sc: 95 - i,
    });
  });
}

function buildCapped20TopOffers(): HolidayOfferWire[] {
  const countries = [
    { c: 'Egipt', r: 'Hurghada', or: 'WAW' },
    { c: 'Turcja', r: 'Riwiera Turecka', or: 'KTW' },
    { c: 'Grecja', r: 'Kreta', or: 'GDN' },
    { c: 'Hiszpania', r: 'Majorka', or: 'KRK' },
    { c: 'Tunezja', r: 'Djerba', or: 'WRO' },
    { c: 'Cypr', r: 'Pafos', or: 'POZ' },
    { c: 'Bułgaria', r: 'Słoneczny Brzeg', or: 'BER' },
  ];
  return countries.flatMap((item, countryIdx) =>
    buildCappedOffersForCountry(item, countryIdx, countryIdx < 6 ? 3 : 2),
  );
}

test('full-catalog v2 slices keep route, region, and theme pages published under 20-offer topOffers cap', () => {
  const cappedTop20 = buildCapped20TopOffers();
  assert.equal(cappedTop20.length, 20);
  const egyptSample = cappedTop20.filter((o) => o.c === 'Egipt');
  const turkeySample = cappedTop20.filter((o) => o.c === 'Turcja');
  assert.equal(egyptSample.length, 3);
  assert.equal(turkeySample.length, 3);

  const summary: HolidayV2SeoSummary = {
    v: 2,
    gen: 'gen-full-slices',
    updatedAt: FIXED_UPDATED_MS,
    totalOffers: 340_000,
    totalHotels: 18_500,
    activeOrigins: 17,
    activeSources: ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl'],
    verifiedDropCount: 18_450,
    overall: {
      offerCount: 340_000,
      hotelCount: 18_500,
      minPricePln: 1299,
      maxPricePln: 19_900,
      allInclusiveMinPricePln: 1499,
      topRating: 4.9,
      verifiedDropCount: 18_450,
      months: [{ yearMonth: '2026-11', offerCount: 28_000, minPricePln: 1299, minAiPricePln: 1499 }],
      boards: [
        { board: 'all_inclusive', offerCount: 210_000, minPricePln: 1499 },
        { board: 'hb', offerCount: 75_000, minPricePln: 1299 },
      ],
      topOffers: cappedTop20,
    },
    byOrigin: {
      WAW: {
        offerCount: 112_000,
        hotelCount: 9_400,
        minPricePln: 1299,
        maxPricePln: 17_000,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 14_000, minPricePln: 1299, minAiPricePln: 1499 }],
        boards: [
          { board: 'all_inclusive', offerCount: 74_000, minPricePln: 1499 },
          { board: 'hb', offerCount: 24_000, minPricePln: 1299 },
        ],
        topOffers: egyptSample,
      },
      KTW: {
        offerCount: 84_500,
        hotelCount: 7_200,
        minPricePln: 1399,
        maxPricePln: 15_500,
        allInclusiveMinPricePln: 1599,
        topRating: 4.8,
        months: [{ yearMonth: '2026-10', offerCount: 11_000, minPricePln: 1399, minAiPricePln: 1599 }],
        boards: [
          { board: 'all_inclusive', offerCount: 56_000, minPricePln: 1599 },
          { board: 'hb', offerCount: 19_000, minPricePln: 1399 },
        ],
        topOffers: turkeySample,
      },
    },
    byCountry: {
      egipt: {
        offerCount: 96_000,
        hotelCount: 1_900,
        minPricePln: 1399,
        maxPricePln: 12_000,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 12_500, minPricePln: 1399, minAiPricePln: 1499 }],
        boards: [
          { board: 'all_inclusive', offerCount: 85_000, minPricePln: 1499 },
          { board: 'hb', offerCount: 11_000, minPricePln: 1399 },
        ],
        topOffers: egyptSample,
      },
      turcja: {
        offerCount: 108_000,
        hotelCount: 2_300,
        minPricePln: 1450,
        maxPricePln: 14_500,
        allInclusiveMinPricePln: 1590,
        topRating: 4.9,
        months: [{ yearMonth: '2026-10', offerCount: 15_000, minPricePln: 1450, minAiPricePln: 1590 }],
        boards: [
          { board: 'all_inclusive', offerCount: 94_000, minPricePln: 1590 },
          { board: 'hb', offerCount: 14_000, minPricePln: 1450 },
        ],
        topOffers: turkeySample,
      },
    },
    byTheme: {
      'all-inclusive': {
        offerCount: 210_000,
        hotelCount: 11_400,
        minPricePln: 1499,
        maxPricePln: 18_500,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        verifiedDropCount: 9_200,
        months: [{ yearMonth: '2026-11', offerCount: 25_000, minPricePln: 1499, minAiPricePln: 1499 }],
        boards: [{ board: 'all_inclusive', offerCount: 210_000, minPricePln: 1499 }],
        byCountry: {
          egipt: {
            countryName: 'Egipt',
            offerCount: 85_000,
            hotelCount: 1_750,
            minPricePln: 1499,
            maxPricePln: 11_800,
            allInclusiveMinPricePln: 1499,
          },
          turcja: {
            countryName: 'Turcja',
            offerCount: 94_000,
            hotelCount: 2_100,
            minPricePln: 1590,
            maxPricePln: 13_900,
            allInclusiveMinPricePln: 1590,
          },
        },
        topOffers: cappedTop20,
      },
    },
    byRegion: {
      'egipt/hurghada': {
        countrySlug: 'egipt',
        countryName: 'Egipt',
        regionSlug: 'hurghada',
        regionName: 'Hurghada',
        airports: ['WAW', 'KTW', 'GDN'],
        offerCount: 42_500,
        hotelCount: 680,
        minPricePln: 1399,
        maxPricePln: 10_200,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 8_400, minPricePln: 1399, minAiPricePln: 1499 }],
        boards: [
          { board: 'all_inclusive', offerCount: 38_000, minPricePln: 1499 },
          { board: 'hb', offerCount: 4_500, minPricePln: 1399 },
        ],
        topOffers: egyptSample,
      },
      'turcja/riwiera-turecka': {
        countrySlug: 'turcja',
        countryName: 'Turcja',
        regionSlug: 'riwiera-turecka',
        regionName: 'Riwiera Turecka',
        airports: ['KTW', 'WAW'],
        offerCount: 51_200,
        hotelCount: 890,
        minPricePln: 1450,
        maxPricePln: 12_900,
        allInclusiveMinPricePln: 1590,
        topRating: 4.9,
        months: [{ yearMonth: '2026-10', offerCount: 9_800, minPricePln: 1450, minAiPricePln: 1590 }],
        boards: [
          { board: 'all_inclusive', offerCount: 47_000, minPricePln: 1590 },
          { board: 'hb', offerCount: 4_200, minPricePln: 1450 },
        ],
        topOffers: turkeySample,
      },
    },
    byAirportCountry: {
      'WAW/egipt': {
        origin: 'WAW',
        countrySlug: 'egipt',
        countryName: 'Egipt',
        offerCount: 48_000,
        hotelCount: 1_200,
        minPricePln: 1399,
        maxPricePln: 11_500,
        allInclusiveMinPricePln: 1499,
        topRating: 4.9,
        months: [{ yearMonth: '2026-11', offerCount: 7_900, minPricePln: 1399, minAiPricePln: 1499 }],
        boards: [
          { board: 'all_inclusive', offerCount: 43_000, minPricePln: 1499 },
          { board: 'hb', offerCount: 5_000, minPricePln: 1399 },
        ],
        topOffers: egyptSample,
      },
      'KTW/turcja': {
        origin: 'KTW',
        countrySlug: 'turcja',
        countryName: 'Turcja',
        offerCount: 39_100,
        hotelCount: 1_050,
        minPricePln: 1450,
        maxPricePln: 13_400,
        allInclusiveMinPricePln: 1590,
        topRating: 4.9,
        months: [{ yearMonth: '2026-10', offerCount: 6_400, minPricePln: 1450, minAiPricePln: 1590 }],
        boards: [
          { board: 'all_inclusive', offerCount: 35_000, minPricePln: 1590 },
          { board: 'hb', offerCount: 4_100, minPricePln: 1450 },
        ],
        topOffers: turkeySample,
      },
    },
  };

  const pages = generateWakacjePages({
    ...makeBaseSiteData('live'),
    holidaySummary: summary,
  });
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);
  pages.forEach(assertHtmlPageSchemaAndCta);

  const byPath = new Map(pages.map((p) => [p.path, p]));
  const regionPages = pages.filter((p) => p.section === 'wakacje-region');
  const routePages = pages.filter((p) => p.section === 'wakacje-route');
  assert.ok(regionPages.length >= 2, 'Region pages must stay published under 20-offer topOffers cap');
  assert.ok(routePages.length >= 2, 'Route pages must stay published under 20-offer topOffers cap');

  const routeHtml = byPath.get('/wakacje/z-warszawy/egipt')?.html ?? '';
  assert.ok(routeHtml.includes('48\u00a0000'), 'Route page must show full-catalog 48 000 offers');
  assert.ok(routeHtml.includes('43\u00a0000'), 'Route board table must show full-catalog board count');
  assert.ok(routeHtml.includes('listopad 2026'), 'Route FAQ must use full-catalog months');
  assert.equal(routeHtml.includes('<td class="is-right">3</td>'), false, 'Route page must never render capped count 3');

  const regionHtml = byPath.get('/wakacje/egipt/hurghada')?.html ?? '';
  assert.ok(regionHtml.includes('42\u00a0500'), 'Region page must show full-catalog 42 500 offers');
  assert.ok(regionHtml.includes('38\u00a0000'), 'Region board table must show full-catalog board count');
  assert.ok(regionHtml.includes('listopad 2026'), 'Region FAQ must use full-catalog months');

  const themeHtml = byPath.get('/wakacje/all-inclusive')?.html ?? '';
  assert.ok(themeHtml.includes('210\u00a0000'), 'Theme hero must show full-catalog count');
  assert.ok(themeHtml.includes('85\u00a0000'), 'Theme country table must show full-catalog Egipt count');
  assert.ok(themeHtml.includes('94\u00a0000'), 'Theme country table must show full-catalog Turcja count');
  assert.ok(themeHtml.includes('9\u00a0200'), 'Theme stats must show full-catalog verified drops');
  assert.ok(themeHtml.includes('30-dniową historię zmian cen'));
  assert.equal(themeHtml.includes('<td class="is-right">3</td>'), false, 'Theme table must never render capped count 3');

  const wawHtml = byPath.get('/wakacje/z-warszawy')?.html ?? '';
  assert.ok(wawHtml.includes('48\u00a0000'), 'Airport country table must show full-catalog 48 000 route count');
  assert.ok(wawHtml.includes('74\u00a0000'), 'Airport board table must show full-catalog board count');

  const hubHtml = byPath.get('/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('18\u00a0450'), 'Hub must report full-catalog verifiedDropCount');
  assert.ok(hubHtml.includes('30-dniową historię cen'));
});

test('country page uses dynamic activeOriginCount fallback instead of hardcoded 17', () => {
  const summary: HolidayV2SeoSummary = {
    v: 2,
    gen: 'gen-active-origins',
    updatedAt: FIXED_UPDATED_MS,
    totalOffers: 120,
    totalHotels: 30,
    activeOrigins: 6,
    activeSources: ['fly.pl'],
    overall: {
      offerCount: 120,
      hotelCount: 30,
      minPricePln: 1999,
      maxPricePln: 4999,
      allInclusiveMinPricePln: 2299,
      topRating: 4.6,
      months: [],
      topOffers: [],
    },
    byOrigin: {},
    byCountry: {
      malta: {
        offerCount: 120,
        hotelCount: 30,
        minPricePln: 1999,
        maxPricePln: 4999,
        allInclusiveMinPricePln: 2299,
        topRating: 4.6,
        months: [],
        topOffers: [],
      },
    },
    byTheme: {},
  };
  const pages = generateWakacjePages({ ...makeBaseSiteData('live'), holidaySummary: summary });
  const maltaHtml = pages.find((p) => p.path === '/wakacje/malta')?.html ?? '';
  assert.ok(
    maltaHtml.includes('<span class="seo-stat-value">6</span><span class="seo-stat-label">Lotniska wylotu</span>'),
    'Country stats must fall back to dynamic activeOrigins count',
  );
});

test('unknown sh host and corrupt CDN offer fields drop cleanly without throwing, and oc XSS is escaped', () => {
  const unknownSourceOffer = makeOffer({
    id: 'bad-sh',
    sh: 'rogue-broker.example' as HolidaySourceHost,
    u: 'https://rogue-broker.example/offer/1',
  });
  const maliciousOcOffer = makeOffer({
    id: 'bad-oc',
    oc: '<script>alert(1)</script>' as unknown as number,
    mp: 3200,
    z: 2400,
  });
  const badRatingOffer = makeOffer({ id: 'bad-rt', rt: Number.NaN });
  const badNightsOffer = makeOffer({ id: 'bad-n', n: 0 });
  const badDateOffer = makeOffer({ id: 'bad-d', d: 'not-a-date' });
  const impossibleDateOffer = makeOffer({ id: 'bad-d2', d: '2026-02-30' });
  const validOffer = makeOffer({ id: 'good-1', h: 'Verified Safe Hotel', oc: 3, mp: 2999, z: 2499 });

  assert.equal(isUsableOffer(unknownSourceOffer), false);
  assert.equal(isUsableOffer(maliciousOcOffer), false);
  assert.equal(isUsableOffer(badRatingOffer), false);
  assert.equal(isUsableOffer(badNightsOffer), false);
  assert.equal(isUsableOffer(badDateOffer), false);
  assert.equal(isUsableOffer(impossibleDateOffer), false);
  assert.equal(isUsableOffer(validOffer), true);
  assert.equal(safeOfferLaunchUrl(unknownSourceOffer), null);

  const summary = buildSampleV2Summary();
  summary.overall = {
    ...summary.overall,
    topOffers: [
      unknownSourceOffer,
      maliciousOcOffer,
      badRatingOffer,
      badNightsOffer,
      badDateOffer,
      validOffer,
    ],
  };

  const data: LiveSiteData = { ...makeBaseSiteData('live'), holidaySummary: summary };
  const pages = generateWakacjePages(data);
  const hubHtml = pages.find((p) => p.path === '/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('Verified Safe Hotel'));
  assert.equal(hubHtml.includes('rogue-broker.example'), false);
  assert.equal(hubHtml.includes('<script>alert(1)</script>'), false);

  const escapedBadge = formatArbitrageBadgeHtml(
    500,
    '<script>alert(1)</script>' as unknown as number,
  );
  assert.equal(escapedBadge.includes('<script>'), false);
  assert.ok(escapedBadge.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const dataset = buildWakacjeDataset(data);
  const directHtml = renderOffersSectionHtml(
    [
      makeOffer({
        id: 'direct-xss',
        dp: '25<script>alert(2)</script>' as unknown as number,
        oc: '<script>alert(1)</script>' as unknown as number,
        mp: 3000,
      }),
    ],
    dataset,
    'Oferty',
    'Tabela',
  );
  assert.equal(directHtml.includes('<script>'), false);
});

test('holidaysDisabled suppresses stale or legacy offers from wakacje generator', () => {
  const staleData: LiveSiteData = {
    ...buildRealisticLiveSiteData(),
    holidaysDisabled: true,
    holidaysDisabledMessage: 'Moduł <script>alert(1)</script> wyłączony.',
  };
  const pages = generateWakacjePages(staleData);
  assertUniqueFlatOutputPaths(pages);
  assertAllInternalWakacjeLinksValid(pages);
  assert.equal(pages.some((p) => p.section === 'wakacje-region' || p.section === 'wakacje-route'), false);
  assert.equal(pages.some((p) => p.feedItem !== undefined), false);

  const hubHtml = pages.find((p) => p.path === '/wakacje')?.html ?? '';
  assert.equal(hubHtml.includes('Sunrise Royal Makadi'), false);
  assert.equal(hubHtml.includes('<script>alert(1)</script>'), false);
  assert.ok(hubHtml.includes('Moduł &lt;script&gt;alert(1)&lt;/script&gt; wyłączony.'));
  assert.equal(extractOutboundAnchors(hubHtml).length, 0);
});

test('P1-9: generateWakacjePages retains legacy Gen-1 Dreamtours offers and migrates outbound URLs', () => {
  const gen1Giata = makeOffer({
    id: 'dt:giata_185342-RZE-20260704-7-all_inclusive-TOPT',
    h: 'Rixos Legacy Gen1',
    c: 'Egipt',
    r: 'Sharm El Sheikh',
    o: 'Top Touristik',
    or: 'RZE',
    d: '2026-07-04',
    n: 7,
    b: 'all_inclusive',
    z: 2799,
    u: 'https://dreamtours.pl/wakacje/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh/185342',
    im: 'https://cdn.dreamtours.pl/hotels/rixos.jpg',
    sh: 'dreamtours.pl',
    sc: 94,
  });
  const gen1Merlinx = makeOffer({
    id: 'dt:33-WAW-20260710-7-hb-TOPT',
    h: 'Sunrise Legacy MerlinX',
    c: 'Egipt',
    r: 'Hurghada',
    o: 'Top Touristik',
    or: 'WAW',
    d: '2026-07-10',
    n: 7,
    b: 'hb',
    z: 2399,
    u: 'https://dreamtours.pl/wakacje/egipt,hurghada,sunrise-holidays-resort/33',
    im: 'https://cdn.dreamtours.pl/hotels/sunrise.jpg',
    sh: 'dreamtours.pl',
    sc: 91,
  });
  const summary = buildSampleV2Summary();
  summary.overall = {
    ...summary.overall,
    topOffers: [gen1Giata, gen1Merlinx],
  };
  const pages = generateWakacjePages({ ...makeBaseSiteData('live'), holidaySummary: summary });
  const hubHtml = pages.find((p) => p.path === '/wakacje')?.html ?? '';
  assert.ok(hubHtml.includes('Rixos Legacy Gen1'));
  assert.ok(hubHtml.includes('Sunrise Legacy MerlinX'));
  const outbound = extractOutboundAnchors(hubHtml);
  assert.ok(
    outbound.some(
      (a) =>
        a.href ===
        'https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342?dateF=2026-07-04&amp;dateT=2026-07-11&amp;durF=7&amp;durT=7&amp;dep=RZE&amp;board=AI&amp;adl=2&amp;drawer=true',
    ),
  );
  assert.ok(
    outbound.some(
      (a) =>
        a.href ===
        'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2026-07-10&amp;dateT=2026-07-17&amp;durF=7&amp;durT=7&amp;dep=WAW&amp;board=HB&amp;adl=2&amp;drawer=true',
    ),
  );
});
