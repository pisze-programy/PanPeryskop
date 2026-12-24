import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HolidayV2Manifest, HolidayV2SeoSummary } from '../../config/holidays';
import { resolveOutputFilePath } from '../domain/paths';
import type { GeneratedPage, SeoManifest, VerticalGenerator } from '../domain/types';
import {
  DEFAULT_HOLIDAYS_CDN_BASE,
  fetchHolidayV2SeoSummary,
  fetchHolidayV2SeoSummaryResult,
  isSafeRelativeSummaryPath,
  loadSiteData,
  resolveHolidaysCdnBase,
} from '../infra/apiClient';
import { createDefaultBuildDeps, createDefaultIndexNowDeps } from '../infra/defaultDeps';
import { renderMarkdownDoc, renderSeoPage } from '../render/layout';
import { diffManifestUrls, renderCoverageJson, renderLlmsTxt } from '../render/meta';
import { buildSite, verticalGenerators } from './buildSite';
import { runIndexNow } from './submitIndexNow';
import { generateWakacjePages } from '../verticals/wakacje';
import { buildEventSchemas } from '../verticals/wydarzenia/components';

test('resolveOutputFilePath uses Cloudflare Pages flat .html convention with zero directory index conflicts', () => {
  const base = {
    sitemapGroup: 'wakacje' as const,
    lastmod: '2026-12-10',
    changefreq: 'daily' as const,
    priority: 0.8,
    title: 'Test',
    summary: 'Summary',
    section: 'test',
  };
  assert.equal(resolveOutputFilePath({ ...base, path: '/', html: '<html/>' }), 'index.html');
  assert.equal(resolveOutputFilePath({ ...base, path: '/wakacje', html: '<html/>' }), 'wakacje.html');
  assert.equal(resolveOutputFilePath({ ...base, path: '/wakacje/egipt', html: '<html/>' }), 'wakacje/egipt.html');
  assert.equal(resolveOutputFilePath({ ...base, path: '/wakacje.md', text: '# Wakacje' }), 'wakacje.md');
  assert.equal(verticalGenerators.length, 6);
  assert.throws(() => resolveOutputFilePath({ ...base, path: '/../etc/passwd', html: '<html/>' }));
});

test('buildSite rejects duplicate canonical paths across generators', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'panperyskop-dup-'));
  const dupPage = (filePath: string): GeneratedPage => ({
    path: '/wakacje',
    filePath,
    html: '<html><body>Dup</body></html>',
    sitemapGroup: 'wakacje',
    lastmod: '2026-12-10',
    changefreq: 'daily',
    priority: 0.8,
    title: 'Dup',
    summary: 'Dup',
    section: 'dup',
  });
  try {
    await assert.rejects(
      () =>
        buildSite(
          {
            outDir: join(workDir, 'dist'),
            offline: true,
            generators: [() => [dupPage('wakacje.html')], () => [dupPage('wakacje-copy.html')]],
          },
          createDefaultBuildDeps(),
        ),
      /Duplicate generated canonical path/,
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('loadSiteData offline mode performs zero network calls and live mode handles partial failures cleanly', async () => {
  let called = 0;
  const offline = await loadSiteData({
    offline: true,
    fetchImpl: (async () => {
      called += 1;
      return new Response('{}');
    }) as typeof fetch,
  });
  assert.equal(offline.mode, 'offline');
  assert.equal(called, 0);
  assert.equal(offline.fetchWarnings.length, 0);

  const mockFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/holidays/manifest')) {
      return new Response(
        JSON.stringify({
          v: 1,
          enabled: true,
          disabledMessage: null,
          updatedAt: 1,
          origins: [{ code: 'ALL', city: 'Wszystkie', name: 'Wszystkie', country: 'PL', tier: 0, gen: 'g1', etag: '"g1"', offerCount: 1, updatedAt: 1 }],
        }),
      );
    }
    if (url.includes('/holidays/origins/ALL')) {
      return new Response(JSON.stringify({ v: 1, origin: 'ALL', gen: 'g1', updatedAt: 1, offers: [] }));
    }
    if (url.includes('/travel/cities')) {
      return new Response(JSON.stringify({ cities: [{ id: 'barcelona', name: 'Barcelona' }] }));
    }
    if (url.includes('/travel/events')) {
      return new Response(JSON.stringify({ events: [], has_more: false, next_cursor: null }));
    }
    return new Response('unavailable', { status: 503 });
  }) as typeof fetch;

  const live = await loadSiteData({
    apiBase: 'https://api.example.test',
    offline: false,
    today: '2026-12-10',
    fetchImpl: mockFetch,
  });
  assert.equal(live.mode, 'live');
  assert.ok(live.holidaysManifest?.enabled);
  assert.ok(live.holidaysByOrigin.ALL);
  assert.equal(live.holidaySummary, null);
  assert.equal(live.travelCities.length, 1);
  assert.ok(live.fetchWarnings.length > 0);
});

