import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXOTIC_COUNTRY_NORMS, isExoticCountry } from '../src/config/holidays';
import {
  FLY_DEFAULT_CONCURRENCY,
  FLY_DEFAULT_MAX_RETRIES,
  FLY_MAX_CONCURRENCY,
  FlyProvider,
  isTransientFlyFetchError,
  mapFlyOffer,
  parseFlyCmsRating,
  type FlyRawApiOffer,
} from '../src/holidays/providers/flyProvider';
import {
  normalizeBoardGroup,
  normalizeHolidayCountryName,
  resolveOfferOriginIata,
} from '../src/holidays/providers/providerUtils';
import {
  TG_BEACHFRONT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_MAX_MASK,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/holidays/signals';
import type { HolidayRawOffer } from '../src/holidays/types';
import { toV2BoardIndex } from '../src/holidays/v2';
import {
  createPlanBProviderLanes,
  resolveProviderLanes,
} from '../src/seed/executors/vps/holidays/providerRunner';

const TODAY_ISO = '2026-12-31';
const SAMPLE_TOKEN = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-6bwcHaIOyMQ';

function makeFlyRaw(overrides: Partial<FlyRawApiOffer> = {}): FlyRawApiOffer {
  return {
    id: SAMPLE_TOKEN,
    objectId: 189516,
    name: 'Sunrise Resort',
    country: 'Grecja',
    region: 'Kreta',
    city: 'Chania',
    departureCode: 'WAW',
    departureDate: '2027-07-05',
    returnDate: '2027-07-12',
    nights: 7,
    catering: 'all_inclusive',
    operator: 'TOPT',
    operatorName: 'Top Touristik',
    price: 3299,
    categoryRating: 50,
    thumbnailUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/GR/hotel.webp@webp',
    publicUrl: `/wycieczka/grecja,kreta,chania/sunrise-resort/${SAMPLE_TOKEN}/`,
    ...overrides,
  };
}

test('parseFlyCmsRating prefers TripAdvisor 0-5 rating over Google and legacy without dividing by 10', () => {
  const fromTa = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: 4.5,
      tripadvisorNumReviews: 312,
      googleRating: 4.2,
      googleUserRatingsTotal: 980,
    },
    rating: 8.0,
    reviewsCount: 50,
  });
  assert.deepEqual(fromTa, { rating5: 4.5, reviewsCount: 312 });

  const mapped = mapFlyOffer(
    makeFlyRaw({
      cmsData: {
        tripadvisorRating: 4.7,
        tripadvisorNumReviews: 1205,
        googleRating: 4.1,
        googleUserRatingsTotal: 400,
      },
    }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(mapped);
  assert.equal(mapped.rating5, 4.7);
  assert.equal(mapped.reviewsCount, 1205);

  const exactFive = parseFlyCmsRating({
    cmsData: { tripadvisorRating: 5, tripadvisorNumReviews: 18 },
  });
  assert.deepEqual(exactFive, { rating5: 5, reviewsCount: 18 });
});

