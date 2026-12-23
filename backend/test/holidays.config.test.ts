import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildHolidayOfferUrl,
  getHolidayProvider,
  getHolidayProviderByIndex,
  HOLIDAY_ALLOWED_IMAGE_CDN_HOSTS,
  HOLIDAY_PROVIDERS,
  HOLIDAY_REDIRECT_HOSTS,
  holidayProviderDisplayName,
  holidayWireOfferId,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  isBlockedHolidayUrl,
  type HolidaySourceHost,
} from '../src/config/holidayProviders';
import {
  decadeBucketForDay,
  formatAggregateTermShardKey,
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  HOLIDAY_BORDER_ORIGIN_CODES,
  HOLIDAY_PL15_ORIGIN,
  HOLIDAY_PL15_ORIGIN_CODES,
  HOLIDAY_TIER1_ORIGIN_CODES,
  HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  v2AggregateTermsPath,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  v2SingleOriginTermsPath,
  type HolidayOfferWire,
} from '../src/config/holidays';
import { validateOfferWire } from '../src/holidays/urlSanitizer';

function collectEntryTsFiles(dir: string, entry: string): string[] {
  const full = join(dir, entry);
  if (statSync(full).isDirectory()) return collectTsFiles(full);
  return entry.endsWith('.ts') ? [full] : [];
}

function collectTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => collectEntryTsFiles(dir, entry));
}

test('holidayProviders registers all 6 Polish providers with unique indices 0..5, prefixes, and hosts', () => {
  const expectedHosts: HolidaySourceHost[] = [
    'fly.pl',
    'dreamtours.pl',
    'r.pl',
    'wakacje.pl',
    'urlop.pl',
    'tui.pl',
  ];
  assert.deepEqual(
    HOLIDAY_PROVIDERS.map((p) => p.host),
    expectedHosts,
  );
  assert.deepEqual(
    HOLIDAY_PROVIDERS.map((p) => p.sourceIndex),
    [0, 1, 2, 3, 4, 5],
  );
  const prefixes = new Set(HOLIDAY_PROVIDERS.map((p) => p.idPrefix));
  assert.equal(prefixes.size, 6);

  assert.equal(getHolidayProviderByIndex(0)?.host, 'fly.pl');
  assert.equal(getHolidayProviderByIndex(2)?.host, 'r.pl');
  assert.equal(getHolidayProviderByIndex(5)?.host, 'tui.pl');
  assert.equal(getHolidayProviderByIndex(99), null);

  assert.equal(holidayWireOfferId('fly.pl', 'abc'), 'fly:abc');
  assert.equal(holidayWireOfferId('dreamtours.pl', '123'), 'dt:123');
  assert.equal(holidayWireOfferId('r.pl', '2516_13520'), 'rpl:2516_13520');
  assert.equal(holidayWireOfferId('wakacje.pl', '999'), 'wk:999');
  assert.equal(holidayWireOfferId('urlop.pl', 'ftr-1'), 'urlop:ftr-1');
  assert.equal(holidayWireOfferId('tui.pl', 'CODE123'), 'tui:CODE123');

  assert.equal(holidayProviderDisplayName('r.pl'), 'Rainbow');
  assert.equal(holidayProviderDisplayName('fly.pl'), 'Fly.pl');
  assert.equal(holidayProviderDisplayName('dreamtours.pl'), 'Dreamtours.pl');
  assert.equal(holidayProviderDisplayName('wakacje.pl'), 'Wakacje.pl');
  assert.equal(holidayProviderDisplayName('tui.pl'), 'TUI');
  assert.equal(holidayProviderDisplayName('urlop.pl'), 'Urlop.pl');

  for (const host of expectedHosts) {
    assert.ok(HOLIDAY_REDIRECT_HOSTS.includes(host));
    assert.ok(getHolidayProvider(host).imageCdnHosts.length > 0);
  }
  assert.ok(HOLIDAY_ALLOWED_IMAGE_CDN_HOSTS.has('cdn-1.fly.pl'));
  assert.ok(HOLIDAY_ALLOWED_IMAGE_CDN_HOSTS.has('cdn.dreamtours.pl'));
  assert.ok(HOLIDAY_ALLOWED_IMAGE_CDN_HOSTS.has('i.wakacje.pl'));
});

