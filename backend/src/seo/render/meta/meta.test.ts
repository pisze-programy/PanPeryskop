import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import type { HolidayV2SeoSummary } from '../../../config/holidays';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { sha256Short } from '../../infra/hash';
import {
  buildMetaFiles,
  diffManifestUrls,
  renderAtomFeed,
  renderCoverageJson,
  renderLlmsFullTxt,
  renderLlmsTxt,
  renderPagesHeaders,
  renderPagesRedirects,
  renderRobotsTxt,
  resolvePageManifest,
} from './index';
import { countLiveHolidayOffers, countLiveHolidayOrigins } from './llms';

function sampleData(): LiveSiteData {
  return {
    generatedAt: '2026-12-10T06:00:00Z',
    mode: 'offline',
    holidaysManifest: null,
    holidaysByOrigin: {},
    travelCities: [],
    travelEvents: [],
    localHighlightsByCity: {},
    localSearchByCity: {},
    fetchWarnings: [],
  };
}

function samplePages(): GeneratedPage[] {
  return [
    {
      path: '/',
      filePath: 'index.html',
      html: '<html><body>Home</body></html>',
      sitemapGroup: 'core',
      lastmod: '2026-12-10',
      changefreq: 'daily',
      priority: 1.0,
      title: 'Pan Peryskop',
      summary: 'Strona główna.',
      section: 'home',
    },
    {
      path: '/wakacje',
      html: '<html><body>Wakacje</body></html>',
      sitemapGroup: 'wakacje',
      lastmod: '2026-12-10',
      changefreq: 'daily',
      priority: 0.9,
      title: 'Wakacje all inclusive',
      summary: 'Oferty wakacyjne z 17 lotnisk.',
      section: 'wakacje-hub',
      feedItem: {
        title: 'Wakacje od 1 499 zł',
        path: '/wakacje',
        summary: 'Nowe oferty all inclusive.',
        updated: '2026-12-10T05:30:00Z',
        category: 'wakacje',
      },
    },
    {
      path: '/wakacje.md',
      text: '# Wakacje\n',
      sitemapGroup: 'wakacje',
      lastmod: '2026-12-10',
      changefreq: 'daily',
      priority: 0.5,
      title: 'Wakacje Markdown',
      summary: 'Dokument Markdown dla sekcji Wakacje.',
      section: 'wakacje-md',
    },
    {
      path: '/wakacje/hidden',
      html: '<html><body>Hidden</body></html>',
      sitemapGroup: 'wakacje',
      lastmod: '2026-12-10',
      changefreq: 'weekly',
      priority: 0.1,
      title: 'Hidden',
      summary: 'Noindex page.',
      section: 'wakacje-hidden',
      noindex: true,
    },
  ];
}

test('robots.txt allows all required 2026 AI crawlers and disallows private paths', () => {
  const robots = renderRobotsTxt();
  for (const bot of [
    'Googlebot',
    'Google-Extended',
    'Bingbot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'GPTBot',
    'PerplexityBot',
    'Perplexity-User',
    'ClaudeBot',
    'Claude-SearchBot',
    'Claude-User',
    'Applebot',
    'Applebot-Extended',
  ]) {
    assert.ok(robots.includes(`User-agent: ${bot}\n`), `missing ${bot}`);
  }
  for (const blocked of ['/r/', '/admin/', '/auth/', '/media/', '/plan/json/']) {
    assert.ok(robots.includes(`Disallow: ${blocked}`), `missing disallow ${blocked}`);
  }
  assert.ok(robots.includes('Sitemap: https://panperyskop.app/sitemap.xml'));
});

test('manifest preserves lastmod for unchanged pages and flags only changed or added URLs', () => {
  const pages = samplePages();
  const first = resolvePageManifest(pages, null, '2026-12-01T06:00:00Z', sha256Short);
  assert.equal(first.addedUrls.length, 2);
  assert.equal(first.changedUrls.length, 0);
  assert.equal(first.manifest.entries['https://panperyskop.app/wakacje/hidden'], undefined);
  assert.equal(first.manifest.entries['https://panperyskop.app/wakacje.md'], undefined);

  const firstWithOlderDate = {
    ...first.manifest,
    entries: {
      'https://panperyskop.app/': { ...first.manifest.entries['https://panperyskop.app/'], lastmod: '2026-11-20' },
      'https://panperyskop.app/wakacje': { ...first.manifest.entries['https://panperyskop.app/wakacje'], lastmod: '2026-11-20' },
    },
  };

  const modifiedPages = pages.map((page) =>
    page.path === '/wakacje' ? { ...page, html: '<html><body>Wakacje v2</body></html>', lastmod: '2026-12-10' } : page,
  );
  const second = resolvePageManifest(modifiedPages, firstWithOlderDate, '2026-12-10T06:00:00Z', sha256Short);
  assert.equal(second.lastmodByUrl['https://panperyskop.app/'], '2026-11-20');
  assert.equal(second.lastmodByUrl['https://panperyskop.app/wakacje'], '2026-12-10');
  assert.deepEqual(second.changedUrls, ['https://panperyskop.app/wakacje']);
  assert.deepEqual(diffManifestUrls(second.manifest, firstWithOlderDate), ['https://panperyskop.app/wakacje']);
});

