import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CITY_ENTRIES, type CityView } from '../../../travel/cities';
import type { HolidayV2SeoSummary } from '../../../config/holidays';
import type { TravelEventRow } from '../../../travel/reachability';
import { resolveOutputFilePath } from '../../domain/paths';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildCityBreakSnapshot } from './data';
import { generateCityBreakPages } from './index';

function makeOfflineData(generatedAt = '2026-06-15T06:00:00Z'): LiveSiteData {
  return {
    generatedAt,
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

function makeSeason(): CityView['season'] {
  const temps = [8.2, 9.5, 12.1, 15.6, 20.4, 24.8, 27.6, 27.9, 23.1, 18.4, 13.0, 9.4];
  const crowds = [0.55, 0.62, 0.85, 1.05, 1.15, 1.35, 1.55, 1.6, 1.2, 1.0, 0.7, 0.65];
  return temps.map((tempC, idx) => ({
    month: idx + 1,
    nights: Math.round(crowds[idx] * 500_000),
    index: crowds[idx],
    tempC,
    precipMm: idx >= 5 && idx <= 7 ? 0.5 : 2.1,
    sun: idx >= 4 && idx <= 8 ? 6.4 : 2.8,
    weather: idx >= 4 && idx <= 8 ? 0 : 1,
  }));
}

function makeLiveCityView(cityId: string): CityView {
  const entry = CITY_ENTRIES.find((item) => item.id === cityId);
  assert.ok(entry, `Expected ${cityId} in CITY_ENTRIES`);
  return {
    ...entry,
    reachable: true,
    scheduleConfirmed: true,
    connections: [{ iata: entry.airports[0] ?? 'FCO', carriers: ['ryanair'] }],
    season: makeSeason(),
  };
}

function extractJsonLdObjects(html: string): Array<Record<string, unknown>> {
  const matches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return matches.map((match) => JSON.parse(match[1]) as Record<string, unknown>);
}

function assertCityBreakInvariants(pages: readonly GeneratedPage[]): void {
  const seenPaths = new Set<string>();
  const seenFiles = new Set<string>();
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'citybreak');
    assert.ok(!seenPaths.has(page.path), `Duplicate path: ${page.path}`);
    seenPaths.add(page.path);
    const filePath = resolveOutputFilePath(page);
    assert.ok(!seenFiles.has(filePath), `Duplicate filePath: ${filePath}`);
    seenFiles.add(filePath);
    const content = page.html ?? page.text ?? '';
    assert.ok(content.length > 200, `Empty page content: ${page.path}`);
    assert.ok(!content.includes('/media/partners/'), `Dead media link on ${page.path}`);
    assert.ok(!content.includes('\r'), `Raw CR character on ${page.path}`);
  }
}