test('holidayProviders builds and validates canonical URLs while rejecting fbsmaster.fly.pl and /tester/', () => {
  const flyToken = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-6bwcHaIOyMQ';
  const flyUrl = buildHolidayOfferUrl('fly.pl', 'malta,wyspa-malta,st-julians/the-district', flyToken);
  assert.equal(
    flyUrl,
    `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${flyToken}/`,
  );
  assert.equal(isAllowedHolidayOfferUrl(flyUrl!, 'fly.pl'), true);

  const dtUrl = buildHolidayOfferUrl('dreamtours.pl', 'malta,st-julians,the-district', '648529');
  assert.equal(dtUrl, 'https://dreamtours.pl/wakacje/malta,st-julians,the-district/648529');
  assert.equal(isAllowedHolidayOfferUrl(dtUrl!, 'dreamtours.pl'), true);

  const rplUrl = buildHolidayOfferUrl('r.pl', 'grecja-wycieczki/olympic-bay', '2516_13520');
  assert.equal(rplUrl, 'https://r.pl/grecja-wycieczki/olympic-bay/2516_13520');
  assert.equal(isAllowedHolidayOfferUrl(rplUrl!, 'r.pl'), true);

  const wkUrl = buildHolidayOfferUrl('wakacje.pl', 'egipt/hurghada/hotel-casa-mare', '123456');
  assert.equal(wkUrl, 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-casa-mare-123456.html');
  assert.equal(isAllowedHolidayOfferUrl(wkUrl!, 'wakacje.pl'), true);

  const urlopUrl = buildHolidayOfferUrl('urlop.pl', 'malta/wyspa-malta/sliema/mr-todd', 'ftr-354762-123');
  assert.equal(urlopUrl, 'https://www.urlop.pl/wakacje/malta/wyspa-malta/sliema/mr-todd/ftr-354762-123/');
  assert.equal(isAllowedHolidayOfferUrl(urlopUrl!, 'urlop.pl'), true);

  const tuiUrl = buildHolidayOfferUrl('tui.pl', 'wypoczynek/egipt/hurghada/hotel-x', 'WAWHRG202701121200L07');
  assert.equal(
    tuiUrl,
    'https://www.tui.pl/wypoczynek/egipt/hurghada/hotel-x/OfferCodeWS/WAWHRG202701121200L07',
  );
  assert.equal(isAllowedHolidayOfferUrl(tuiUrl!, 'tui.pl'), true);

  const flyEncodedLoc = buildHolidayOfferUrl(
    'fly.pl',
    'albania,riwiera-albal%C2%84ska,durres/amara-13',
    flyToken,
  );
  assert.equal(
    flyEncodedLoc,
    `https://fly.pl/wycieczka/albania,riwiera-albal%c2%84ska,durres/amara-13/${flyToken}/`,
  );
  assert.equal(isAllowedHolidayOfferUrl(flyEncodedLoc!, 'fly.pl'), true);

  const flyEncodedHotel = `https://fly.pl/wycieczka/grecja,kreta/%cf%84he-noverian-antama-beach-12/${flyToken}/`;
  assert.equal(isAllowedHolidayOfferUrl(flyEncodedHotel, 'fly.pl'), true);

  const urlop7Seg = buildHolidayOfferUrl(
    'urlop.pl',
    'portugalia/azory/terceira/angra-do-heroismo/azoris-angra-garden',
    'ftr-189349-123',
  );
  assert.equal(
    urlop7Seg,
    'https://www.urlop.pl/wakacje/portugalia/azory/terceira/angra-do-heroismo/azoris-angra-garden/ftr-189349-123/',
  );
  assert.equal(isAllowedHolidayOfferUrl(urlop7Seg!, 'urlop.pl'), true);

  const blockedCases = [
    'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
    'https://fbsmaster.fly.pl/wycieczka/malta/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://sub.fbsmaster.fly.pl/wycieczka/malta,wyspa-malta/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
    'https://r.pl/tester/grecja/hotel-1',
  ];
  for (const bad of blockedCases) {
    assert.equal(isBlockedHolidayUrl(bad), true);
    assert.equal(isAllowedHolidayOfferUrl(bad, 'fly.pl'), false);
    assert.equal(isAllowedHolidayOfferUrl(bad, 'r.pl'), false);
  }
  assert.equal(buildHolidayOfferUrl('r.pl', 'tester/grecja', 'hotel-1'), null);

  assert.equal(
    isAllowedHolidayImageUrl(
      'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ec.webp@webp',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayImageUrl(
      'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/the-district-basen.webp',
    ),
    true,
  );
  assert.equal(isAllowedHolidayImageUrl('https://static.r.pl/hotels/2516/main.jpg'), true);
  assert.equal(isAllowedHolidayImageUrl('https://fbsmaster.fly.pl/img/a.jpg'), false);

  const flyWire: HolidayOfferWire = {
    id: holidayWireOfferId('fly.pl', 'fly-offer-1'),
    h: 'The District',
    c: 'Malta',
    r: 'Wyspa Malta',
    o: 'Top Touristik',
    s: 3,
    or: 'POZ',
    d: '2027-07-03',
    n: 7,
    b: 'bb',
    bd: 'Śniadania',
    z: 2199,
    im: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ec.webp@webp',
    u: flyUrl!,
    sh: 'fly.pl',
    sc: 74.5,
  };
  assert.equal(validateOfferWire(flyWire), null);
  assert.ok(
    validateOfferWire({
      ...flyWire,
      u: 'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
    }),
  );
});

test('config/holidays defines ALL with country ALL, PL15/border presets, and v2 10-day shard paths', () => {
  assert.equal(HOLIDAY_ALL_ORIGIN.country, 'ALL');
  assert.equal(HOLIDAY_PL15_ORIGIN.code, 'PL15');
  assert.equal(HOLIDAY_AIRPORTS.length, 17);
  assert.equal(HOLIDAY_PL15_ORIGIN_CODES.length, 15);
  assert.deepEqual(HOLIDAY_BORDER_ORIGIN_CODES, ['BER', 'PRG']);
  assert.equal(HOLIDAY_TIER1_ORIGIN_CODES.length, 6);

  assert.equal(decadeBucketForDay(1), 1);
  assert.equal(decadeBucketForDay(10), 1);
  assert.equal(decadeBucketForDay(11), 2);
  assert.equal(decadeBucketForDay(20), 2);
  assert.equal(decadeBucketForDay(21), 3);
  assert.equal(decadeBucketForDay(31), 3);

  const shardKey = formatAggregateTermShardKey('2027-07', 2);
  assert.equal(shardKey, '2027-07-d2');
  assert.equal(HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE.test(shardKey), true);
  assert.equal(HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE.test('2027-07'), false);
  assert.equal(HOLIDAY_V2_SINGLE_SHARD_KEY_RE.test('2027-07'), true);

  assert.equal(v2CatalogPath('abc12345'), 'v2/hotels/catalog.abc12345.json');
  assert.equal(v2BrowsePath('ALL', 'abc12345'), 'v2/browse/ALL.abc12345.json');
  assert.equal(v2CalendarPath('POZ', 'abc12345'), 'v2/calendar/POZ.abc12345.json');
  assert.equal(
    v2SingleOriginTermsPath('WAW', '2027-07', 'abc12345'),
    'v2/terms/WAW/2027-07.abc12345.json',
  );
  assert.equal(
    v2AggregateTermsPath('ALL', '2027-07', 1, 'abc12345'),
    'v2/terms/ALL/2027-07-d1.abc12345.json',
  );
  assert.equal(
    v2AggregateTermsPath('PL15', '2027-07', 3, 'abc12345'),
    'v2/terms/PL15/2027-07-d3.abc12345.json',
  );
  assert.equal(v2SeoSummaryPath('abc12345'), 'v2/seo/summary.abc12345.json');
});

test('Clean Architecture: seo/ has zero imports from holidays/ and holiday config modules have zero node:* imports', () => {
  const seoDir = join(import.meta.dirname, '..', 'src', 'seo');
  const seoFiles = collectTsFiles(seoDir);
  assert.ok(seoFiles.length > 20);
  const importHolidaysRe = /(?:from\s+['"]|import\s*\(\s*['"])(?:\.\.\/)+holidays(?:\/|['"])/;
  const offenders = seoFiles.filter((file) => importHolidaysRe.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders, []);

  const configFiles = [
    join(import.meta.dirname, '..', 'src', 'config', 'holidayProviders.ts'),
    join(import.meta.dirname, '..', 'src', 'config', 'holidaySignals.ts'),
    join(import.meta.dirname, '..', 'src', 'config', 'holidays.ts'),
  ];
  const nodeImportRe = /from\s+['"]node:/;
  for (const file of configFiles) {
    assert.equal(nodeImportRe.test(readFileSync(file, 'utf8')), false, `Unexpected node:* import in ${file}`);
  }
});
