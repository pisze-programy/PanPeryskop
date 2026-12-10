import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RestaurantEntry } from '../../../seed/manual/restaurants';
import { resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildMichelinDataset, MICHELIN_DISCLAIMER_PL } from './data';
import { generateMichelinPages } from './index';
import { renderMichelinHubPage } from './pages';

function makeSiteData(mode: 'offline' | 'live'): LiveSiteData {
  return {
    generatedAt: '2026-12-10T06:00:00Z',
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

function extractJsonLdBlocks(html: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

function stripJsonLdScripts(html: string): string {
  return html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
}

function assertUniquePaths(pages: readonly GeneratedPage[]): void {
  const paths = new Set(pages.map((page) => page.path));
  const files = new Set(pages.map((page) => resolveOutputFilePath(page)));
  assert.equal(paths.size, pages.length);
  assert.equal(files.size, pages.length);
}

function assertExternalLinkHasRel(anchorHtml: string): void {
  if (!anchorHtml.includes('target="_blank"')) return;
  assert.ok(anchorHtml.includes('rel="noopener noreferrer"'), `missing rel on ${anchorHtml}`);
  assert.ok(!anchorHtml.toLowerCase().includes('michelin.com'), `forbidden michelin.com link: ${anchorHtml}`);
}

function assertRestaurantNodeIsFactualOnly(node: Record<string, unknown>): void {
  assert.equal(node.openingHours, undefined);
  assert.equal(node.openingHoursSpecification, undefined);
  assert.equal(node.acceptsReservations, undefined);
  assert.equal(node.hasMenu, undefined);
  if (typeof node.url === 'string') {
    assert.ok(!node.url.toLowerCase().includes('michelin.com'));
  }
}

function assertPageLegalGuardrails(page: GeneratedPage): void {
  const content = page.html ?? page.text ?? '';
  assert.ok(content.includes(MICHELIN_DISCLAIMER_PL), `missing disclaimer on ${page.path}`);
  assert.ok(!content.toLowerCase().includes('guide.michelin.com'), `forbidden guide.michelin.com on ${page.path}`);
  assert.ok(!content.includes('Selected Restaurants'), `forbidden Selected Restaurants on ${page.path}`);
  assert.ok(!/[★⭐☆✦]/.test(content), `forbidden star glyph on ${page.path}`);
  assert.ok(!content.toLowerCase().includes('bibendum'), `forbidden trademark mark on ${page.path}`);
  assert.ok(!/rezerwuj|rezerwacj|opentable|thefork|zenchef/i.test(content), `forbidden booking copy on ${page.path}`);
  if (!page.html) return;
  const anchors = page.html.match(/<a\s[^>]+>/g) ?? [];
  for (const anchor of anchors) assertExternalLinkHasRel(anchor);
  const schemas = extractJsonLdBlocks(page.html);
  const restaurants = schemas.filter((node) => node['@type'] === 'Restaurant');
  assert.ok(restaurants.length > 0, `expected Restaurant JSON-LD on ${page.path}`);
  for (const node of restaurants) assertRestaurantNodeIsFactualOnly(node);
}

test('generateMichelinPages produces 1 hub, 6 multi-restaurant city pages, and 1 markdown doc offline', () => {
  const pages = generateMichelinPages(makeSiteData('offline'));

  assert.equal(pages.length, 8);
  assertUniquePaths(pages);
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'wydarzenia');
  }

  const cityPaths = pages
    .filter((page) => page.section === 'michelin-city')
    .map((page) => page.path)
    .sort();
  assert.deepEqual(cityPaths, [
    '/restauracje-michelin/bialystok',
    '/restauracje-michelin/gdansk',
    '/restauracje-michelin/krakow',
    '/restauracje-michelin/poznan',
    '/restauracje-michelin/warszawa',
    '/restauracje-michelin/wroclaw',
  ]);
  assert.equal(pages.find((page) => page.path === '/restauracje-michelin/sopot'), undefined);
  assert.equal(pages.find((page) => page.path === '/restauracje-michelin/zakopane'), undefined);

  const hub = pages.find((page) => page.path === '/restauracje-michelin');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('ct=seo_michelin&amp;mt=8'));
  assert.ok(hub.html.includes('49 wyróżnionych restauracji'));
  assert.ok(hub.html.includes('Bottiglieria 1881'));
  assert.ok(hub.html.includes('2 gwiazdki'));
  assert.ok(hub.html.includes('1 gwiazdka'));
  assert.ok(hub.html.includes('Bib Gourmand'));
  assert.ok(hub.html.includes('Zakopane'));
  assert.ok(hub.html.includes('Sopot'));
  assert.ok(hub.html.indexOf('Bottiglieria 1881') < hub.html.indexOf('Arco by Paco Pérez'));
  assert.ok(hub.html.indexOf('Arco by Paco Pérez') < hub.html.indexOf('AHAAN'));

  const hubSchemas = extractJsonLdBlocks(hub.html);
  assert.equal(hubSchemas.filter((node) => node['@type'] === 'Restaurant').length, 49);
  assert.ok(hubSchemas.some((node) => node['@type'] === 'ItemList'));

  const warszawa = pages.find((page) => page.path === '/restauracje-michelin/warszawa');
  assert.ok(warszawa?.html);
  assert.ok(warszawa.html.includes('<h1>Restauracje Michelin w Warszawie</h1>'));
  assert.ok(warszawa.html.includes('/wydarzenia/warszawa'));
  assert.ok(warszawa.html.includes('/tanie-loty-z-warszawy'));
  assert.equal(extractJsonLdBlocks(warszawa.html).filter((node) => node['@type'] === 'Restaurant').length, 14);

  const krakow = pages.find((page) => page.path === '/restauracje-michelin/krakow');
  assert.ok(krakow?.html);
  assert.ok(krakow.html.includes('/wydarzenia/krakow'));
  assert.ok(krakow.html.includes('/tanie-loty-z-krakowa'));
  assert.equal(extractJsonLdBlocks(krakow.html).filter((node) => node['@type'] === 'Restaurant').length, 6);

  const bialystok = pages.find((page) => page.path === '/restauracje-michelin/bialystok');
  assert.ok(bialystok?.html);
  assert.ok(bialystok.html.includes('obejmuje 2 lokale'));
  assert.ok(!bialystok.html.includes('2 lokali'));

  const md = pages.find((page) => page.path === '/restauracje-michelin.md');
  assert.equal(md?.filePath, 'restauracje-michelin.md');
  assert.ok(md?.text?.includes('Bottiglieria 1881'));
  assert.ok(md?.text?.includes('https://panperyskop.app/restauracje-michelin/warszawa'));
});

