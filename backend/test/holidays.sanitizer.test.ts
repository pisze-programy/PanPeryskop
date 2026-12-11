import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWakacjeOfferUrl,
  canonicalizeTuiOfferUrl,
  canonicalizeWakacjeImageUrl,
  isAllowedImageUrl,
  isAllowedOfferUrl,
  MAX_CHUNK_BYTES,
  MAX_CHUNK_OFFERS,
  rewriteTuiImageUrl,
  validateAndStripChunk,
  validateOfferWire,
} from '../src/holidays/urlSanitizer';
import { TG_MAX_MASK, TG_ROUND_TRIP } from '../src/holidays/signals';
import type { HolidayOfferWire } from '../src/holidays/types';

function sampleOffer(overrides: Partial<HolidayOfferWire> = {}): HolidayOfferWire {
  return {
    id: 'wk:123456',
    h: 'Hotel Casa Mare Resort',
    c: 'Egipt',
    r: 'Marsa El Alam',
    o: 'Itaka',
    s: 5,
    rt: 4.4,
    rc: 292,
    or: 'POZ',
    d: '2027-01-12',
    n: 7,
    b: 'all_inclusive',
    bd: 'All Inclusive 24h',
    z: 1699,
    im: 'https://i.wakacje.pl/no-index/hotel/casa-mare-123-570-428.jpg',
    u: 'https://www.wakacje.pl/oferty/egipt/marsa-el-alam/marsa-el-alam/hotel-casa-mare-123456.html',
    sh: 'wakacje.pl',
    sc: 78.4,
    fl: 9,
    tg: 17,
    bg: 'all_inclusive',
    ...overrides,
  };
}

test('buildWakacjeOfferUrl accepts 1-segment round-trip, 2-segment island, and 3-segment mainland URLs', () => {
  const roundTripUrl = buildWakacjeOfferUrl('maroko', '', null, 'cesarskie-miasta', 193125);
  assert.equal(
    roundTripUrl,
    'https://www.wakacje.pl/oferty/maroko/cesarskie-miasta-193125.html',
  );
  assert.equal(
    buildWakacjeOfferUrl('maroko', undefined, undefined, 'cesarskie-miasta', 193125),
    'https://www.wakacje.pl/oferty/maroko/cesarskie-miasta-193125.html',
  );
  assert.equal(buildWakacjeOfferUrl('', 'hurghada', null, 'hotel', 100), null);
  assert.equal(
    isAllowedOfferUrl('https://www.wakacje.pl/oferty/cesarskie-miasta-193125.html', 'wakacje.pl'),
    false,
  );
  assert.equal(
    isAllowedOfferUrl('https://www.wakacje.pl/oferty/a/b/c/d/hotel-1.html', 'wakacje.pl'),
    false,
  );

  const islandUrl = buildWakacjeOfferUrl('malediwy', 'atol-ari', null, 'sun-island-resort', 90123);
  assert.equal(
    islandUrl,
    'https://www.wakacje.pl/oferty/malediwy/atol-ari/sun-island-resort-90123.html',
  );
  const mainlandUrl = buildWakacjeOfferUrl(
    'egipt',
    'marsa-el-alam',
    'madinat-coraya',
    'jaz-grand-marsa',
    256221,
  );
  assert.equal(
    mainlandUrl,
    'https://www.wakacje.pl/oferty/egipt/marsa-el-alam/madinat-coraya/jaz-grand-marsa-256221.html',
  );
  const roundTripImg = canonicalizeWakacjeImageUrl(
    '/no-index/wycieczki-objazdowe/cesarskie-miasta-193125-570-428.jpg',
  );
  assert.equal(
    roundTripImg,
    'https://i.wakacje.pl/no-index/wycieczki-objazdowe/cesarskie-miasta-193125-570-428.jpg',
  );
  assert.equal(isAllowedImageUrl(roundTripImg!), true);
  assert.equal(
    validateOfferWire(
      sampleOffer({
        u: roundTripUrl!,
        im: roundTripImg!,
        r: 'Wycieczka objazdowa',
        tg: TG_ROUND_TRIP,
      }),
    ),
    null,
  );
  assert.equal(validateOfferWire(sampleOffer({ u: islandUrl! })), null);
});

test('canonicalizeTuiOfferUrl accepts 0..3 region segments and city-break paths without query params', () => {
  const zeroRegion = canonicalizeTuiOfferUrl(
    '/wypoczynek/malediwy/sun-island-mle100/OfferCodeWS/WAWMLE202701121200L07MLE100AA02?utm_source=x',
  );
  assert.equal(
    zeroRegion,
    'https://www.tui.pl/wypoczynek/malediwy/sun-island-mle100/OfferCodeWS/WAWMLE202701121200L07MLE100AA02',
  );
  const cityBreak = canonicalizeTuiOfferUrl(
    'https://www.tui.pl/city-break/wlochy/rzym/lazio/hotel-roma-rom123/OfferCodeWS/WAWROM202702011000L03ROM123BB02',
  );
  assert.ok(cityBreak);
  const img = rewriteTuiImageUrl('https://r.dcs.redcdn.pl/http/o2/TUI/hotels/SSH12021/w2324/25233117.jpg');
  assert.equal(
    img,
    'https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/SSH12021/w2324/25233117.jpg?dstw=360&dsth=270&type=1&quality=80',
  );
  assert.equal(
    validateOfferWire(sampleOffer({ sh: 'tui.pl', u: cityBreak!, im: img! })),
    null,
  );
});

