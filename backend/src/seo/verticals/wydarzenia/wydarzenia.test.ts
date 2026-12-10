import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalogue } from '../../../travel/catalogue';
import { resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { generateWydarzeniaPages } from './index';

function extractJsonLdBlocks(html: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

function makeBaseData(mode: 'offline' | 'live'): LiveSiteData {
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

function assertUniquePaths(pages: readonly GeneratedPage[]): void {
  const paths = new Set(pages.map((page) => page.path));
  const files = new Set(pages.map((page) => resolveOutputFilePath(page)));
  assert.equal(paths.size, pages.length);
  assert.equal(files.size, pages.length);
}

test('generateWydarzeniaPages offline builds 1 hub, 13 cities, 6 categories, and 1 markdown doc', () => {
  const data = makeBaseData('offline');
  const pages = generateWydarzeniaPages(data);
  const catalogueCities = buildCatalogue(data.generatedAt).cities;

  assert.equal(catalogueCities.length, 13);
  assert.equal(pages.length, 21);
  assertUniquePaths(pages);
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'wydarzenia');
  }

  const hub = pages.find((page) => page.path === '/wydarzenia');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('ct=seo_wydarzenia&amp;mt=8'));
  assert.ok(hub.html.includes('/wydarzenia/koncerty'));
  assert.ok(hub.html.includes('/wydarzenia/teatr'));
  assert.ok(hub.html.includes('/wydarzenia/komedia'));
  assert.ok(hub.html.includes('/wydarzenia/biegi'));
  assert.ok(hub.html.includes('/wydarzenia/kino'));
  assert.ok(hub.html.includes('/wydarzenia/meetup'));
  assert.ok(hub.html.includes('/mecze-wyjazdowe'));
  assert.ok(hub.html.includes('/biegi-w-europie'));
  assert.ok(hub.html.includes('/restauracje-michelin'));
  assert.ok(hub.html.includes('/tanie-loty'));
  assert.ok(hub.html.includes('/wakacje'));
  assert.ok(hub.html.includes('Helios'));
  assert.ok(hub.html.includes('MaratonyPolskie'));
  assert.ok(extractJsonLdBlocks(hub.html).some((node) => node['@type'] === 'CollectionPage'));

  const poznan = pages.find((page) => page.path === '/wydarzenia/poznan');
  assert.ok(poznan?.html);
  assert.ok(poznan.html.includes('<h1>Wydarzenia w Poznaniu</h1>'));
  assert.ok(poznan.html.includes('/tanie-loty-z-poznania'));
  assert.ok(poznan.html.includes('/wakacje/z-poznania'));
  assert.ok(poznan.html.includes('/restauracje-michelin/poznan'));

  const wroclaw = pages.find((page) => page.path === '/wydarzenia/wroclaw');
  assert.ok(wroclaw?.html?.includes('<h1>Wydarzenia we Wrocławiu</h1>'));

  const szczecin = pages.find((page) => page.path === '/wydarzenia/szczecin');
  assert.ok(szczecin?.html?.includes('<h1>Wydarzenia w Szczecinie</h1>'));
  assert.ok(szczecin?.html?.includes('Tanie loty ze Szczecina (SZZ)'));
  assert.ok(szczecin?.html?.includes('Wakacje ze Szczecina'));
  assert.ok(szczecin?.html?.includes('/wakacje/z-szczecina'));

  const md = pages.find((page) => page.path === '/wydarzenia.md');
  assert.equal(md?.filePath, 'wydarzenia.md');
  assert.ok(md?.text?.includes('# Wydarzenia w 13 miastach Polski'));
  assert.ok(md?.text?.includes('https://panperyskop.app/wydarzenia/warszawa'));
});

