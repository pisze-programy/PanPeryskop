import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import type { HolidayV2SeoSummary } from '../../../config/holidays';
import { destinationsFrom } from '../../../travel/airports';
import { CITY_ENTRIES, type CityView } from '../../../travel/cities';
import { resolveOutputFilePath } from '../../domain/paths';
import { polishCountry } from '../../domain/polish';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildLotySnapshot } from './data';
import { generateLotyPages } from './index';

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

function makeLiveCityWithSeason(cityId: string): CityView {
  const entry = CITY_ENTRIES.find((item) => item.id === cityId);
  assert.ok(entry, `Expected city ${cityId} in CITY_ENTRIES`);
  return {
    ...entry,
    reachable: true,
    scheduleConfirmed: true,
    connections: [{ iata: entry.airports[0] ?? 'FCO', carriers: ['ryanair', 'wizzair'] }],
    season: Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      nights: 100_000,
      index: idx === 5 ? 1.1 : 0.9,
      tempC: idx === 5 ? 24.4 : 16.0,
      precipMm: 0.9,
      sun: 6.2,
      weather: 0,
    })),
  };
}

function extractJsonLdObjects(html: string): Array<Record<string, unknown>> {
  const matches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return matches.map((match) => JSON.parse(match[1]) as Record<string, unknown>);
}

function assertPageInvariants(pages: readonly GeneratedPage[]): void {
  const seenPaths = new Set<string>();
  const seenFiles = new Set<string>();
  for (const page of pages) {
    assert.equal(page.sitemapGroup, 'loty');
    assert.ok(!seenPaths.has(page.path), `Duplicate path: ${page.path}`);
    seenPaths.add(page.path);
    const filePath = resolveOutputFilePath(page);
    assert.ok(!seenFiles.has(filePath), `Duplicate output file: ${filePath}`);
    seenFiles.add(filePath);
    const content = page.html ?? page.text ?? '';
    assert.ok(content.length > 200, `Empty content for ${page.path}`);
    assert.ok(!content.includes('/media/partners/'), `Dead media link on ${page.path}`);
    assert.ok(!content.includes('\r'), `Raw CR character on ${page.path}`);
  }
}

test('generateLotyPages offline covers hub, all 14 airports, all 14 connections pages, and markdown companion', () => {
  const pages = generateLotyPages(makeOfflineData());
  assert.equal(pages.length, 1 + FLIGHT_AIRPORT_LINKS.length * 2 + 1);
  assertPageInvariants(pages);

  const byPath = new Map(pages.map((page) => [page.path, page]));
  const hub = byPath.get('/tanie-loty');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('https://panperyskop.app/tanie-loty'));
  assert.ok(hub.html.includes('href="/wakacje"'));
  assert.ok(hub.html.includes('Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl'));
  assert.ok(hub.html.includes('href="/city-break"'));
  assert.ok(hub.html.includes('href="/tanie-loty.md"'));
  assert.ok(hub.html.includes('ct=seo_loty&amp;mt=8'));

  const hubSchemas = extractJsonLdObjects(hub.html);
  const hubTypes = new Set(hubSchemas.map((node) => String(node['@type'])));
  assert.ok(hubTypes.has('Organization'));
  assert.ok(hubTypes.has('BreadcrumbList'));
  assert.ok(hubTypes.has('FAQPage'));
  assert.ok(hubTypes.has('CollectionPage'));
  assert.ok(hubTypes.has('ItemList'));

  for (const airport of FLIGHT_AIRPORT_LINKS) {
    const originPath = `/${airport.slug}`;
    const connPath = `/${airport.slug}/polaczenia`;
    const originPage = byPath.get(originPath);
    const connPage = byPath.get(connPath);
    assert.ok(originPage?.html, `Missing origin page ${originPath}`);
    assert.ok(connPage?.html, `Missing connections page ${connPath}`);
    assert.ok(hub.html.includes(`href="${originPath}"`), `Hub missing link to ${originPath}`);
    assert.ok(originPage.html.includes(`href="${connPath}"`), `Origin missing link to ${connPath}`);
    const wakacjeSuffix = airport.slug.replace(/^tanie-loty-/, '');
    assert.ok(
      originPage.html.includes(`href="/wakacje/${wakacjeSuffix}"`),
      `Origin ${originPath} missing cross-link to /wakacje/${wakacjeSuffix}`,
    );
    const originSchemas = extractJsonLdObjects(originPage.html);
    assert.ok(originSchemas.some((node) => node['@type'] === 'CollectionPage'));
    assert.ok(originSchemas.some((node) => node['@type'] === 'ItemList'));
    const connSchemas = extractJsonLdObjects(connPage.html);
    assert.ok(connSchemas.some((node) => node['@type'] === 'ItemList'));
  }

  const md = byPath.get('/tanie-loty.md');
  assert.ok(md?.text);
  assert.equal(md.filePath, 'tanie-loty.md');
  assert.ok(md.text.includes('ct=seo_loty_md&mt=8'));
  assert.ok(md.text.includes('https://panperyskop.app/tanie-loty-z-poznania'));
  assert.ok(md.text.includes('https://panperyskop.app/tanie-loty-z-radomia'));
});

