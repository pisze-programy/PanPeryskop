import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDreamtoursDeepLinkUrl,
  buildRainbowDeepLinkUrl,
  isAllowedHolidayOfferUrl,
  RAINBOW_BOARD_QUERY_SLUG,
  type HolidaySourceHost,
} from '../src/config/holidayProviders';

const SAMPLE_FLY_URL =
  'https://fly.pl/wycieczka/malta,wyspa-malta/the-district/pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-6bwcHaIOyMQ/';
const SAMPLE_RPL_URL = 'https://r.pl/tunezja-wczasy/diar-el-medina';
const SAMPLE_DT_URL = 'https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342';
const SAMPLE_WK_URL = 'https://www.wakacje.pl/oferty/egipt/hurghada/sunrise-royal-makadi-123456.html';

test('buildRainbowDeepLinkUrl emits clean non-expiring r.pl SSR params for all board groups and travelers', () => {
  const aiUrl = buildRainbowDeepLinkUrl(`${SAMPLE_RPL_URL}?unikalnyKluczOferty=EXPIRED`, {
    originIata: 'ktw',
    departureDate: '2027-06-11',
    nights: 7,
    boardGroup: 'all_inclusive',
    adults: 2,
    childBirthDates: ['2020-06-15'],
  });
  assert.equal(
    aiUrl,
    `${SAMPLE_RPL_URL}?data=2027-06-11&dlugoscPobytu=8&iataWyjazdu=KTW&wyzywienie=all-inclusive&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01&wiek=2020-06-15`,
  );
  assert.equal(isAllowedHolidayOfferUrl(aiUrl!, 'r.pl'), true);

  const expectedSlugs: ReadonlyArray<[keyof typeof RAINBOW_BOARD_QUERY_SLUG, string]> = [
    ['all_inclusive', 'wyzywienie=all-inclusive'],
    ['fb', 'wyzywienie=3-posilki'],
    ['hb', 'wyzywienie=2-posilki'],
    ['bb', 'wyzywienie=sniadania'],
    ['ro', 'wyzywienie=bez-wyzywienia'],
  ];
  for (const [boardGroup, expectedParam] of expectedSlugs) {
    const built = buildRainbowDeepLinkUrl(SAMPLE_RPL_URL, {
      originIata: 'WAW',
      departureDate: '2027-07-01',
      nights: 7,
      boardGroup,
    });
    assert.ok(built?.includes(expectedParam), `Expected ${expectedParam} for ${boardGroup}`);
    assert.equal(isAllowedHolidayOfferUrl(built!, 'r.pl'), true);
  }

  const progUrl = buildRainbowDeepLinkUrl(SAMPLE_RPL_URL, {
    originIata: 'WAW',
    departureDate: '2027-07-01',
    nights: 10,
    boardGroup: 'prog',
  });
  assert.equal(
    progUrl,
    `${SAMPLE_RPL_URL}?data=2027-07-01&dlugoscPobytu=11&iataWyjazdu=WAW&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01`,
  );
  assert.equal(progUrl?.includes('wyzywienie='), false);
  assert.equal(isAllowedHolidayOfferUrl(progUrl!, 'r.pl'), true);

  assert.equal(
    buildRainbowDeepLinkUrl(SAMPLE_RPL_URL, {
      originIata: 'WAW',
      departureDate: '2027-02-30',
      nights: 7,
      boardGroup: 'all_inclusive',
    }),
    null,
  );
  assert.equal(
    buildRainbowDeepLinkUrl(SAMPLE_RPL_URL, {
      originIata: 'WAW',
      departureDate: '2027-07-01',
      nights: 7,
      boardGroup: 'all_inclusive',
      adults: 7,
    }),
    null,
  );
  assert.equal(
    buildRainbowDeepLinkUrl(SAMPLE_RPL_URL, {
      originIata: 'WAW',
      departureDate: '2027-07-01',
      nights: 7,
      boardGroup: 'all_inclusive',
      childBirthDates: ['2020-02-30'],
    }),
    null,
  );
});