test('generateMichelinPages enforces every legal guardrail from restaurants-eu.md §7 and §10', () => {
  const pages = generateMichelinPages(makeSiteData('live'));
  for (const page of pages) assertPageLegalGuardrails(page);
});

test('buildMichelinDataset rejects Selected Restaurants, michelin.com URLs, and javascript XSS payloads', () => {
  const untrusted: RestaurantEntry[] = [
    {
      id: 'selected-excluded',
      name: 'Selected Place',
      city: 'Warszawa',
      address: 'ul. Testowa 1, Warszawa',
      award: 'Selected Restaurants',
      cuisine: 'Kuchnia nowoczesna',
      lat: 52.23,
      lng: 21.01,
      website: 'https://example.com',
    },
    {
      id: 'xss-place',
      name: 'Bistro <script>alert(1)</script>',
      city: 'Poznań',
      address: 'ul. Testowa 2, Poznań',
      award: 'bib',
      cuisine: 'Kuchnia <b>test</b>',
      lat: 52.4,
      lng: 16.92,
      website: 'javascript:alert(1)',
    },
    {
      id: 'michelin-url-place',
      name: 'Official Guide Link Test',
      city: 'Kraków',
      address: 'ul. Testowa 3, Kraków',
      award: '1*',
      cuisine: 'Kuchnia polska',
      lat: 50.06,
      lng: 19.94,
      website: 'https://guide.michelin.com/pl/en/restaurant',
    },
  ];
  const dataset = buildMichelinDataset('2026-12-10T06:00:00Z', untrusted);
  assert.equal(dataset.restaurants.length, 2);
  assert.equal(dataset.restaurants.find((r) => r.id === 'selected-excluded'), undefined);
  assert.equal(dataset.restaurants.find((r) => r.id === 'xss-place')?.websiteUrl, null);
  assert.equal(dataset.restaurants.find((r) => r.id === 'michelin-url-place')?.websiteUrl, null);

  const hub = renderMichelinHubPage(dataset);
  assert.ok(hub.html);
  const bodyOnly = stripJsonLdScripts(hub.html);
  assert.ok(!bodyOnly.includes('<script>alert(1)</script>'));
  assert.ok(bodyOnly.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!hub.html.includes('javascript:alert(1)'));
  assert.ok(!hub.html.includes('guide.michelin.com'));
});