test('generateLotyPages handles Szczecin grammar, single-carrier airports, and complete connections list', () => {
  const pages = generateLotyPages(makeOfflineData());
  const byPath = new Map(pages.map((page) => [page.path, page]));

  const szczecin = byPath.get('/tanie-loty-z-szczecina');
  assert.ok(szczecin?.html?.includes('Tanie loty ze Szczecina'));

  const radom = byPath.get('/tanie-loty-z-radomia');
  assert.ok(radom?.html?.includes('obsługuje Wizz Air'));

  const lodz = byPath.get('/tanie-loty-z-lodzi');
  assert.ok(lodz?.html?.includes('obsługuje Ryanair'));

  const poznanConn = byPath.get('/tanie-loty-z-poznania/polaczenia');
  assert.ok(poznanConn?.html);
  for (const dest of destinationsFrom('POZ')) {
    assert.ok(
      poznanConn.html.includes(`(${dest.iata})`),
      `Expected ${dest.iata} on /tanie-loty-z-poznania/polaczenia`,
    );
  }
});

test('generateLotyPages enriches cards with live travelCities weather data when present', () => {
  const liveData: LiveSiteData = {
    ...makeOfflineData('2026-06-15T06:00:00Z'),
    mode: 'live',
    travelCities: [makeLiveCityWithSeason('rome-italy'), makeLiveCityWithSeason('london-united-kingdom')],
  };
  const pages = generateLotyPages(liveData);
  assertPageInvariants(pages);
  const hub = pages.find((page) => page.path === '/tanie-loty');
  assert.ok(hub?.html);
  assert.ok(hub.html.includes('śr. 24°C w czerwcu'));
});

