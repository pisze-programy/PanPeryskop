import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildDreamtoursDeepLinkUrl,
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
  RAINBOW_OFFER_TOKEN_RE,
  type HolidaySourceHost,
} from '../src/config/holidayProviders';
import {
  decadeBucketForDay,
  DEFAULT_MIN_KEPT_GENERATIONS,
  formatAggregateTermShardKey,
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  HOLIDAY_BORDER_ORIGIN_CODES,
  HOLIDAY_PL15_ORIGIN,
  HOLIDAY_PL15_ORIGIN_CODES,
  HOLIDAY_TIER1_ORIGIN_CODES,
  HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE,
  HOLIDAY_V2_BOARDS,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  v2AggregateTermsPath,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  v2SingleOriginTermsPath,
  VALID_V2_SHARD_ORIGINS,
  type HolidayOfferWire,
} from '../src/config/holidays';
import {
  addDaysIso,
  computeDaysUntilDeparture,
  diffIsoDays,
  FL_MAX_MASK,
  HOLIDAY_NIGHTS_BUCKET_1_5,
  HOLIDAY_NIGHTS_BUCKET_6_8,
  HOLIDAY_NIGHTS_BUCKET_9_15,
  HOLIDAY_NIGHTS_BUCKET_16_PLUS,
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  isUltraOr24hAllInclusive,
  isValidIsoDate,
  nightsBucketMaskForNights,
} from '../src/config/holidaySignals';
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
  assert.equal(dtUrl, 'https://dreamtours.pl/malta,st-julians,the-district,648529');
  assert.equal(isAllowedHolidayOfferUrl(dtUrl!, 'dreamtours.pl'), true);

  const dtMerlinxUrl = buildHolidayOfferUrl('dreamtours.pl', 'sunrise-holidays-resort', '33-m');
  assert.equal(dtMerlinxUrl, 'https://dreamtours.pl/sunrise-holidays-resort,33-m');
  assert.equal(isAllowedHolidayOfferUrl(dtMerlinxUrl!, 'dreamtours.pl'), true);

  const dtFallbackUrl = buildHolidayOfferUrl('dreamtours.pl', '', '185342');
  assert.equal(dtFallbackUrl, 'https://dreamtours.pl/hotel,185342');
  assert.equal(isAllowedHolidayOfferUrl(dtFallbackUrl!, 'dreamtours.pl'), true);

  const dtFallbackMerlinxUrl = buildHolidayOfferUrl('dreamtours.pl', '   ', '33-m');
  assert.equal(dtFallbackMerlinxUrl, 'https://dreamtours.pl/hotel,33-m');
  assert.equal(isAllowedHolidayOfferUrl(dtFallbackMerlinxUrl!, 'dreamtours.pl'), true);

  assert.equal(buildHolidayOfferUrl('dreamtours.pl', 'malta,the-district', ''), null);
  assert.equal(buildHolidayOfferUrl('dreamtours.pl', 'malta,the-district', 'merlinx:33'), null);
  assert.equal(buildHolidayOfferUrl('dreamtours.pl', 'malta,the-district', 'offer-99'), null);
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://dreamtours.pl/wakacje/malta,st-julians,the-district/648529',
      'dreamtours.pl',
    ),
    false,
  );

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
    'https://fly.pl/wycieczka/%74ester/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://fly.pl/wycieczka/%2574ester/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://fly.pl/wycieczka/%54ESTER/%ZZ/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://fly.pl/wycieczka/malta%2ftester%2fhotel/pcIXoyTq4bfBwUAX_BLGwcAA/',
    'https://r.pl/tester/grecja/hotel-1',
    'https://r.pl/%74ester/grecja/hotel-1',
  ];
  for (const bad of blockedCases) {
    assert.equal(isBlockedHolidayUrl(bad), true);
    assert.equal(isAllowedHolidayOfferUrl(bad, 'fly.pl'), false);
    assert.equal(isAllowedHolidayOfferUrl(bad, 'r.pl'), false);
  }
  assert.equal(buildHolidayOfferUrl('r.pl', 'tester/grecja', 'hotel-1'), null);

  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=TOKEN_HILTON_1335',
      'r.pl',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=1335%3A1%3A2',
      'r.pl',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=ApEGAooxA7jOAwEBA%2B%2FZnwEBAgRsAREBAgEBAQEBAQABAgPO%2FREBAgP%2F%2FREBAgECAQc%3D',
      'r.pl',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529?dateF=2027-07-08&dateT=2027-07-15&durF=7&durT=7&dep=WAW&board=AI&adl=2&drawer=true',
      'dreamtours.pl',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2027-01-24&dateT=2027-01-31&durF=7&durT=7&dep=RZE&board=AI&adl=2&drawer=true',
      'dreamtours.pl',
    ),
    true,
  );
  assert.equal(
    isAllowedHolidayOfferUrl(
      'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529?departureAirports=WAW&dateF=2027-07-08&dateT=2027-07-15&duration=7&board=AI&TO=TOPT&offerId=merlinx%3A991',
      'dreamtours.pl',
    ),
    true,
  );
  const rejectedQueryCases: Array<[string, HolidaySourceHost]> = [
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?evil=1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?toString=1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?constructor=1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?valueOf=1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=ApEGAoox=', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=a=b', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=1335%ZZ1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=1335%253A1', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=1335%253D', 'r.pl'],
    [`https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=${'A'.repeat(201)}`, 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=1335%23frag', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=A&unikalnyKluczOferty=B', 'r.pl'],
    ['https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=A#frag', 'r.pl'],
    ['https://r.pl/%74ester/hilton-nubian?unikalnyKluczOferty=TOKEN_1', 'r.pl'],
    ['https://dreamtours.pl/wakacje/malta,st-julians/648529?dateF=2027-07-08', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?toString=1', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?offerId=merlinx%253A991', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?offerId=merlinx%ZZ991', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?departureAirports=waw', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?dep=waw', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?durF=61', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?durT=0', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?adl=0', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?adl=10', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?drawer=yes', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?duration=61', 'dreamtours.pl'],
    ['https://dreamtours.pl/malta,st-julians,648529?unknown=1', 'dreamtours.pl'],
    [`https://fly.pl/wycieczka/malta,wyspa-malta/the-district/${flyToken}/?ref=1`, 'fly.pl'],
    ['https://www.wakacje.pl/oferty/egipt/hurghada/hotel-123.html?ref=1', 'wakacje.pl'],
    ['https://www.tui.pl/wypoczynek/egipt/hurghada/hotel-x/OfferCodeWS/WAWHRG202701121200L07?a=1', 'tui.pl'],
  ];
  for (const [badUrl, host] of rejectedQueryCases) {
    assert.equal(isAllowedHolidayOfferUrl(badUrl, host), false, `Expected reject for ${badUrl}`);
  }

  assert.equal(
    buildDreamtoursDeepLinkUrl('https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342', {
      originIata: 'RZE',
      departureDate: '2027-02-30',
      nights: 7,
      boardGroup: 'all_inclusive',
    }),
    null,
  );
  assert.equal(
    buildDreamtoursDeepLinkUrl('https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342', {
      originIata: 'RZE',
      departureDate: '2027-01-24',
      nights: 7,
      boardGroup: 'all_inclusive',
      adults: 0,
    }),
    null,
  );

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
  assert.equal(VALID_V2_SHARD_ORIGINS.size, 18);
  assert.equal(VALID_V2_SHARD_ORIGINS.has('ALL'), true);
  assert.equal(VALID_V2_SHARD_ORIGINS.has('PL15'), false);
  assert.equal(VALID_V2_SHARD_ORIGINS.has('BER'), true);
  assert.equal(VALID_V2_SHARD_ORIGINS.has('PRG'), true);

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
  assert.deepEqual(HOLIDAY_V2_BOARDS, ['AI', 'HB', 'BB', 'FB', 'RO', 'UAI', 'PROG']);
  assert.equal(DEFAULT_MIN_KEPT_GENERATIONS, 4);
  assert.equal(HOLIDAY_SIGNAL_FIRST_MINUTE, 64);
  assert.equal(FL_MAX_MASK, 1023);
  assert.equal(nightsBucketMaskForNights(1), HOLIDAY_NIGHTS_BUCKET_1_5);
  assert.equal(nightsBucketMaskForNights(5), HOLIDAY_NIGHTS_BUCKET_1_5);
  assert.equal(nightsBucketMaskForNights(6), HOLIDAY_NIGHTS_BUCKET_6_8);
  assert.equal(nightsBucketMaskForNights(8), HOLIDAY_NIGHTS_BUCKET_6_8);
  assert.equal(nightsBucketMaskForNights(9), HOLIDAY_NIGHTS_BUCKET_9_15);
  assert.equal(nightsBucketMaskForNights(15), HOLIDAY_NIGHTS_BUCKET_9_15);
  assert.equal(nightsBucketMaskForNights(16), HOLIDAY_NIGHTS_BUCKET_16_PLUS);
  assert.equal(nightsBucketMaskForNights(0), 0);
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

  const flyProviderSrc = readFileSync(
    join(import.meta.dirname, '..', 'src', 'holidays', 'providers', 'flyProvider.ts'),
    'utf8',
  );
  assert.equal(/process\.env/.test(flyProviderSrc), false, 'flyProvider.ts must not read process.env');
});

