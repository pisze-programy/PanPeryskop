import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travelRoutes } from '../src/api/travel';
import { staysWidgetUrl } from '../src/travel/stay22';
import { resetViatorCityCache } from '../src/travel/viator';

const base = { checkin: '2026-10-17', checkout: '2026-10-19', theme: 'light' as const, view: 'mini' as const };

test('staysWidgetUrl: coordinates win, dates and affiliate id are set', () => {
  const url = new URL(staysWidgetUrl('panperyskop', { ...base, lat: 52.4, lng: 16.9 }));
  assert.equal(url.origin + url.pathname, 'https://www.stay22.com/embed/gm');
  assert.equal(url.searchParams.get('aid'), 'panperyskop');
  assert.equal(url.searchParams.get('lat'), '52.4');
  assert.equal(url.searchParams.get('lng'), '16.9');
  assert.equal(url.searchParams.get('address'), null);
  assert.equal(url.searchParams.get('checkin'), '2026-10-17');
  assert.equal(url.searchParams.get('checkout'), '2026-10-19');
  assert.equal(url.searchParams.get('currency'), 'PLN');
  assert.equal(url.searchParams.get('ljs'), 'pl');
  assert.equal(url.searchParams.get('hotelsapi'), 'booking');
});

test('staysWidgetUrl: mini map carries no interactive chrome', () => {
  const url = new URL(staysWidgetUrl('panperyskop', { ...base, lat: 52.4, lng: 16.9 }));
  assert.equal(url.searchParams.get('viewmode'), 'map');
  assert.equal(url.searchParams.get('scroll'), 'disabled');
  assert.equal(url.searchParams.get('limit'), '10');
  assert.equal(url.searchParams.get('zoom'), '11');
  assert.equal(url.searchParams.get('adults'), '1');
  assert.equal(url.searchParams.get('title'), null);
  assert.equal(url.searchParams.get('listviewexpand'), null);
  assert.equal(url.searchParams.get('hideextmaplinking'), 'true');
  assert.equal(url.searchParams.get('hidemappanels'), 'true');
  assert.equal(url.searchParams.get('hidenavimage'), 'true');
  assert.equal(url.searchParams.get('hideenlargemap'), 'true');
  assert.equal(url.searchParams.get('hidesearchbar'), 'true');
  assert.equal(url.searchParams.get('hidefilters'), 'true');
  assert.equal(url.searchParams.get('hidecheckinout'), 'true');
  assert.equal(url.searchParams.get('hideguestpicker'), 'true');
  assert.equal(url.searchParams.get('hidemodeswitcher'), 'true');
  assert.equal(url.searchParams.get('hidenavbuttons'), 'true');
  assert.equal(url.searchParams.get('hideallezbutton'), 'true');
  assert.equal(url.searchParams.get('showhotels'), 'true');
  assert.equal(url.searchParams.get('disablerentals'), 'true');
});

test('staysWidgetUrl: sort and filter options ride along', () => {
  const url = new URL(staysWidgetUrl('panperyskop', { ...base, view: 'full', lat: 52.4, lng: 16.9, priceper: 'total', minstars: 4, minguest: 8, adults: 2, minPrice: 50, maxPrice: 300 }));
  assert.equal(url.searchParams.get('priceper'), 'total');
  assert.equal(url.searchParams.get('minstarrating'), '4');
  assert.equal(url.searchParams.get('minguestrating'), '8');
  assert.equal(url.searchParams.get('adults'), '2');
  assert.equal(url.searchParams.get('min'), '50');
  assert.equal(url.searchParams.get('max'), '300');
});