test('parseFlyCmsRating falls back to Google 0-5 rating and then legacy rating with strict range guards', () => {
  const fromGoogle = parseFlyCmsRating({
    cmsData: {
      googleRating: 4.4,
      googleUserRatingsTotal: 540,
    },
    rating: 7.2,
    reviewsCount: 33,
  });
  assert.deepEqual(fromGoogle, { rating5: 4.4, reviewsCount: 540 });

  const taOutOfRangeFallsBackToGoogle = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: 8.4,
      tripadvisorNumReviews: 200,
      googleRating: 4.3,
      googleUserRatingsTotal: 150,
    },
  });
  assert.deepEqual(taOutOfRangeFallsBackToGoogle, { rating5: 4.3, reviewsCount: 150 });

  const taZeroFallsBackToGoogle = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: 0,
      tripadvisorNumReviews: 99,
      googleRating: 3.9,
      googleUserRatingsTotal: 42,
    },
  });
  assert.deepEqual(taZeroFallsBackToGoogle, { rating5: 3.9, reviewsCount: 42 });

  const bothCmsInvalidFallsBackToLegacy = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: -1,
      tripadvisorNumReviews: 20,
      googleRating: 5.01,
      googleUserRatingsTotal: 10,
    },
    rating: 8.6,
    reviewsCount: 88,
  });
  assert.deepEqual(bothCmsInvalidFallsBackToLegacy, { rating5: 4.3, reviewsCount: 88 });

  const legacyScaleFive = parseFlyCmsRating({
    rating: 4.2,
    ratingScale: 5,
    reviewsCount: 64,
  });
  assert.deepEqual(legacyScaleFive, { rating5: 4.2, reviewsCount: 64 });

  const invalidCases: FlyRawApiOffer[] = [
    { cmsData: { tripadvisorRating: 0, tripadvisorNumReviews: 10 } },
    { cmsData: { tripadvisorRating: -2.5, googleRating: 5.5 } },
    { cmsData: { tripadvisorRating: Number.NaN, googleRating: Number.POSITIVE_INFINITY } },
    { rating: 0, reviewsCount: 45 },
    { rating: 12, reviewsCount: 45 },
    { reviewsCount: 45 },
  ];
  for (const invalid of invalidCases) {
    assert.deepEqual(parseFlyCmsRating(invalid), { rating5: null, reviewsCount: null });
  }

  const zeroReviewCountPreservesValidRating = parseFlyCmsRating({
    cmsData: { tripadvisorRating: 4.1, tripadvisorNumReviews: 0 },
    reviewsCount: 142,
  });
  assert.deepEqual(zeroReviewCountPreservesValidRating, { rating5: 4.1, reviewsCount: null });

  const zeroReviewTaPrefersReliableGoogle = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: 4.5,
      tripadvisorNumReviews: 0,
      googleRating: 4.4,
      googleUserRatingsTotal: 1200,
    },
  });
  assert.deepEqual(zeroReviewTaPrefersReliableGoogle, { rating5: 4.4, reviewsCount: 1200 });

  const zeroReviewCmsPrefersReliableLegacy = parseFlyCmsRating({
    cmsData: {
      tripadvisorRating: 4.6,
      tripadvisorNumReviews: 0,
      googleRating: 4.2,
      googleUserRatingsTotal: 0,
    },
    rating: 8.6,
    reviewsCount: 88,
  });
  assert.deepEqual(zeroReviewCmsPrefersReliableLegacy, { rating5: 4.3, reviewsCount: 88 });
});