function sampleV2Manifest(overrides: Partial<HolidayV2Manifest> = {}): HolidayV2Manifest {
  return {
    v: 2,
    enabled: true,
    disabledMessage: null,
    gen: 'gen20261223',
    updatedAt: Date.parse('2026-12-23T05:00:00Z'),
    catalogPath: 'v2/hotels/catalog.gen20261223.json',
    catalogEtag: '"cat-1"',
    seoSummaryPath: 'v2/seo/summary.gen20261223.json',
    totalOffers: 562_400,
    totalHotels: 21_500,
    activeSources: ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl'],
    origins: [],
    ...overrides,
  };
}

function sampleV2Summary(overrides: Partial<HolidayV2SeoSummary> = {}): HolidayV2SeoSummary {
  return {
    v: 2,
    gen: 'gen20261223',
    updatedAt: Date.parse('2026-12-23T05:00:00Z'),
    totalOffers: 562_400,
    totalHotels: 21_500,
    activeOrigins: 17,
    activeSources: ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl'],
    overall: {
      offerCount: 562_400,
      hotelCount: 21_500,
      minPricePln: 1299,
      maxPricePln: 18_900,
      allInclusiveMinPricePln: 1699,
      topRating: 4.9,
      months: [{ yearMonth: '2027-01', offerCount: 42_000, minPricePln: 1299, minAiPricePln: 1699 }],
      topOffers: [],
    },
    byOrigin: {},
    byCountry: {},
    byTheme: {},
    ...overrides,
  };
}

test('loadSiteData loads single v2/seo/summary from holidays CDN with zero v1 holiday requests', async () => {
  const requestedUrls: string[] = [];
  const manifest = sampleV2Manifest();
  const summary = sampleV2Summary();
  const mockFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    if (url === 'https://cdn.example.test/manifest.json') {
      return new Response(JSON.stringify(manifest));
    }
    if (url === 'https://cdn.example.test/v2/seo/summary.gen20261223.json') {
      return new Response(JSON.stringify(summary));
    }
    if (url.includes('/travel/cities')) {
      return new Response(JSON.stringify({ cities: [] }));
    }
    if (url.includes('/travel/events')) {
      return new Response(JSON.stringify({ events: [], has_more: false, next_cursor: null }));
    }
    if (url.includes('/stories/')) {
      return new Response(JSON.stringify({ city: 'warszawa', featured: [], newest: [], items: [], count: 0, v: 1, generatedAt: 1 }));
    }
    return new Response('unexpected', { status: 404 });
  }) as typeof fetch;

  const live = await loadSiteData({
    apiBase: 'https://api.example.test',
    holidaysCdnBase: 'https://cdn.example.test/',
    offline: false,
    today: '2026-12-23',
    fetchImpl: mockFetch,
  });

  assert.equal(live.holidaySummary?.totalOffers, 562_400);
  assert.equal(live.holidaysManifest, null);
  assert.deepEqual(live.holidaysByOrigin, {});
  const holidayCalls = requestedUrls.filter((u) => u.startsWith('https://cdn.example.test/') || u.includes('/holidays/'));
  assert.deepEqual(holidayCalls, [
    'https://cdn.example.test/manifest.json',
    'https://cdn.example.test/v2/seo/summary.gen20261223.json',
  ]);
});