test('generateWydarzeniaPages live renders highlights, weekend table, Event JSON-LD, feed items, and escapes XSS', () => {
  const data = makeBaseData('live');
  data.localHighlightsByCity.poznan = {
    city: 'poznan',
    generatedAt: Date.parse('2026-12-10T06:00:00Z'),
    featured: [
      {
        id: 'ev-concert-1',
        description: 'Koncert <script>alert(1)</script>: 20:00, Tama, Poznań',
        category: 'event',
        event_date: '2026-12-12',
        created_at: Date.parse('2026-12-09T10:00:00Z'),
        lat: 52.4064,
        lng: 16.9252,
        link_url: 'https://goingapp.pl/test',
        is_sold_out: false,
        showtimes: ['20:00'],
        tags: ['muzyka'],
        source: 'going-123',
        meta: null,
        distinction: null,
      },
      {
        id: 'rest-skip-1',
        description: 'Muga — Kuchnia nowoczesna · ul. Krysiewicza 5, Poznań',
        category: 'food',
        event_date: null,
        created_at: Date.parse('2026-12-09T10:00:00Z'),
        lat: 52.4038,
        lng: 16.9288,
        link_url: 'https://restauracjamuga.pl',
        is_sold_out: false,
        showtimes: null,
        tags: ['restauracje'],
        source: 'restaurant',
        meta: null,
        distinction: '1*',
      },
    ],
    newest: [
      {
        id: 'ev-past-skip',
        description: 'Stary koncert: 19:00, Blue Note, Poznań',
        category: 'event',
        event_date: '2026-12-01',
        created_at: Date.parse('2026-12-01T10:00:00Z'),
        lat: 52.4064,
        lng: 16.9252,
        link_url: null,
        is_sold_out: false,
        showtimes: ['19:00'],
        tags: ['muzyka'],
        source: 'ebilet',
        meta: null,
        distinction: null,
      },
    ],
  };
  data.localSearchByCity.poznan = {
    city: 'poznan',
    v: 1,
    generatedAt: Date.parse('2026-12-10T06:00:00Z'),
    count: 25,
    items: [
      {
        id: 'ev-concert-1',
        ds: 'Koncert <script>alert(1)</script>: 20:00, Tama, Poznań',
        d: '2026-12-12',
        tm: ['20:00'],
        tg: ['muzyka'],
        s: 'going',
        th: null,
        so: 0,
        rk: 95,
        fl: 1,
        sc: 2,
        fs: null,
        lu: 'Klub Tama',
        ar: null,
      },
      {
        id: 'ev-standup-2',
        ds: 'Wieczór Stand-up: 19:30, Scena na Piętrze, Poznań',
        d: '2026-12-13',
        tm: ['19:30'],
        tg: ['komedia'],
        s: 'kupbilecik',
        th: null,
        so: 1,
        rk: 80,
        fl: 0,
        sc: 1,
        fs: null,
        lu: 'Scena na Piętrze',
        ar: null,
      },
    ],
  };
  data.localHighlightsByCity.warszawa = {
    city: 'warszawa',
    generatedAt: Date.parse('2026-12-10T06:00:00Z'),
    featured: [
      {
        id: 'ev-waw-1',
        description: 'Bieg Mikołajkowy: 10:00, Park Skaryszewski, Warszawa',
        category: 'event',
        event_date: '2026-12-13',
        created_at: Date.parse('2026-12-09T10:00:00Z'),
        lat: 52.24,
        lng: 21.05,
        link_url: null,
        is_sold_out: false,
        showtimes: ['10:00'],
        tags: ['biegi'],
        source: 'maratonypolskie',
        meta: null,
        distinction: null,
      },
    ],
    newest: [],
  };

  const pages = generateWydarzeniaPages(data);
  assertUniquePaths(pages);

  const poznan = pages.find((page) => page.path === '/wydarzenia/poznan');
  assert.ok(poznan?.html);
  assert.ok(!poznan.html.includes('<script>alert(1)</script>'));
  assert.ok(poznan.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(poznan.html.includes('Najbliższy weekend w Poznaniu'));
  assert.ok(poznan.html.includes('Wieczór Stand-up'));
  assert.ok(poznan.html.includes('Wyprzedane'));
  assert.ok(!poznan.html.includes('Stary koncert'));
  assert.ok(!poznan.html.includes('ul. Krysiewicza 5'));

  const poznanSchemas = extractJsonLdBlocks(poznan.html);
  const musicSchema = poznanSchemas.find((node) => node['@type'] === 'MusicEvent');
  assert.ok(musicSchema);
  assert.equal(musicSchema.startDate, '2026-12-12T20:00:00');

  const concerts = pages.find((page) => page.path === '/wydarzenia/koncerty');
  assert.ok(concerts?.html?.includes('Going'));
  assert.ok(concerts?.html?.includes('/wydarzenia/poznan'));

  const runs = pages.find((page) => page.path === '/wydarzenia/biegi');
  assert.ok(runs?.html?.includes('Bieg Mikołajkowy'));
  assert.ok(runs?.html?.includes('/biegi-w-europie'));

  const feedPages = pages.filter((page) => page.feedItem !== undefined);
  assert.ok(feedPages.length >= 1 && feedPages.length <= 5);
  assert.ok(pages.find((page) => page.path === '/wydarzenia')?.feedItem);
});