test('mapFlyOffer resolves serviceDesc for boardGroup, boardDesc, and UAI detection', () => {
  const uaiCases = [
    'UAI',
    'Ultra AI',
    'All Inclusive Ultra',
    'All Inclusive 24h',
    'All Inclusive Plus',
    'All Inclusive+',
    'AI+',
  ];
  for (const serviceDesc of uaiCases) {
    const mapped = mapFlyOffer(
      makeFlyRaw({ catering: 'all_inclusive', serviceDesc }),
      'WAW',
      TODAY_ISO,
    );
    assert.ok(mapped, `Expected mapped offer for ${serviceDesc}`);
    assert.equal(mapped.boardGroup, 'all_inclusive');
    assert.equal(mapped.boardDesc, serviceDesc);
    assert.equal(
      (mapped.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0,
      true,
      `Expected UAI tag for ${serviceDesc}`,
    );
    assert.equal(toV2BoardIndex(mapped.boardGroup, mapped.boardDesc, mapped.tagsMask), 5);
  }

  const serviceDescWithoutCatering = mapFlyOffer(
    makeFlyRaw({ catering: undefined, serviceDesc: 'Ultra AI' }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(serviceDescWithoutCatering);
  assert.equal(serviceDescWithoutCatering.boardGroup, 'all_inclusive');
  assert.equal((serviceDescWithoutCatering.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, true);
  assert.equal(normalizeBoardGroup(undefined, 'UAI'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'Ultra AI'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'AI+'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'All Inclusive+'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'AI Soft'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'AI Light'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'AI 10-23'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'AI_Soft'), 'all_inclusive');
  assert.equal(normalizeBoardGroup(undefined, 'Half Board Plus'), 'hb');
  assert.equal(normalizeBoardGroup(undefined, 'Full Board Plus'), 'fb');
  assert.equal(normalizeBoardGroup(undefined, 'Thai Menu'), 'prog');

  const aiSoftOffer = mapFlyOffer(
    makeFlyRaw({ catering: undefined, serviceDesc: 'AI Soft' }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(aiSoftOffer);
  assert.equal(aiSoftOffer.boardGroup, 'all_inclusive');
  assert.equal((aiSoftOffer.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, false);

  const serviceDescOverridesCateringName = mapFlyOffer(
    makeFlyRaw({
      catering: 'all_inclusive',
      serviceDesc: 'All Inclusive Ultra',
      cateringName: 'All Inclusive',
    }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(serviceDescOverridesCateringName);
  assert.equal(serviceDescOverridesCateringName.boardDesc, 'All Inclusive Ultra');
  assert.equal((serviceDescOverridesCateringName.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, true);

  const cateringNameFallback = mapFlyOffer(
    makeFlyRaw({
      catering: 'all_inclusive',
      serviceDesc: '   ',
      cateringName: 'All Inclusive 24h',
    }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(cateringNameFallback);
  assert.equal(cateringNameFallback.boardDesc, 'All Inclusive 24h');
  assert.equal((cateringNameFallback.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, true);

  const plainAi = mapFlyOffer(
    makeFlyRaw({ catering: 'all_inclusive', serviceDesc: 'All Inclusive' }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(plainAi);
  assert.equal(plainAi.boardGroup, 'all_inclusive');
  assert.equal((plainAi.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, false);
  assert.equal(toV2BoardIndex(plainAi.boardGroup, plainAi.boardDesc, plainAi.tagsMask), 0);
});

test('mapFlyOffer sets TG_ROUND_TRIP, TG_CITY_BREAK, TG_FAMILY, and TG_BEACHFRONT from fly.pl metadata', () => {
  const byObjectTypeRoundTrip = mapFlyOffer(
    makeFlyRaw({ objectType: 'round_trip', region: 'Kreta' }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(byObjectTypeRoundTrip);
  assert.equal((byObjectTypeRoundTrip.tagsMask & TG_ROUND_TRIP) !== 0, true);

  const roundTripRegions = [
    'Wyc. objazdowe',
    'Wyc. Objazdowe',
    'Wyc objazdowa',
    'Wycieczka objazdowa',
    'Wycieczki objazdowe',
    'Wyc. objazdowe - Grecja',
    'Wycieczka objazdowa: Włochy',
    'Grecja - wycieczki objazdowe',
  ];
  for (const region of roundTripRegions) {
    const mapped = mapFlyOffer(makeFlyRaw({ objectType: 'hotel', region }), 'WAW', TODAY_ISO);
    assert.ok(mapped);
    assert.equal(
      (mapped.tagsMask & TG_ROUND_TRIP) !== 0,
      true,
      `Expected TG_ROUND_TRIP for region=${region}`,
    );
  }

  const nonRoundTrip = mapFlyOffer(makeFlyRaw({ objectType: 'hotel', region: 'Kreta' }), 'WAW', TODAY_ISO);
  assert.ok(nonRoundTrip);
  assert.equal((nonRoundTrip.tagsMask & TG_ROUND_TRIP) !== 0, false);

  const cityBreakByType = mapFlyOffer(makeFlyRaw({ objectType: 'city_break' }), 'WAW', TODAY_ISO);
  assert.ok(cityBreakByType);
  assert.equal((cityBreakByType.tagsMask & TG_CITY_BREAK) !== 0, true);

  const cityBreakByAttr = mapFlyOffer(
    makeFlyRaw({ objectType: 'hotel', attributes: ['city_break'] }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(cityBreakByAttr);
  assert.equal((cityBreakByAttr.tagsMask & TG_CITY_BREAK) !== 0, true);

  const beachAttrWithoutCmsFamily = mapFlyOffer(
    makeFlyRaw({
      attributes: ['family_with_child', 'beach_access', 'adults_only', 'water_slides'],
    }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(beachAttrWithoutCmsFamily);
  assert.equal((beachAttrWithoutCmsFamily.tagsMask & TG_FAMILY) !== 0, false);
  assert.equal((beachAttrWithoutCmsFamily.tagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal(beachAttrWithoutCmsFamily.tagsMask & ~TG_MAX_MASK, 0);

  const familyByCmsAttr = mapFlyOffer(
    makeFlyRaw({
      cmsData: {
        tripadvisorRating: 4.6,
        tripadvisorNumReviews: 240,
        flyAttributes: [{ name: 'Dla rodzin z dziećmi' }],
      },
    }),
    'WAW',
    TODAY_ISO,
  );
  assert.ok(familyByCmsAttr);
  assert.equal((familyByCmsAttr.tagsMask & TG_FAMILY) !== 0, true);
  assert.equal((familyByCmsAttr.tagsMask & TG_BEACHFRONT) !== 0, false);
});

test('normalizeHolidayCountryName collapses aliases and EXOTIC_COUNTRY_NORMS covers Karaiby', () => {
  const cases: ReadonlyArray<[string, string]> = [
    ['Tanzania I Zanzibar', 'Tanzania'],
    ['Tanzania i Zanzibar', 'Tanzania'],
    ['Emiraty-Arabskie', 'Emiraty Arabskie'],
    ['Zjednoczone Emiraty Arabskie', 'Emiraty Arabskie'],
    ['Katar Bahrain', 'Katar'],
    ['Wegry', 'Węgry'],
    ['Węgry', 'Węgry'],
    ['HU', 'Węgry'],
    ['Tuerkei', 'Turcja'],
    ['Türkei', 'Turcja'],
    ['Kroatien', 'Chorwacja'],
    ['OM', 'Oman'],
    ['IE', 'Irlandia'],
    ['Spain', 'Hiszpania'],
    ['Stany-Zjednoczone', 'USA'],
    ['Stany Zjednoczone', 'USA'],
    ['USA', 'USA'],
    ['SE', 'Szwecja'],
    ['madera', 'Portugalia'],
    ['Madera', 'Portugalia'],
    ['Macedonia', 'Macedonia Północna'],
    ['macedonia', 'Macedonia Północna'],
    ['Macedonia Polnocna', 'Macedonia Północna'],
    ['Macedonia Północna', 'Macedonia Północna'],
    ['&nbsp;', ''],
    ['&nbsp;Spain&nbsp;', 'Hiszpania'],
    ['Stany&nbsp;Zjednoczone', 'USA'],
    ['&#160;', ''],
    ['  Grecja  ', 'Grecja'],
    ['Karaiby', 'Karaiby'],
    ['   ', ''],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(normalizeHolidayCountryName(raw), expected, `Mismatch for ${raw}`);
  }
  assert.equal(normalizeHolidayCountryName(undefined), '');
  assert.equal(normalizeHolidayCountryName(null), '');
  assert.equal(mapFlyOffer(makeFlyRaw({ country: '&nbsp;' }), 'WAW', TODAY_ISO), null);

  assert.equal(EXOTIC_COUNTRY_NORMS.has('karaiby'), true);
  assert.equal(isExoticCountry('Karaiby'), true);

  const exoticAliasCountries: ReadonlyArray<[string, string]> = [
    ['Tanzania I Zanzibar', 'Tanzania'],
    ['Emiraty-Arabskie', 'Emiraty Arabskie'],
    ['Zjednoczone Emiraty Arabskie', 'Emiraty Arabskie'],
    ['Katar Bahrain', 'Katar'],
    ['OM', 'Oman'],
    ['Karaiby', 'Karaiby'],
  ];
  for (const [rawCountry, expectedCountry] of exoticAliasCountries) {
    const mapped = mapFlyOffer(makeFlyRaw({ country: rawCountry }), 'WAW', TODAY_ISO);
    assert.ok(mapped, `Expected mapped offer for ${rawCountry}`);
    assert.equal(mapped.country, expectedCountry);
    assert.equal(
      (mapped.tagsMask & TG_EXOTIC) !== 0,
      true,
      `Expected TG_EXOTIC for ${rawCountry} -> ${expectedCountry}`,
    );
  }
});

test('FlyProvider runs bounded concurrency via options while providerRunner wires HOLIDAYS_FLY_* env vars', async () => {
  assert.equal(FLY_DEFAULT_CONCURRENCY, 2);
  assert.equal(FLY_DEFAULT_MAX_RETRIES, 2);

  let inFlight = 0;
  let peakInFlight = 0;
  const sleepCalls: number[] = [];
  const provider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY'],
    concurrency: 3,
    paceMs: 1_200,
  });

  const res = await provider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      sleepCalls.push(ms);
    },
    onOfferBatch: () => {},
    fetchImpl: async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
    },
  });

  assert.equal(res.wafBlocked, false);
  assert.equal(res.requestsSent, 12);
  assert.equal(sleepCalls.length, 11);
  assert.ok(sleepCalls.every((ms) => ms === 1_200));
  assert.equal(peakInFlight, 3);
  assert.deepEqual(res.completedOrigins, ['SZY']);

  const prevEnv = process.env.HOLIDAYS_FLY_CONCURRENCY;
  try {
    process.env.HOLIDAYS_FLY_CONCURRENCY = '99';
    let directInFlight = 0;
    let directPeak = 0;
    const directProvider = new FlyProvider({
      planMode: 'plan_a',
      origins: ['SZY'],
      paceMs: 0,
    });
    const directRes = await directProvider.fetchOffers({
      todayIso: TODAY_ISO,
      sleepMs: async () => {},
      onOfferBatch: () => {},
      fetchImpl: async () => {
        directInFlight += 1;
        directPeak = Math.max(directPeak, directInFlight);
        await new Promise((resolve) => setTimeout(resolve, 15));
        directInFlight -= 1;
        return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
      },
    });
    assert.equal(directRes.requestsSent, 12);
    assert.equal(directPeak, FLY_DEFAULT_CONCURRENCY);
  } finally {
    if (prevEnv === undefined) {
      delete process.env.HOLIDAYS_FLY_CONCURRENCY;
    } else {
      process.env.HOLIDAYS_FLY_CONCURRENCY = prevEnv;
    }
  }

  const lanesFromEnv = createPlanBProviderLanes('plan_a', {
    HOLIDAYS_FLY_CONCURRENCY: '99',
    HOLIDAYS_FLY_MAX_RETRIES: '0',
  });
  let envInFlight = 0;
  let envPeak = 0;
  const envFly = lanesFromEnv.laneA[0] as FlyProvider;
  const envRes = await envFly.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async () => {},
    onOfferBatch: () => {},
    fetchImpl: async () => {
      envInFlight += 1;
      envPeak = Math.max(envPeak, envInFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      envInFlight -= 1;
      return new Response('unavailable', { status: 503 });
    },
  });
  assert.equal(envPeak, FLY_MAX_CONCURRENCY);
  assert.equal(envRes.requestsSent, 204);

  const resolvedLanes = resolveProviderLanes({
    baseUrl: '',
    token: '',
    dbPath: ':memory:',
    todayIso: TODAY_ISO,
    nowMs: Date.parse('2026-12-31T00:00:00Z'),
    dryRun: true,
    skipImageHead: true,
    snitchEnv: {},
    planMode: 'plan_a',
    cdnEnv: { HOLIDAYS_FLY_CONCURRENCY: '3', HOLIDAYS_FLY_MAX_RETRIES: '0' },
  });
  let resolvedInFlight = 0;
  let resolvedPeak = 0;
  await resolvedLanes.laneA[0].fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async () => {},
    onOfferBatch: () => {},
    fetchImpl: async () => {
      resolvedInFlight += 1;
      resolvedPeak = Math.max(resolvedPeak, resolvedInFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      resolvedInFlight -= 1;
      return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
    },
  });
  assert.equal(resolvedPeak, 3);
});

test('FlyProvider retries transient 5xx, network ECONNRESET, and AbortError with exponential backoff', async () => {
  assert.equal(isTransientFlyFetchError({ ok: true, status: 200, wafBlocked: false }), false);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 403, wafBlocked: true }), false);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 429, wafBlocked: true }), false);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 429, wafBlocked: false }), true);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 404, wafBlocked: false }), false);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 500, wafBlocked: false }), true);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 503, wafBlocked: false }), true);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 408, wafBlocked: false }), true);
  assert.equal(isTransientFlyFetchError({ ok: false, status: 0, wafBlocked: false }), true);

  const attemptsByMonth = new Map<string, number>();
  const sleepCalls: number[] = [];
  const emitted: HolidayRawOffer[] = [];
  const provider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY'],
    concurrency: 2,
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 500,
  });

  const res = await provider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      sleepCalls.push(ms);
    },
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      const min = parsed.searchParams.get('startDate[min]') ?? '';
      const month = min.slice(0, 7);
      const count = (attemptsByMonth.get(month) ?? 0) + 1;
      attemptsByMonth.set(month, count);
      if (month === '2027-07' && count === 1) {
        return new Response('service unavailable', { status: 503 });
      }
      if (month === '2027-07' && count === 2) {
        const err = new Error('read ECONNRESET');
        err.name = 'FetchError';
        throw err;
      }
      if (month === '2027-08' && count === 1) {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (month === '2027-07') {
        return new Response(
          JSON.stringify({
            data: {
              count: 1,
              offers: [
                makeFlyRaw({
                  id: 'fly-retried-1',
                  departureCode: 'SZY',
                  cmsData: { tripadvisorRating: 4.5, tripadvisorNumReviews: 120 },
                }),
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
    },
  });

  assert.equal(res.wafBlocked, false);
  assert.deepEqual(res.errors, []);
  assert.equal(res.requestsSent, 15);
  assert.equal(res.offersEmitted, 1);
  assert.equal(emitted[0].rating5, 4.5);
  assert.deepEqual(res.completedOrigins, ['SZY']);
  assert.equal(attemptsByMonth.get('2027-07'), 3);
  assert.equal(attemptsByMonth.get('2027-08'), 2);
  const sortedSleeps = [...sleepCalls].sort((a, b) => a - b);
  assert.deepEqual(sortedSleeps, [500, 500, 1_000]);
});

test('FlyProvider never retries WAF 403 or non-transient 404 and records error after retry exhaustion', async () => {
  const wafSleeps: number[] = [];
  const wafBlocks: Array<{ host: string; status: number }> = [];
  const wafProvider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY'],
    concurrency: 2,
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 500,
  });

  const wafRes = await wafProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      wafSleeps.push(ms);
    },
    onOfferBatch: () => {},
    onWafBlock: (host, status) => wafBlocks.push({ host, status }),
    fetchImpl: async () => new Response('forbidden', { status: 403 }),
  });
  assert.equal(wafRes.wafBlocked, true);
  assert.equal(wafRes.requestsSent, 1);
  assert.deepEqual(wafSleeps, []);
  assert.deepEqual(wafBlocks, [{ host: 'fly.pl', status: 403 }]);
  assert.deepEqual(wafRes.completedOrigins, []);

  let retryToWafCount = 0;
  const retryWafBlocks: number[] = [];
  const retryWafRes = await wafProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async () => {},
    onOfferBatch: () => {},
    onWafBlock: (_host, status) => retryWafBlocks.push(status),
    fetchImpl: async () => {
      retryToWafCount += 1;
      if (retryToWafCount === 1) return new Response('gateway timeout', { status: 504 });
      return new Response('blocked', { status: 403, headers: { 'x-is-bot': '1' } });
    },
  });
  assert.equal(retryWafRes.wafBlocked, true);
  assert.equal(retryWafRes.requestsSent, 2);
  assert.deepEqual(retryWafBlocks, [403]);
  assert.deepEqual(retryWafRes.completedOrigins, []);

  const nonTransientSleeps: number[] = [];
  let julyAttempts = 0;
  let augAttempts = 0;
  const exhaustProvider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY', 'IEG'],
    concurrency: 2,
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 250,
  });
  const exhaustRes = await exhaustProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      nonTransientSleeps.push(ms);
    },
    onOfferBatch: () => {},
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      const loc = parsed.searchParams.get('departureLocation[]');
      const min = parsed.searchParams.get('startDate[min]') ?? '';
      if (loc === 'Olsztyn - Mazury' && min.startsWith('2027-07')) {
        julyAttempts += 1;
        return new Response('not found', { status: 404 });
      }
      if (loc === 'Olsztyn - Mazury' && min.startsWith('2027-08')) {
        augAttempts += 1;
        return new Response('bad gateway', { status: 502 });
      }
      return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
    },
  });

  assert.equal(exhaustRes.wafBlocked, false);
  assert.equal(julyAttempts, 1);
  assert.equal(augAttempts, 3);
  assert.deepEqual(nonTransientSleeps, [250, 500]);
  assert.equal(exhaustRes.errors.length, 2);
  assert.deepEqual(exhaustRes.completedOrigins, ['IEG']);
});