test('fetchHolidayV2SeoSummary respects HOLIDAYS_CDN_BASE_URL, sanitizes traversal paths, and blocks v1 fallback when disabled', async () => {
  const prevEnv = process.env.HOLIDAYS_CDN_BASE_URL;
  try {
    delete process.env.HOLIDAYS_CDN_BASE_URL;
    assert.equal(resolveHolidaysCdnBase(), DEFAULT_HOLIDAYS_CDN_BASE);
    process.env.HOLIDAYS_CDN_BASE_URL = 'https://env-cdn.example.test/';
    assert.equal(resolveHolidaysCdnBase(), 'https://env-cdn.example.test');
    assert.equal(resolveHolidaysCdnBase(''), '');
  } finally {
    if (prevEnv === undefined) delete process.env.HOLIDAYS_CDN_BASE_URL;
    else process.env.HOLIDAYS_CDN_BASE_URL = prevEnv;
  }

  const fixedNowMs = Date.parse('2026-12-23T12:00:00Z');
  let emptyBaseCalls = 0;
  const emptyBaseResult = await fetchHolidayV2SeoSummary({
    cdnBase: '',
    nowMs: fixedNowMs,
    fetchImpl: (async () => {
      emptyBaseCalls += 1;
      return new Response('{}');
    }) as typeof fetch,
  });
  assert.equal(emptyBaseResult, null);
  assert.equal(emptyBaseCalls, 0);

  const unsafePaths = [
    '../secret.json',
    'v2/seo/%2e%2e/secret.json',
    'v2/seo/%252e%252e/secret.json',
    'v2/seo/sub%2fsecret.json',
    'v2/seo/sub%5csecret.json',
    'v2/seo/summary.json\0.txt',
    'v2/seo/summary%00.json',
    'v2/seo/summary.gen1.json?x=1',
    'v2/seo/summary.gen1.json#frag',
    '//evil.example/v2/seo/summary.json',
    'https://evil.example/v2/seo/summary.json',
  ];
  for (const unsafePath of unsafePaths) {
    assert.equal(isSafeRelativeSummaryPath(unsafePath), false, `Expected path rejection: ${unsafePath}`);
  }
  assert.equal(isSafeRelativeSummaryPath('v2/seo/summary.gen20261223.json'), true);
  assert.equal(isSafeRelativeSummaryPath('/v2/seo/summary.gen20261223.json'), true);

  const requestedUrls: string[] = [];
  const warnings: string[] = [];
  const manifestUnsafePath = sampleV2Manifest({ seoSummaryPath: 'v2/seo/%2e%2e/secret.json' });
  const summary = sampleV2Summary();
  const safeFallback = await fetchHolidayV2SeoSummary({
    cdnBase: 'https://cdn.example.test',
    nowMs: fixedNowMs,
    warnings,
    fetchImpl: (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifestUnsafePath));
      return new Response(JSON.stringify(summary));
    }) as typeof fetch,
  });
  assert.equal(safeFallback?.gen, 'gen20261223');
  assert.deepEqual(requestedUrls, [
    'https://cdn.example.test/manifest.json',
    'https://cdn.example.test/v2/seo/summary.gen20261223.json',
  ]);

  const disabledResult = await fetchHolidayV2SeoSummaryResult({
    cdnBase: 'https://cdn.example.test',
    nowMs: fixedNowMs,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify(sampleV2Manifest({ enabled: false, disabledMessage: 'Przerwa techniczna' })),
      )) as typeof fetch,
  });
  assert.deepEqual(disabledResult, {
    status: 'disabled',
    disabledMessage: 'Przerwa techniczna',
  });

  const minimalDisabledResult = await fetchHolidayV2SeoSummaryResult({
    cdnBase: 'https://cdn.example.test',
    nowMs: fixedNowMs,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ v: 2, enabled: false, disabledMessage: 'Emergency stop' }),
      )) as typeof fetch,
  });
  assert.deepEqual(minimalDisabledResult, {
    status: 'disabled',
    disabledMessage: 'Emergency stop',
  });

  const disabledRequestedUrls: string[] = [];
  const v2DisabledData = await loadSiteData({
    apiBase: 'https://api.example.test',
    holidaysCdnBase: 'https://cdn.example.test',
    today: '2026-12-23',
    nowMs: fixedNowMs,
    fetchImpl: (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      disabledRequestedUrls.push(url);
      if (url === 'https://cdn.example.test/manifest.json') {
        return new Response(
          JSON.stringify(sampleV2Manifest({ enabled: false, disabledMessage: 'Przerwa techniczna' })),
        );
      }
      if (url.includes('/travel/cities')) return new Response(JSON.stringify({ cities: [] }));
      if (url.includes('/travel/events')) {
        return new Response(JSON.stringify({ events: [], has_more: false, next_cursor: null }));
      }
      if (url.includes('/stories/')) {
        return new Response(
          JSON.stringify({ city: 'warszawa', featured: [], newest: [], items: [], count: 0, v: 1, generatedAt: 1 }),
        );
      }
      throw new Error(`Unexpected legacy holiday fallback request: ${url}`);
    }) as typeof fetch,
  });

  assert.equal(v2DisabledData.holidaySummary, null);
  assert.equal(v2DisabledData.holidaysManifest, null);
  assert.deepEqual(v2DisabledData.holidaysByOrigin, {});
  assert.equal(v2DisabledData.holidaysDisabled, true);
  assert.equal(v2DisabledData.holidaysDisabledMessage, 'Przerwa techniczna');
  assert.equal(
    disabledRequestedUrls.some((url) => url.includes('/holidays/')),
    false,
    'V2 disabled state must make zero legacy v1 holiday requests',
  );
  assert.ok(v2DisabledData.fetchWarnings.some((w) => w.includes('Holidays v2 CDN disabled')));

  const disabledPages = generateWakacjePages(v2DisabledData);
  const disabledHubHtml = disabledPages.find((p) => p.path === '/wakacje')?.html ?? '';
  assert.ok(disabledHubHtml.includes('Przerwa techniczna'));
  assert.equal(disabledPages.some((p) => p.section === 'wakacje-region' || p.section === 'wakacje-route'), false);
  assert.equal(disabledPages.some((p) => p.feedItem !== undefined), false);
  const disabledLlms = renderLlmsTxt(disabledPages, v2DisabledData);
  assert.equal(disabledLlms.includes('w aktywnym przeglądzie'), false);
  const disabledCoverage = JSON.parse(renderCoverageJson(disabledPages, v2DisabledData)) as {
    liveCounts: { holidaysOrigins: number; holidaysOffers: number };
  };
  assert.equal(disabledCoverage.liveCounts.holidaysOrigins, 0);
  assert.equal(disabledCoverage.liveCounts.holidaysOffers, 0);
});