test('buildLotySnapshot maps every destination airport to its own city in the same country and formats Polish cleanly', () => {
  const data = makeOfflineData();
  const snapshot = buildLotySnapshot(data);
  const cityCountryById = new Map(CITY_ENTRIES.map((city) => [city.id, polishCountry(city.country)]));
  const routesByIata = new Map(
    snapshot.originsCanonical.flatMap((origin) => origin.routes).map((route) => [route.iata, route]),
  );

  for (const route of [...routesByIata.values()].filter((item) => item.citySlug !== null)) {
    assert.equal(
      cityCountryById.get(route.citySlug!),
      route.countryPl,
      `Cross-country mismatch for ${route.iata}: ${route.citySlug} vs ${route.countryPl}`,
    );
  }

  const expectedMappings: ReadonlyArray<[string, string, string | null]> = [
    ['GDN', 'Gdańsk', 'gdansk-poland'],
    ['KRK', 'Kraków', 'krakow-poland'],
    ['VCE', 'Wenecja', 'venice-italy'],
    ['TSF', 'Wenecja', 'venice-italy'],
    ['EDI', 'Edynburg', 'edinburgh-united-kingdom'],
    ['DBV', 'Dubrownik', 'dubrovnik-croatia'],
    ['TFS', 'Teneryfa', 'tenerife-canary-islands-spain'],
    ['TGD', 'Podgorica', 'podgorica-montenegro'],
    ['BRS', 'Bristol', 'bristol-united-kingdom'],
    ['LPL', 'Liverpool', 'liverpool-united-kingdom'],
    ['MAN', 'Manchester', 'manchester-united-kingdom'],
    ['LBA', 'Leeds', 'leeds-united-kingdom'],
    ['EIN', 'Eindhoven', 'eindhoven-netherlands'],
    ['TLL', 'Tallinn', 'tallinn-estonia'],
    ['BFS', 'Belfast', 'belfast-united-kingdom'],
    ['RMO', 'Kiszyniów', 'chisinau-moldova'],
    ['CFU', 'Korfu', null],
    ['JTR', 'Santoryn', 'santorini-greece'],
    ['ALC', 'Alicante', 'alicante-spain'],
    ['BTS', 'Bratysława', 'bratislava-slovakia'],
    ['BSL', 'Bazylea', 'basel-switzerland'],
    ['TRN', 'Turyn', 'turin-italy'],
    ['VRN', 'Werona', 'verona-italy'],
    ['PSA', 'Piza', 'pisa-italy'],
    ['BGY', 'Mediolan', 'milan-italy'],
    ['BOJ', 'Burgas', 'burgas-bulgaria'],
    ['VAR', 'Warna', 'varna-bulgaria'],
  ];

  for (const [iata, expectedCity, expectedSlug] of expectedMappings) {
    const route = routesByIata.get(iata);
    assert.ok(route, `Expected route for ${iata}`);
    assert.equal(route.cityName, expectedCity, `Wrong cityName for ${iata}`);
    assert.equal(route.citySlug, expectedSlug, `Wrong citySlug for ${iata}`);
  }

  const pages = generateLotyPages(data);
  const byPath = new Map(pages.map((page) => [page.path, page]));
  const hubHtml = byPath.get('/tanie-loty')?.html ?? '';
  assert.ok(hubHtml.includes('Porównaj 553 bezpośrednie trasy'));
  assert.ok(!hubHtml.includes('Londyn, Londyn'));
  assert.ok(!hubHtml.includes('Birmingham, Birmingham'));
  assert.ok(!hubHtml.includes('26 lig'));

  const poznanHtml = byPath.get('/tanie-loty-z-poznania')?.html ?? '';
  assert.ok(poznanHtml.includes('44 bezpośrednie trasy'));
  assert.ok(poznanHtml.includes('44 kierunki'));

  const radomHtml = byPath.get('/tanie-loty-z-radomia')?.html ?? '';
  assert.ok(radomHtml.includes('3 bezpośrednie trasy'));
  assert.ok(radomHtml.includes('3 kierunki'));
  assert.ok(radomHtml.includes('Burgas'));

  const krakowConnHtml = byPath.get('/tanie-loty-z-krakowa/polaczenia')?.html ?? '';
  assert.ok(krakowConnHtml.includes('Warna'));
  assert.ok(!krakowConnHtml.includes('>Varna<'));
});

test('generateLotyPages reflects dynamic holidaySummary activeSources on Wakacje cross-link card', () => {
  const holidaySummary: HolidayV2SeoSummary = {
    v: 2,
    gen: 'g-loty',
    updatedAt: Date.parse('2026-06-15T05:00:00Z'),
    totalOffers: 420_000,
    totalHotels: 19_000,
    activeOrigins: 17,
    activeSources: ['fly.pl', 'dreamtours.pl'],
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
  const pages = generateLotyPages({ ...makeOfflineData(), mode: 'live', holidaySummary });
  const hub = pages.find((page) => page.path === '/tanie-loty');
  assert.ok(hub?.html?.includes('Fly.pl i Dreamtours.pl'));
  assert.ok(!hub?.html?.includes('Rainbow'));
});