test('generateCityBreakPages offline builds hub, all 322 unique city guides, and markdown companion', () => {
  const pages = generateCityBreakPages(makeOfflineData());
  assert.equal(pages.length, 1 + CITY_ENTRIES.length + 1);
  assertCityBreakInvariants(pages);

  const byPath = new Map(pages.map((page) => [page.path, page]));
  const hub = byPath.get('/city-break');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('322'));
  assert.ok(hub.html.includes('50 krajów'));
  assert.ok(hub.html.includes('href="/city-break.md"'));
  assert.ok(hub.html.includes('href="/tanie-loty"'));
  assert.ok(hub.html.includes('href="/wakacje"'));
  assert.ok(hub.html.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));
  assert.ok(hub.html.includes('ct=seo_citybreak&amp;mt=8'));
  assert.ok(hub.html.includes('Słoneczne kierunki południowej Europy'));

  const hubSchemas = extractJsonLdObjects(hub.html);
  const hubTypes = new Set(hubSchemas.map((node) => String(node['@type'])));
  assert.ok(hubTypes.has('CollectionPage'));
  assert.ok(hubTypes.has('ItemList'));
  assert.ok(hubTypes.has('FAQPage'));

  for (const entry of CITY_ENTRIES) {
    const cityPath = `/city-break/${entry.id}`;
    const cityPage = byPath.get(cityPath);
    assert.ok(cityPage?.html, `Missing city page ${cityPath}`);
    assert.ok(hub.html.includes(`href="${cityPath}"`), `Hub missing crawl link to ${cityPath}`);
  }

  const rome = byPath.get('/city-break/rome-italy');
  assert.ok(rome?.html);
  assert.ok(rome.html.includes('Rzym'));
  assert.ok(rome.html.includes('Włochy'));
  assert.ok(rome.html.includes('Wynajem auta'));
  assert.ok(rome.html.includes('Przechowalnia bagażu'));
  assert.ok(rome.html.includes('Bezpośrednie loty z Polski'));
  assert.ok(rome.html.includes('Praktyczne informacje o mieście'));
  assert.ok(rome.html.includes('Miasta w pobliżu'));
  assert.ok(rome.html.includes('href="/tanie-loty-z-'));
  assert.ok(!rome.html.includes('Pogoda i tłumy w ciągu roku'));

  const romeSchemas = extractJsonLdObjects(rome.html);
  const destination = romeSchemas.find((node) => node['@type'] === 'TouristDestination');
  assert.ok(destination);
  assert.equal(destination.name, 'Rzym');

  const brussels = byPath.get('/city-break/brussels-belgium');
  assert.ok(brussels?.html?.includes('Bruksela — przewodnik city-break'));
  assert.ok(!brussels?.html?.includes('Region Stołeczny Brukseli'));

  const poznan = byPath.get('/city-break/poznan-poland');
  assert.ok(poznan?.html?.includes('Poznań — przewodnik city-break'));

  const md = byPath.get('/city-break.md');
  assert.ok(md?.text);
  assert.equal(md.filePath, 'city-break.md');
  assert.ok(md.text.includes('ct=seo_citybreak_md&mt=8'));
  assert.ok(md.text.includes('https://panperyskop.app/city-break/'));
});