test('isAllowedHolidayOfferUrl aligns traveler and occupancy params across r.pl, dreamtours.pl, fly.pl, and wakacje.pl', () => {
  const dtWithChildren = buildDreamtoursDeepLinkUrl(SAMPLE_DT_URL, {
    originIata: 'BER',
    departureDate: '2027-01-14',
    nights: 7,
    boardGroup: 'all_inclusive',
    adults: 2,
    childrenAges: [7, 10],
  });
  assert.equal(
    dtWithChildren,
    `${SAMPLE_DT_URL}?dateF=2027-01-14&dateT=2027-01-21&durF=7&durT=7&dep=BER&board=AI&adl=2&chd=7,10&drawer=true`,
  );
  assert.equal(isAllowedHolidayOfferUrl(dtWithChildren!, 'dreamtours.pl'), true);
  assert.equal(
    buildDreamtoursDeepLinkUrl(SAMPLE_DT_URL, {
      originIata: 'BER',
      departureDate: '2027-01-14',
      nights: 7,
      boardGroup: 'all_inclusive',
      adults: 7,
    }),
    null,
  );
  assert.equal(
    buildDreamtoursDeepLinkUrl(SAMPLE_DT_URL, {
      originIata: 'BER',
      departureDate: '2027-01-14',
      nights: 7,
      boardGroup: 'all_inclusive',
      childrenAges: [18],
    }),
    null,
  );

  const allowedCases: ReadonlyArray<[string, HolidaySourceHost]> = [
    [
      `${SAMPLE_RPL_URL}?data=2027-06-11&dlugoscPobytu=8&iataWyjazdu=KTW&wyzywienie=all-inclusive&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01&wiek=2020-06-15`,
      'r.pl',
    ],
    [`${SAMPLE_RPL_URL}?liczbaPokoi=6&wyzywienie=${'a'.repeat(32)}`, 'r.pl'],
    [`${SAMPLE_DT_URL}?dateF=2027-01-14&durF=7&dep=BER&board=AI&adl=6&chd=0,7,17&drawer=true`, 'dreamtours.pl'],
    [`${SAMPLE_DT_URL}?adl=2&chd=7%2C10`, 'dreamtours.pl'],
    [SAMPLE_FLY_URL, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&adults=2`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&adults=2&children=2020-06-15&children=2018-04-10`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?adults=2&children=2020-06-15`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?adults=6`, 'fly.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,HB,z-warszawy-chopin,dla-singli`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,BB,z-berlina,3dorosle`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,FB,z-pragi,6doroslych`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,z-katowic,2dorosle-1dziecko-20200615`, 'wakacje.pl'],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,wlasne,z-krakowa,2dorosle-2dzieci-20200615-20180410`,
      'wakacje.pl',
    ],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,ZO,z-gdanska,2dorosle-4dzieci-20200615-20180410-20160301-20150101`,
      'wakacje.pl',
    ],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,z-gdanska,dla-singli-1dziecko-20200615`,
      'wakacje.pl',
    ],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,z-gdanska,1dorosla-1dziecko-20200615`,
      'wakacje.pl',
    ],
  ];
  for (const [url, host] of allowedCases) {
    assert.equal(isAllowedHolidayOfferUrl(url, host), true, `Expected allow for ${url}`);
  }

  const rejectedCases: ReadonlyArray<[string, HolidaySourceHost]> = [
    [`${SAMPLE_RPL_URL}?data=2027-06-11&data=2027-06-12`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?data=2027-02-30`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?dlugoscPobytu=62`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?liczbaPokoi=7`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?wyzywienie=a`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?wyzywienie=${'a'.repeat(33)}`, 'r.pl'],
    [`${SAMPLE_RPL_URL}?${Array.from({ length: 11 }, () => 'wiek=1990-01-01').join('&')}`, 'r.pl'],
    [`${SAMPLE_DT_URL}?dateF=2027-02-30`, 'dreamtours.pl'],
    [`${SAMPLE_DT_URL}?adl=7`, 'dreamtours.pl'],
    [`${SAMPLE_DT_URL}?adl=9`, 'dreamtours.pl'],
    [`${SAMPLE_DT_URL}?chd=18`, 'dreamtours.pl'],
    [`${SAMPLE_DT_URL}?chd=7,7,7,7,7,7,7`, 'dreamtours.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?children=2020-06-15`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&children=2020-06-15`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&adults=7`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&adults=2&children=2020-02-30`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?operator=TOPT&adults=2&children=2020-06-15,2018-04-10`, 'fly.pl'],
    [
      `${SAMPLE_FLY_URL}?operator=TOPT&adults=2&${Array.from({ length: 7 }, () => 'children=2020-06-15').join('&')}`,
      'fly.pl',
    ],
    [`${SAMPLE_FLY_URL}?operator=TOPT&operator=ITAK&adults=2`, 'fly.pl'],
    [`${SAMPLE_FLY_URL}?adults=2&adults=3`, 'fly.pl'],
    [`${SAMPLE_WK_URL}?ref=1`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-02-30,7-dni,all-inclusive,ze-szczecina`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina,1dorosla`, 'wakacje.pl'],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina,2dorosle-1dziecko`, 'wakacje.pl'],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina,2dorosle-2dzieci-20200615`,
      'wakacje.pl',
    ],
    [
      `${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina,2dorosle-1dziecko-20200230`,
      'wakacje.pl',
    ],
    [`${SAMPLE_WK_URL}?od-2026-07-05,7-dni,all-inclusive,ze-szczecina&evil=1`, 'wakacje.pl'],
  ];
  for (const [url, host] of rejectedCases) {
    assert.equal(isAllowedHolidayOfferUrl(url, host), false, `Expected reject for ${url}`);
  }
});