test('buildMetaFiles emits split sitemaps only for non-empty groups and valid discovery files', () => {
  const bundle = buildMetaFiles(samplePages(), sampleData(), null, sha256Short);
  const byFile = new Map(bundle.files.map((f) => [f.filePath, f.content]));

  assert.ok(byFile.has('sitemap.xml'));
  assert.ok(byFile.has('sitemap-core.xml'));
  assert.ok(byFile.has('sitemap-wakacje.xml'));
  assert.ok(!byFile.has('sitemap-loty.xml'));
  assert.ok(!byFile.has('sitemap-citybreak.xml'));
  assert.ok(!byFile.has('sitemap-wydarzenia.xml'));

  const indexXml = byFile.get('sitemap.xml')!;
  assert.ok(indexXml.includes('https://panperyskop.app/sitemap-core.xml'));
  assert.ok(indexXml.includes('https://panperyskop.app/sitemap-wakacje.xml'));
  assert.ok(!indexXml.includes('sitemap-loty.xml'));

  const wakacjeXml = byFile.get('sitemap-wakacje.xml')!;
  assert.ok(wakacjeXml.includes('<loc>https://panperyskop.app/wakacje</loc>'));
  assert.ok(!wakacjeXml.includes('/wakacje/hidden'));
  assert.ok(!wakacjeXml.includes('/wakacje.md'));

  const llms = renderLlmsTxt(samplePages(), sampleData());
  assert.ok(llms.includes('/wakacje.md'));
  assert.ok(llms.includes('17 lotnisk'));
  assert.ok(llms.includes('14 polskich lotnisk'));

  const llmsFull = renderLlmsFullTxt(samplePages(), sampleData());
  assert.ok(llmsFull.includes('Lotniska tanich lotów (14)'));
  assert.ok(llmsFull.includes('Wakacje all inclusive'));

  const liveData = {
    ...sampleData(),
    mode: 'live' as const,
    holidaysByOrigin: {
      ALL: {
        v: 1,
        origin: 'ALL',
        gen: 'g1',
        updatedAt: 1,
        offers: Array.from({ length: 994 }, () => ({}) as never),
      },
      WAW: {
        v: 1,
        origin: 'WAW',
        gen: 'g1',
        updatedAt: 1,
        offers: [],
      },
    },
  };
  const liveLlms = renderLlmsTxt(samplePages(), liveData);
  const liveLlmsFull = renderLlmsFullTxt(samplePages(), liveData);
  assert.ok(liveLlms.includes('994 oferty w aktywnym przeglądzie'));
  assert.ok(liveLlmsFull.includes('1 lotnisko, 994 oferty w głównym widoku'));
  const liveCoverage = JSON.parse(renderCoverageJson(samplePages(), liveData)) as {
    liveCounts: { holidaysOrigins: number };
  };
  assert.equal(liveCoverage.liveCounts.holidaysOrigins, 1);

  const feed = renderAtomFeed(samplePages(), '2026-12-10T06:00:00Z');
  assert.ok(feed.includes('xmlns="http://www.w3.org/2005/Atom"'));
  assert.ok(feed.includes('<title>Wakacje od 1 499 zł</title>'));

  const coverage = JSON.parse(renderCoverageJson(samplePages(), sampleData())) as Record<string, unknown>;
  assert.equal(coverage.indexedPages, 2);
  assert.equal(coverage.markdownDocs, 1);
});

test('_redirects and _headers include all 14 airports and required MIME/security headers', () => {
  const redirects = renderPagesRedirects();
  assert.ok(redirects.includes('/pl / 301'));
  assert.ok(redirects.includes('/index.en /en 301'));
  assert.ok(redirects.includes('/en/index.html /en 301'));
  assert.ok(redirects.includes('/plan /tanie-loty 301'));
  assert.equal(FLIGHT_AIRPORT_LINKS.length, 14);
  for (const airport of FLIGHT_AIRPORT_LINKS) {
    assert.ok(redirects.includes(`/plan/${airport.id} /${airport.slug} 301`));
    assert.ok(redirects.includes(`/plan/${airport.iata.toLowerCase()} /${airport.slug} 301`));
    assert.ok(redirects.includes(`/plan/${airport.iata} /${airport.slug} 301`));
  }

  const headers = renderPagesHeaders();
  assert.ok(headers.includes('Content-Type: text/markdown; charset=utf-8'));
  assert.ok(headers.includes('Content-Type: application/atom+xml; charset=utf-8'));
  assert.ok(headers.includes('X-Content-Type-Options: nosniff'));
  assert.ok(headers.includes('Referrer-Policy: strict-origin-when-cross-origin'));
  assert.ok(headers.includes('/.seo-manifest.json\n  Content-Type: application/json; charset=utf-8\n  X-Robots-Tag: noindex, nofollow'));
  assert.ok(headers.includes('/coverage.json\n  Content-Type: application/json; charset=utf-8\n  X-Robots-Tag: noindex, nofollow'));
});