test('fetchHolidayV2SeoSummaryResult rejects generation mismatch, stale/invalid timestamps, and malformed slices', async () => {
  const fixedNowMs = Date.parse('2026-12-23T12:00:00Z');
  const manifest = sampleV2Manifest();

  const runValidationCase = async (
    summaryPayload: unknown,
    manifestPayload: unknown = manifest,
  ): Promise<{ result: Awaited<ReturnType<typeof fetchHolidayV2SeoSummaryResult>>; warnings: string[] }> => {
    const warnings: string[] = [];
    const result = await fetchHolidayV2SeoSummaryResult({
      cdnBase: 'https://cdn.example.test',
      nowMs: fixedNowMs,
      warnings,
      fetchImpl: (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifestPayload));
        return new Response(JSON.stringify(summaryPayload));
      }) as typeof fetch,
    });
    return { result, warnings };
  };

  const genMismatch = await runValidationCase(sampleV2Summary({ gen: 'gen-other' }));
  assert.deepEqual(genMismatch.result, { status: 'unavailable' });
  assert.ok(genMismatch.warnings.some((w) => w.includes('generation mismatch')));

  const staleSummary = await runValidationCase(
    sampleV2Summary({ updatedAt: fixedNowMs - 5 * 24 * 60 * 60 * 1000 }),
  );
  assert.deepEqual(staleSummary.result, { status: 'unavailable' });
  assert.ok(staleSummary.warnings.some((w) => w.includes('stale updatedAt')));

  const invalidIsoSummary = await runValidationCase({
    ...sampleV2Summary(),
    updatedAt: 'not-a-valid-iso-date',
  });
  assert.deepEqual(invalidIsoSummary.result, { status: 'unavailable' });
  assert.ok(invalidIsoSummary.warnings.some((w) => w.includes('invalid updatedAt')));

  const overflowTimestamp = await runValidationCase(sampleV2Summary({ updatedAt: 9e15 }));
  assert.deepEqual(overflowTimestamp.result, { status: 'unavailable' });

  const badOriginSlice = await runValidationCase({
    ...sampleV2Summary(),
    byOrigin: { WAW: { offerCount: 'bad', months: [], topOffers: [] } },
  });
  assert.deepEqual(badOriginSlice.result, { status: 'unavailable' });
  assert.ok(badOriginSlice.warnings.some((w) => w.includes('invalid byOrigin')));

  const badRegionSlice = await runValidationCase({
    ...sampleV2Summary(),
    byRegion: {
      'egipt/hurghada': {
        countrySlug: '../evil',
        countryName: 'Egipt',
        regionSlug: 'hurghada',
        regionName: 'Hurghada',
        airports: ['WAW'],
        offerCount: 100,
        hotelCount: 20,
        minPricePln: 1500,
        maxPricePln: 5000,
        allInclusiveMinPricePln: 1700,
        topRating: 4.8,
        months: [],
        topOffers: [],
      },
    },
  });
  assert.deepEqual(badRegionSlice.result, { status: 'unavailable' });
  assert.ok(badRegionSlice.warnings.some((w) => w.includes('invalid byRegion')));

  const badRouteSlice = await runValidationCase({
    ...sampleV2Summary(),
    byAirportCountry: {
      'WAW/egipt': {
        origin: '',
        countrySlug: 'egipt',
        countryName: 'Egipt',
        offerCount: 100,
        hotelCount: 20,
        minPricePln: 1500,
        maxPricePln: 5000,
        allInclusiveMinPricePln: 1700,
        topRating: 4.8,
        months: [],
        topOffers: [],
      },
    },
  });
  assert.deepEqual(badRouteSlice.result, { status: 'unavailable' });
  assert.ok(badRouteSlice.warnings.some((w) => w.includes('invalid byAirportCountry')));

  const badManifestGen = await runValidationCase(
    sampleV2Summary(),
    sampleV2Manifest({ gen: '../evil' }),
  );
  assert.deepEqual(badManifestGen.result, { status: 'unavailable' });
});