test('P1-10: FlyProvider retries transient HTTP 429 with backoff, escalates exhausted 429 to WAF, and aliases TXL/SXF to BER', async () => {
  assert.equal(resolveOfferOriginIata('TXL', 'WAW'), 'BER');
  assert.equal(resolveOfferOriginIata('sxf ', 'WAW'), 'BER');
  assert.equal(resolveOfferOriginIata('FRA', 'BER'), null);
  assert.equal(resolveOfferOriginIata('VIE', 'BER'), null);

  const txlOffer = mapFlyOffer(makeFlyRaw({ departureCode: 'TXL' }), 'BER', TODAY_ISO);
  const sxfOffer = mapFlyOffer(makeFlyRaw({ departureCode: 'SXF' }), 'BER', TODAY_ISO);
  assert.equal(txlOffer?.originIata, 'BER');
  assert.equal(sxfOffer?.originIata, 'BER');

  const retrySleeps: number[] = [];
  const retryWafBlocks: number[] = [];
  let julyAttempts = 0;
  const recoverProvider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY'],
    concurrency: 2,
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 300,
  });
  const recoverRes = await recoverProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      retrySleeps.push(ms);
    },
    onOfferBatch: () => {},
    onWafBlock: (_host, status) => retryWafBlocks.push(status),
    fetchImpl: async (url) => {
      const min = new URL(String(url)).searchParams.get('startDate[min]') ?? '';
      if (min.startsWith('2027-07')) {
        julyAttempts += 1;
        if (julyAttempts <= 2) return new Response('rate limited', { status: 429 });
      }
      return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
    },
  });
  assert.equal(recoverRes.wafBlocked, false);
  assert.deepEqual(retryWafBlocks, []);
  assert.deepEqual(retrySleeps, [300, 600]);
  assert.equal(julyAttempts, 3);
  assert.deepEqual(recoverRes.completedOrigins, ['SZY']);

  const exhaustSleeps: number[] = [];
  const exhaustBlocks: Array<{ host: string; status: number }> = [];
  const exhaustProvider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['SZY', 'IEG'],
    concurrency: 2,
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 100,
  });
  const exhaustRes = await exhaustProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async (ms) => {
      exhaustSleeps.push(ms);
    },
    onOfferBatch: () => {},
    onWafBlock: (host, status) => exhaustBlocks.push({ host, status }),
    fetchImpl: async () => new Response('too many requests', { status: 429 }),
  });
  assert.equal(exhaustRes.wafBlocked, true);
  assert.equal(exhaustRes.requestsSent, 3);
  assert.deepEqual(exhaustSleeps, [100, 200]);
  assert.deepEqual(exhaustBlocks, [{ host: 'fly.pl', status: 429 }]);
  assert.deepEqual(exhaustRes.completedOrigins, []);

  const botBlocks: number[] = [];
  const botRes = await exhaustProvider.fetchOffers({
    todayIso: TODAY_ISO,
    sleepMs: async () => {},
    onOfferBatch: () => {},
    onWafBlock: (_host, status) => botBlocks.push(status),
    fetchImpl: async () => new Response('bot blocked', { status: 429, headers: { 'x-is-bot': '1' } }),
  });
  assert.equal(botRes.wafBlocked, true);
  assert.equal(botRes.requestsSent, 1);
  assert.deepEqual(botBlocks, [429]);
});