test('validateOfferWire enforces TG_ROUND_TRIP, TG_MAX_MASK, HTTPS images, and rejects bad tokens', () => {
  assert.equal(TG_ROUND_TRIP, 1024);
  assert.equal(TG_MAX_MASK, 4095);
  assert.ok(validateOfferWire(sampleOffer({ u: 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-1.html?ref=1' })));
  assert.ok(validateOfferWire(sampleOffer({ im: 'http://i.wakacje.pl/no-index/hotel/a.jpg' })));
  assert.ok(validateOfferWire(sampleOffer({ im: 'https://evil.example.com/photo.jpg' })));
  assert.equal(validateOfferWire(sampleOffer({ tg: TG_ROUND_TRIP })), null);
  assert.equal(validateOfferWire(sampleOffer({ tg: TG_MAX_MASK })), null);
  assert.ok(validateOfferWire(sampleOffer({ tg: TG_MAX_MASK + 1 })));
  assert.ok(validateOfferWire(sampleOffer({ bg: 'drop' })));
  assert.ok(validateOfferWire({ ...sampleOffer(), b: 'ai' }));
  assert.ok(validateOfferWire({ ...sampleOffer(), bg: 'ai' }));
  assert.equal(
    validateOfferWire(sampleOffer({ dp: 25, pp: 2265, ds: 'hist', bg: 'drop' })),
    null,
  );
  assert.equal(
    canonicalizeWakacjeImageUrl('/no-index/hotel/test-570-428.jpg?foo=bar'),
    'https://i.wakacje.pl/no-index/hotel/test-570-428.jpg',
  );
});

test('validateAndStripChunk enforces 200 offer and 128 KiB byte ceilings fail-closed', () => {
  const valid = validateAndStripChunk([sampleOffer(), sampleOffer({ id: 'wk:123457' })]);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.innerPayload.startsWith('{'), true);
    assert.equal(valid.value.innerPayload.endsWith('}'), true);
    const parsed = JSON.parse(`[${valid.value.innerPayload}]`) as HolidayOfferWire[];
    assert.equal(parsed.length, 2);
  }

  const tooMany = Array.from({ length: MAX_CHUNK_OFFERS + 1 }, (_, i) =>
    sampleOffer({ id: `wk:${i + 1}` }),
  );
  const resCount = validateAndStripChunk(tooMany);
  assert.equal(resCount.ok, false);

  const oversized = Array.from({ length: 200 }, (_, i) =>
    sampleOffer({
      id: `wk:${i + 1}`,
      h: `Hotel ${'X'.repeat(180)}`,
      r: `Region ${'Y'.repeat(100)}`,
      bd: `All Inclusive ${'Z'.repeat(90)}`,
      u: `https://www.wakacje.pl/oferty/egipt/marsa-el-alam/madinat-coraya/${'a'.repeat(120)}-${i + 1}.html`,
      im: `https://i.wakacje.pl/no-index/hotel/${'b'.repeat(120)}-${i + 1}-570-428.jpg`,
    }),
  );
  const rawBytes = new TextEncoder().encode(JSON.stringify(oversized)).byteLength;
  assert.ok(rawBytes > MAX_CHUNK_BYTES);
  const resBytes = validateAndStripChunk(oversized);
  assert.equal(resBytes.ok, false);
});

test('validateAndStripChunk strips unknown keys and rejects duplicate offer ids', () => {
  const withExtras = [
    { ...sampleOffer({ id: 'wk:101' }), injected: 'drop-me', debugScore: 999 },
    sampleOffer({ id: 'wk:102' }),
  ];
  const stripped = validateAndStripChunk(withExtras);
  assert.equal(stripped.ok, true);
  if (stripped.ok) {
    assert.equal('injected' in (stripped.value.offers[0] as unknown as Record<string, unknown>), false);
    assert.equal(stripped.value.innerPayload.includes('injected'), false);
    assert.equal(stripped.value.innerPayload.includes('debugScore'), false);
  }

  const duplicated = validateAndStripChunk([
    sampleOffer({ id: 'wk:101' }),
    sampleOffer({ id: 'wk:101' }),
  ]);
  assert.equal(duplicated.ok, false);
  if (!duplicated.ok) {
    assert.match(duplicated.error, /duplicate offer id/i);
  }
});

test('validateOfferWire accepts 2-decimal ratings and score bounds [0, 100] while rejecting out-of-range values', () => {
  assert.equal(validateOfferWire(sampleOffer({ rt: 4.75, sc: 0 })), null);
  assert.equal(validateOfferWire(sampleOffer({ rt: 4.95, sc: 100 })), null);
  assert.ok(validateOfferWire(sampleOffer({ rt: 5.01 })));
  assert.ok(validateOfferWire(sampleOffer({ sc: -0.1 })));
  assert.ok(validateOfferWire(sampleOffer({ sc: 100.1 })));
  const chunk = validateAndStripChunk([sampleOffer({ id: 'wk:201', rt: 4.95, rc: 320, sc: 71.6 })]);
  assert.equal(chunk.ok, true);
  if (chunk.ok) {
    assert.equal(chunk.value.offers[0].rt, 4.95);
    assert.equal(chunk.value.offers[0].sc, 71.6);
  }
});