test('resolvePageManifest ignores daily build date stamps when semantic content is unchanged', () => {
  const day1Html =
    '<html><head><script type="application/ld+json">{"@type":"CollectionPage","dateModified":"2026-12-10"}</script></head>' +
    '<body><div class="seo-answer-meta"><span>Aktualizacja: 10 grudnia 2026</span></div>' +
    '<span class="seo-stat-hint">Od 10 gru 2026</span><p>Egipt od 1 499 zł</p></body></html>';
  const day2SameHtml = day1Html
    .replace('2026-12-10', '2026-12-11')
    .replace('10 grudnia 2026', '11 grudnia 2026')
    .replace('10 gru 2026', '11 gru 2026');
  const day2ChangedHtml = day2SameHtml.replace('1 499 zł', '1 399 zł');
  const page = (html: string, lastmod: string): GeneratedPage => ({
    path: '/wakacje',
    html,
    sitemapGroup: 'wakacje',
    lastmod,
    changefreq: 'daily',
    priority: 0.9,
    title: 'Wakacje',
    summary: 'Wakacje',
    section: 'wakacje-hub',
  });

  const run1 = resolvePageManifest([page(day1Html, '2026-12-10')], null, '2026-12-10T05:30:00Z', sha256Short);
  const run2Same = resolvePageManifest(
    [page(day2SameHtml, '2026-12-11')],
    run1.manifest,
    '2026-12-11T05:30:00Z',
    sha256Short,
  );
  assert.deepEqual(run2Same.changedUrls, []);
  assert.equal(run2Same.lastmodByUrl['https://panperyskop.app/wakacje'], '2026-12-10');

  const run2Changed = resolvePageManifest(
    [page(day2ChangedHtml, '2026-12-11')],
    run1.manifest,
    '2026-12-11T05:30:00Z',
    sha256Short,
  );
  assert.deepEqual(run2Changed.changedUrls, ['https://panperyskop.app/wakacje']);
  assert.equal(run2Changed.lastmodByUrl['https://panperyskop.app/wakacje'], '2026-12-11');
});

test('llms.ts and coverage.json report full-catalog v2 holidaySummary totals and dynamic sources', () => {
  const holidaySummary: HolidayV2SeoSummary = {
    v: 2,
    gen: 'gen-v2',
    updatedAt: Date.parse('2026-12-23T05:00:00Z'),
    totalOffers: 554_321,
    totalHotels: 21_400,
    activeOrigins: 17,
    activeSources: ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl'],
    overall: {
      offerCount: 554_321,
      hotelCount: 21_400,
      minPricePln: 1299,
      maxPricePln: 18_500,
      allInclusiveMinPricePln: 1699,
      topRating: 4.9,
      months: [],
      topOffers: [],
    },
    byOrigin: {},
    byCountry: {},
    byTheme: {},
  };
  const v2Data: LiveSiteData = {
    ...sampleData(),
    mode: 'live',
    holidaySummary,
  };

  assert.equal(countLiveHolidayOffers(v2Data), 554_321);
  assert.equal(countLiveHolidayOrigins(v2Data), 17);

  const llms = renderLlmsTxt(samplePages(), v2Data);
  assert.ok(llms.includes('554\u00a0321 ofert w aktywnym przeglądzie'));
  assert.ok(llms.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));

  const llmsFull = renderLlmsFullTxt(samplePages(), v2Data);
  assert.ok(llmsFull.includes('17 lotnisk, 554\u00a0321 ofert w głównym widoku (Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl)'));

  const coverage = JSON.parse(renderCoverageJson(samplePages(), v2Data)) as {
    liveCounts: { holidaysOrigins: number; holidaysOffers: number };
  };
  assert.equal(coverage.liveCounts.holidaysOrigins, 17);
  assert.equal(coverage.liveCounts.holidaysOffers, 554_321);

  const customSourcesData: LiveSiteData = {
    ...v2Data,
    holidaySummary: { ...holidaySummary, activeSources: ['fly.pl', 'r.pl'] },
  };
  assert.ok(renderLlmsTxt(samplePages(), customSourcesData).includes('(Fly.pl i Rainbow)'));
});