test('staysWidgetUrl: omitted options stay out of the URL', () => {
  const url = new URL(staysWidgetUrl('panperyskop', { ...base, lat: 52.4, lng: 16.9 }));
  assert.equal(url.searchParams.get('priceper'), null);
  assert.equal(url.searchParams.get('minstarrating'), null);
  assert.equal(url.searchParams.get('minguestrating'), null);
  assert.equal(url.searchParams.get('min'), null);
  assert.equal(url.searchParams.get('max'), null);
  assert.equal(url.searchParams.get('adults'), '1');
});
test('staysWidgetUrl: the full sheet keeps the map and drops its chrome', () => {
  const url = new URL(staysWidgetUrl('panperyskop', { ...base, view: 'full', address: 'Verona' }));
  assert.equal(url.searchParams.get('address'), 'Verona');
  assert.equal(url.searchParams.get('viewmode'), 'map');
  assert.equal(url.searchParams.get('scroll'), 'enabled');
  assert.equal(url.searchParams.get('limit'), '20');
  assert.equal(url.searchParams.get('zoom'), '13');
  assert.equal(url.searchParams.get('hidefilters'), 'true');
  assert.equal(url.searchParams.get('hidecheckinout'), 'true');
  assert.equal(url.searchParams.get('hideguestpicker'), 'true');
  assert.equal(url.searchParams.get('hidemodeswitcher'), 'true');
  assert.equal(url.searchParams.get('hidesearchbar'), 'true');
  assert.equal(url.searchParams.get('hideallezbutton'), 'true');
  assert.equal(url.searchParams.get('hidenavbuttons'), 'true');
  assert.equal(url.searchParams.get('hideenlargemap'), 'true');
});

test('travelRoutes GET /stays-widget: resolves nearest city coordinates from nearLat/nearLng', async () => {
  resetViatorCityCache();
  const db = {
    prepare: () => ({
      all: async () => ({ results: [{ destinationId: 29399, name: 'Trento', lat: 46.07478, lng: 11.12175 }] }),
    }),
  } as unknown as D1Database;
  const env = { DB: db, STAY22_AID: 'panperyskop' } as unknown as Env;

  const res = await travelRoutes.request(
    '/stays-widget?checkin=2026-12-15&checkout=2026-12-16&theme=dark&view=mini&address=Trento%2C%20Italy&nearLat=46.0700915&nearLng=11.1197626',
    undefined,
    env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { url: string };
  const stayUrl = new URL(body.url);
  assert.equal(stayUrl.searchParams.get('lat'), '46.07478');
  assert.equal(stayUrl.searchParams.get('lng'), '11.12175');
  assert.equal(stayUrl.searchParams.get('address'), null);
  resetViatorCityCache();
});

test('travelRoutes GET /stays-widget: falls back to nearLat/nearLng when city lookup throws', async () => {
  resetViatorCityCache();
  const failingDb = {
    prepare: () => ({
      all: async () => {
        throw new Error('D1 unavailable');
      },
    }),
  } as unknown as D1Database;
  const env = { DB: failingDb, STAY22_AID: 'panperyskop' } as unknown as Env;

  const res = await travelRoutes.request(
    '/stays-widget?checkin=2026-12-15&checkout=2026-12-16&theme=dark&view=mini&address=Trento%2C%20Italy&nearLat=46.0700915&nearLng=11.1197626',
    undefined,
    env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { url: string };
  const stayUrl = new URL(body.url);
  assert.equal(stayUrl.searchParams.get('lat'), '46.0700915');
  assert.equal(stayUrl.searchParams.get('lng'), '11.1197626');
  assert.equal(stayUrl.searchParams.get('address'), null);
  resetViatorCityCache();
});

test('travelRoutes GET /stays-widget: falls back to address when near coordinates are absent', async () => {
  resetViatorCityCache();
  const unusedDb = {
    prepare: () => ({
      all: async () => {
        throw new Error('should not query');
      },
    }),
  } as unknown as D1Database;
  const env = { DB: unusedDb, STAY22_AID: 'panperyskop' } as unknown as Env;

  const res = await travelRoutes.request(
    '/stays-widget?checkin=2026-12-15&checkout=2026-12-16&theme=dark&view=mini&address=Trento%2C%20Italy',
    undefined,
    env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { url: string };
  const stayUrl = new URL(body.url);
  assert.equal(stayUrl.searchParams.get('address'), 'Trento, Italy');
  assert.equal(stayUrl.searchParams.get('lat'), null);
  resetViatorCityCache();
});