test('buildSite offline builds a complete Cloudflare Pages dist directory and supports incremental IndexNow', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'panperyskop-ssg-'));
  const out1 = join(workDir, 'dist-1');
  const out2 = join(workDir, 'dist-2');
  let wakacjeIntro = 'Najtańsze wakacje all inclusive z 17 lotnisk od 1 499 zł.';

  const mockVertical: VerticalGenerator = (data): GeneratedPage[] => {
    const day = data.generatedAt.slice(0, 10);
    return [
      {
        path: '/wakacje',
        html: renderSeoPage({
          path: '/wakacje',
          title: 'Wakacje all inclusive — Pan Peryskop',
          description: wakacjeIntro,
          h1: 'Wakacje all inclusive',
          answerBox: wakacjeIntro,
          breadcrumbs: [{ label: 'Start', href: '/' }, { label: 'Wakacje' }],
          cta: { campaign: 'seo_wakacje', heading: 'Pobierz aplikację', body: 'Wszystkie oferty w telefonie.' },
        }),
        sitemapGroup: 'wakacje',
        lastmod: day,
        changefreq: 'daily',
        priority: 0.9,
        title: 'Wakacje all inclusive',
        summary: wakacjeIntro,
        section: 'wakacje-hub',
      },
      {
        path: '/wakacje/egipt',
        html: renderSeoPage({
          path: '/wakacje/egipt',
          title: 'Wakacje w Egipcie — Pan Peryskop',
          description: 'Oferty do Egiptu.',
          h1: 'Wakacje w Egipcie',
          answerBox: 'Egipt od 1 499 zł za 7 nocy all inclusive.',
          breadcrumbs: [
            { label: 'Start', href: '/' },
            { label: 'Wakacje', href: '/wakacje' },
            { label: 'Egipt' },
          ],
          cta: { campaign: 'seo_wakacje', heading: 'Pobierz aplikację', body: 'Sprawdź ceny Egiptu.' },
        }),
        sitemapGroup: 'wakacje',
        lastmod: day,
        changefreq: 'daily',
        priority: 0.8,
        title: 'Wakacje w Egipcie',
        summary: 'Egipt od 1 499 zł.',
        section: 'wakacje-country',
      },
      {
        path: '/wakacje.md',
        text: renderMarkdownDoc({
          title: 'Wakacje all inclusive',
          canonicalPath: '/wakacje',
          updatedAt: day,
          summary: wakacjeIntro,
          campaign: 'seo_wakacje_md',
          sections: [{ heading: 'Kierunki', bullets: ['Egipt'] }],
        }),
        sitemapGroup: 'wakacje',
        lastmod: day,
        changefreq: 'daily',
        priority: 0.5,
        title: 'Wakacje Markdown',
        summary: 'Wersja Markdown sekcji Wakacje.',
        section: 'wakacje-md',
      },
    ];
  };

  try {
    const deps = createDefaultBuildDeps();
    const report1 = await buildSite({ outDir: out1, offline: true, generators: [mockVertical] }, deps);
    assert.equal(report1.mode, 'offline');
    assert.equal(report1.pagesByGroup.core, 5);
    assert.equal(report1.pagesByGroup.wakacje, 2);
    assert.ok(existsSync(join(out1, 'index.html')));
    assert.ok(existsSync(join(out1, 'en.html')));
    assert.ok(existsSync(join(out1, '404.html')));
    assert.match(readFileSync(join(out1, '404.html'), 'utf8'), /noindex, follow/);
    assert.doesNotMatch(readFileSync(join(out1, 'sitemap-core.xml'), 'utf8'), /\/404/);
    assert.ok(existsSync(join(out1, 'wakacje.html')));
    assert.ok(existsSync(join(out1, 'wakacje', 'egipt.html')));
    assert.ok(!existsSync(join(out1, 'wakacje', 'index.html')));
    assert.ok(existsSync(join(out1, 'wakacje.md')));
    assert.ok(existsSync(join(out1, 'css', 'seo.css')));
    assert.ok(existsSync(join(out1, 'robots.txt')));
    assert.ok(existsSync(join(out1, 'sitemap.xml')));
    assert.ok(existsSync(join(out1, 'sitemap-core.xml')));
    assert.ok(existsSync(join(out1, 'sitemap-wakacje.xml')));
    assert.ok(!existsSync(join(out1, 'sitemap-loty.xml')));
    assert.ok(existsSync(join(out1, 'llms.txt')));
    assert.ok(existsSync(join(out1, 'llms-full.txt')));
    assert.ok(existsSync(join(out1, 'feed.xml')));
    assert.ok(existsSync(join(out1, 'coverage.json')));
    assert.ok(existsSync(join(out1, '_redirects')));
    assert.ok(existsSync(join(out1, '_headers')));
    assert.ok(!existsSync(join(out1, '.DS_Store')));
    assert.ok(!existsSync(join(out1, 'assets', 'hero-a.mp4')));

    wakacjeIntro = 'Zaktualizowane wakacje all inclusive z 17 lotnisk od 1 399 zł.';
    await buildSite(
      {
        outDir: out2,
        offline: true,
        prevManifestPath: report1.manifestPath,
        generators: [mockVertical],
      },
      deps,
    );

    const manifest1 = JSON.parse(readFileSync(report1.manifestPath, 'utf8')) as SeoManifest;
    const manifest2 = JSON.parse(readFileSync(join(out2, '.seo-manifest.json'), 'utf8')) as SeoManifest;
    assert.equal(manifest2.entries['https://panperyskop.app/'].hash, manifest1.entries['https://panperyskop.app/'].hash);
    assert.notEqual(
      manifest2.entries['https://panperyskop.app/wakacje'].hash,
      manifest1.entries['https://panperyskop.app/wakacje'].hash,
    );

    const dry = await runIndexNow(
      {
        manifestPath: join(out2, '.seo-manifest.json'),
        prevManifestPath: report1.manifestPath,
      },
      createDefaultIndexNowDeps(),
    );
    assert.equal(dry.dryRun, true);
    assert.deepEqual(dry.changedUrls, ['https://panperyskop.app/wakacje']);
    assert.equal(dry.submittedCount, 0);

    const submittedBatches: string[][] = [];
    const liveSubmit = await runIndexNow(
      {
        manifestPath: join(out2, '.seo-manifest.json'),
        prevManifestPath: report1.manifestPath,
        dryRun: false,
        batchSize: 1,
      },
      createDefaultIndexNowDeps({
        submitUrls: async (urls) => {
          submittedBatches.push(urls);
          return urls.length;
        },
      }),
    );
    assert.equal(liveSubmit.dryRun, false);
    assert.equal(liveSubmit.submittedCount, 1);
    assert.equal(liveSubmit.batches, 1);
    assert.deepEqual(submittedBatches, [['https://panperyskop.app/wakacje']]);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('buildSite preserves manifest hashes and lastmod across consecutive build days when data is unchanged', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'panperyskop-stable-'));
  const deps = createDefaultBuildDeps();
  const makeOffline = (generatedAt: string) => ({
    generatedAt,
    mode: 'offline' as const,
    holidaysManifest: null,
    holidaysByOrigin: {},
    travelCities: [],
    travelEvents: [],
    localHighlightsByCity: {},
    localSearchByCity: {},
    fetchWarnings: [],
  });
  try {
    const day1 = await buildSite({ outDir: join(workDir, 'd1'), data: makeOffline('2026-12-10T05:30:00Z') }, deps);
    const day2 = await buildSite(
      {
        outDir: join(workDir, 'd2'),
        data: makeOffline('2026-12-11T05:30:00Z'),
        prevManifestPath: day1.manifestPath,
      },
      deps,
    );
    const m1 = JSON.parse(readFileSync(day1.manifestPath, 'utf8')) as SeoManifest;
    const m2 = JSON.parse(readFileSync(day2.manifestPath, 'utf8')) as SeoManifest;
    assert.deepEqual(diffManifestUrls(m2, m1), []);
    assert.equal(m2.entries['https://panperyskop.app/wakacje'].lastmod, '2026-12-10');
    assert.equal(m2.entries['https://panperyskop.app/tanie-loty'].lastmod, '2026-12-10');
    assert.equal(m2.entries['https://panperyskop.app/city-break'].lastmod, '2026-12-10');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('buildEventSchemas propagates isSoldOut to schema.org SoldOut availability', () => {
  const nodes = buildEventSchemas(
    [
      {
        id: 'ev-1',
        cityId: 'poznan',
        cityName: 'Poznań',
        title: 'Wyprzedany stand-up',
        eventDate: '2026-12-13',
        showtime: '19:30',
        venue: 'Scena na Piętrze',
        primaryTag: 'komedia',
        tags: ['komedia'],
        sourceKey: 'kupbilecik',
        sourceLabel: 'KupBilecik',
        isFeatured: false,
        isSoldOut: true,
        rankScore: 80,
      },
      {
        id: 'ev-2',
        cityId: 'poznan',
        cityName: 'Poznań',
        title: 'Dostępny koncert',
        eventDate: '2026-12-14',
        showtime: '20:00',
        venue: 'Tama',
        primaryTag: 'muzyka',
        tags: ['muzyka'],
        sourceKey: 'going',
        sourceLabel: 'Going',
        isFeatured: true,
        isSoldOut: false,
        rankScore: 95,
      },
    ],
    '/wydarzenia/poznan',
  ) as Array<Record<string, unknown>>;

  assert.equal(nodes.length, 2);
  assert.deepEqual(nodes[0].offers, {
    '@type': 'Offer',
    url: 'https://panperyskop.app/wydarzenia/poznan',
    availability: 'https://schema.org/SoldOut',
  });
  assert.equal('offers' in nodes[1], false);
});
