import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import { HOLIDAY_AIRPORTS } from '../../../holidays/airports';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../../../holidays/signals';
import type { HolidayOfferWire } from '../../../holidays/types';
import { canonicalPath, resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { createDefaultBuildDeps } from '../../infra/defaultDeps';
import { buildSite } from '../../usecases/buildSite';
import { MAX_AIRPORT_COUNTRY_PAGES, MAX_REGION_PAGES, safeOfferLaunchUrl } from './data';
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
  const regex = /<a\s+([^>]*href="(https:\/\/www\.(?:wakacje|tui)\.pl[^"]*)"[^>]*)>/g;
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
      u: 'javascript:alert(1)',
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
      u: 'https://evil.example/oferty/turcja/bad-123.html',
      sc: 86,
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

test('safeOfferLaunchUrl rejects disallowed hosts and query injection while decorating valid wakacje.pl URLs', () => {
  const validWakacje = makeOffer({ id: 'ok-1', or: 'SZZ', d: '2026-07-05', n: 7, b: 'all_inclusive' });
  assert.equal(
    safeOfferLaunchUrl(validWakacje),
    'https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-royal-makadi-123456.html?od-2026-07-05,7-dni,all-inclusive,ze-szczecina',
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