test('generateCityBreakPages live mode renders 12-month weather/crowds, upcoming events, Event JSON-LD, and escapes XSS', () => {
  const romeEntry = CITY_ENTRIES.find((item) => item.id === 'rome-italy');
  assert.ok(romeEntry);

  const mockEvents: TravelEventRow[] = [
    {
      provider: 'espn',
      external_id: 'match-1',
      title: 'AS Roma vs AC Milan <script>alert(1)</script>',
      lat: romeEntry.lat + 0.02,
      lng: romeEntry.lng + 0.02,
      city: 'Rome',
      country: 'Italy',
      start_ms: Date.parse('2026-07-12T18:00:00Z'),
      tag: 'pilka-nozna',
      link: 'https://example.com/match-1',
    },
    {
      provider: 'worldsmarathons',
      external_id: 'run-1',
      title: 'Rome Half Marathon',
      lat: romeEntry.lat,
      lng: romeEntry.lng,
      city: 'Rome',
      country: 'Italy',
      start_ms: Date.parse('2026-08-05T07:00:00Z'),
      tag: 'biegi',
      link: 'javascript:alert(1)',
    },
    {
      provider: 'espn',
      external_id: 'past-match',
      title: 'Past Match Should Be Filtered',
      lat: romeEntry.lat,
      lng: romeEntry.lng,
      city: 'Rome',
      country: 'Italy',
      start_ms: Date.parse('2026-05-01T18:00:00Z'),
      tag: 'pilka-nozna',
      link: 'https://example.com/past',
    },
  ];

  const liveData: LiveSiteData = {
    ...makeOfflineData('2026-06-15T06:00:00Z'),
    mode: 'live',
    travelCities: [makeLiveCityView('rome-italy'), makeLiveCityView('barcelona-spain')],
    travelEvents: mockEvents,
  };

  const pages = generateCityBreakPages(liveData);
  assertCityBreakInvariants(pages);

  const byPath = new Map(pages.map((page) => [page.path, page]));
  const hub = byPath.get('/city-break');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('Najcieplejsze kierunki na city-break w czerwcu'));
  assert.ok(hub.html.includes('24,8°C'));

  const rome = byPath.get('/city-break/rome-italy');
  assert.ok(rome?.html);
  assert.ok(rome.html.includes('Pogoda i tłumy w ciągu roku — Rzym (12 miesięcy)'));
  assert.ok(rome.html.includes('Styczeń'));
  assert.ok(rome.html.includes('Grudzień'));
  assert.ok(rome.html.includes('Szczyt sezonu'));
  assert.ok(rome.html.includes('Spokojnie'));
  assert.ok(rome.html.includes('Nadchodzące mecze i biegi w mieście Rzym'));
  assert.ok(rome.html.includes('AS Roma vs AC Milan &lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!rome.html.includes('<script>alert(1)</script>'));
  assert.ok(!rome.html.includes('javascript:alert(1)'));
  assert.ok(!rome.html.includes('Past Match Should Be Filtered'));
  assert.ok(rome.html.includes('Rome Half Marathon'));

  const romeSchemas = extractJsonLdObjects(rome.html);
  const events = romeSchemas.filter((node) => node['@type'] === 'SportsEvent');
  assert.equal(events.length, 2);
  const runEvent = events.find((node) => node.name === 'Rome Half Marathon');
  assert.ok(runEvent);
  assert.equal(runEvent.offers, undefined);
});

test('buildCityBreakSnapshot excludes distant cross-city airports and uses Polish exonyms', () => {
  const snapshot = buildCityBreakSnapshot(makeOfflineData());

  const kaliningrad = snapshot.cityById.get('kaliningrad-russia');
  assert.ok(kaliningrad);
  assert.equal(kaliningrad.directOriginCount, 0);

  const sarajevo = snapshot.cityById.get('sarajevo-bosnia');
  assert.ok(sarajevo);
  assert.equal(sarajevo.directOriginCount, 0);

  const bologna = snapshot.cityById.get('bologna-italy');
  assert.ok(bologna);
  const bolognaDests = new Set(bologna.directFlights.map((flight) => flight.destIata));
  assert.deepEqual([...bolognaDests], ['BLQ']);

  const monaco = snapshot.cityById.get('monaco-monaco');
  assert.ok(monaco);
  const monacoDests = new Set(monaco.directFlights.map((flight) => flight.destIata));
  assert.deepEqual([...monacoDests], ['NCE']);

  const varna = snapshot.cityById.get('varna-bulgaria');
  assert.ok(varna);
  assert.equal(varna.namePl, 'Warna');
});

test('generateCityBreakPages reflects dynamic holidaySummary activeSources on Wakacje cross-link card', () => {
  const holidaySummary: HolidayV2SeoSummary = {
    v: 2,
    gen: 'g-cb',
    updatedAt: Date.parse('2026-06-15T05:00:00Z'),
    totalOffers: 420_000,
    totalHotels: 19_000,
    activeOrigins: 17,
    activeSources: ['fly.pl', 'r.pl'],
    overall: {
      offerCount: 420_000,
      hotelCount: 19_000,
      minPricePln: 1299,
      maxPricePln: 14_000,
      allInclusiveMinPricePln: 1599,
      topRating: 4.8,
      months: [],
      topOffers: [],
    },
    byOrigin: {},
    byCountry: {},
    byTheme: {},
  };
  const pages = generateCityBreakPages({ ...makeOfflineData(), mode: 'live', holidaySummary });
  const hub = pages.find((page) => page.path === '/city-break');
  assert.ok(hub?.html?.includes('Fly.pl i Rainbow'));
  assert.ok(!hub?.html?.includes('Dreamtours.pl'));
});