test('shared holidaySignals ISO date helpers, UAI matcher, and RAINBOW_OFFER_TOKEN_RE work consistently', () => {
  assert.equal(isValidIsoDate('2027-07-15'), true);
  assert.equal(isValidIsoDate('2028-02-29'), true);
  assert.equal(isValidIsoDate('2027-02-29'), false);
  assert.equal(isValidIsoDate('2027-02-30'), false);
  assert.equal(isValidIsoDate('not-a-date'), false);
  assert.equal(isValidIsoDate(null), false);

  assert.equal(addDaysIso('2027-01-24', 7), '2027-01-31');
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysIso('2027-12-31', 1), '2028-01-01');
  assert.equal(diffIsoDays('2027-01-24', '2027-01-31'), 7);
  assert.equal(diffIsoDays('2027-02-30', '2027-03-05'), null);
  assert.equal(computeDaysUntilDeparture('2027-05-15', '2027-05-01'), 14);
  assert.equal(computeDaysUntilDeparture('2027-02-30', '2027-05-01'), 999);

  for (const label of ['UAI', 'Ultra AI', 'All Inclusive Ultra', 'AI+', 'All Inclusive+', 'All Inclusive 24h']) {
    assert.equal(isUltraOr24hAllInclusive('all_inclusive', label), true, `Expected UAI for ${label}`);
  }
  assert.equal(isUltraOr24hAllInclusive('all_inclusive', 'All Inclusive'), false);
  assert.equal(isUltraOr24hAllInclusive('hb', 'UAI'), false);
  assert.equal(isUltraOr24hAllInclusive('hb', 'HB Plus'), false);

  assert.equal(RAINBOW_OFFER_TOKEN_RE.test('TOKEN_HILTON_1335'), true);
  assert.equal(RAINBOW_OFFER_TOKEN_RE.test('bad#fragment'), false);
});
