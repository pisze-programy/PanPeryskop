import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKupEvent, kupTagsFor, decodeHtmlEntities, scanKupEvents } from '../src/seed/providers/kupbilecik';
import { aggregateDayCandidates } from '../src/seed/core/aggregate';

const DAY = '2026-09-08';
// Warsaw midnight for 2026-09-08 (UTC+2): 2026-09-07 22:00 UTC.
const DAY_MS = Date.UTC(2026, 8, 7, 22, 0, 0);

function ev(over: Record<string, unknown>): Record<string, unknown> {
  return {
    Id: 185922,
    Name: 'Spektakl komediowy "Miłość i polityka"',
    Date: '2026-09-08 16:00:00',
    City: 'Koszalin',
    Category: { Type: 'teatr', SubCategory: { Type: 'teatr_komedia' } },
    Images: { Image: 'https://www.kupbilecik.pl/img/gal_baza/x.webp?t=1', Mini: 'https://www.kupbilecik.pl/img/gal_baza/x_m.webp?t=1' },
    TicketsInfo: { Price: 140 },
    Object: { Name: 'Bałtycki Teatr Dramatyczny', Address: 'Plac Teatralny 1', Code: '75-729', Location: { Lat: '54.186285', Long: '16.184757' } },
    Link: 'https://www.kupbilecik.pl/imprezy/185922/Koszalin/x/?utm_source=pp&utm_medium=631',
    ...over,
  };
}

test('parseKupEvent: maps the direct-API row onto a candidate (price, coords, affiliate link)', () => {
  const [c] = parseKupEvent(ev({}), DAY, DAY_MS);
  assert.ok(c);
  assert.equal(c.externalId, 'kupbilecik-185922-20260908');
  assert.equal(c.startMs - DAY_MS, 16 * 60 * 60_000);
  assert.equal(c.title, 'Spektakl komediowy "Miłość i polityka"');
  assert.equal(c.lat, 54.186285);
  assert.equal(c.lng, 16.184757);
  assert.equal(c.price, 140);
  assert.equal(c.venue, 'Bałtycki Teatr Dramatyczny');
  assert.equal(c.city, 'Koszalin');
  assert.equal(c.mediaUrl, 'https://www.kupbilecik.pl/img/gal_baza/x.webp?t=1');
  // The preview uses the full image so its aspect matches (no story jump).
  assert.equal(c.thumbUrl, 'https://www.kupbilecik.pl/img/gal_baza/x.webp?t=1');
  assert.match(c.link, /^https:\/\/www\.kupbilecik\.pl\/imprezy\/185922\//);
  assert.match(c.link, /utm_source=pp&utm_medium=631/, 'affiliate params stamped into the link');
  assert.deepEqual(c.tags, ['teatr']);
  assert.equal(c.isSoldOut, false);
  assert.deepEqual(c.times, ['16:00']);
  assert.deepEqual(c.showtimeBooking, [{ time: '16:00', kind: 'link', params: { url: c.link } }], 'per-showtime link = this performance page');
  assert.deepEqual(parseKupEvent(ev({ Date: '2026-09-20 19:00:00' }), DAY, DAY_MS), [], 'other-day rows are dropped');
});

test('parseKupEvent: null price and missing image handled', () => {
  const [c] = parseKupEvent(ev({ TicketsInfo: { Price: null }, Images: { Image: undefined, Mini: undefined } }), DAY, DAY_MS);
  assert.ok(c);
  assert.equal(c.price, null);
  assert.equal(c.mediaUrl, '');
  assert.equal(c.thumbUrl, null);
});

test('kupTagsFor: safe types + reviewed ambiguous map', () => {
  const tag = (t: string, s?: string) => kupTagsFor({ Type: t, SubCategory: { Type: s } });
  assert.deepEqual(tag('muzyka'), ['muzyka']);
  assert.deepEqual(tag('teatr', 'teatr_komedia'), ['teatr']);
  assert.deepEqual(tag('standup'), ['komedia']);
  assert.deepEqual(tag('kabaret'), ['komedia']);
  assert.deepEqual(tag('impro'), ['komedia'], 'impro → komedia (comedy improv shows)');
  assert.deepEqual(tag('film'), ['filmy']);
  assert.deepEqual(tag('sport'), ['inne']);
  assert.deepEqual(tag('inne'), ['inne'], 'catch-all bag');
  // Reviewed ambiguous:
  assert.deepEqual(tag('teatr', 'teatr_widowisko'), ['inne'], 'rewia/widowisko → inne');
  assert.deepEqual(tag('dzieci'), ['inne']);
  assert.deepEqual(tag('festiwal'), ['inne']);
  assert.equal(kupTagsFor(null), null);
  assert.equal(kupTagsFor({ Type: 'coś_nowego' }), null, 'unknown type stays untagged');
});

test('kupTagsFor: classifies unmapped music concerts and music festivals without false positives', () => {
  assert.deepEqual(
    kupTagsFor(null, { title: 'Michael Jackson Classic Piano Concert By Candle Glow' }),
    ['muzyka'],
  );
  assert.deepEqual(kupTagsFor(null, { title: 'Magia Świąt na fortepianie!' }), ['muzyka']);
  assert.deepEqual(kupTagsFor(null, { title: 'Koncert z muzyką filmową' }), ['muzyka']);
  assert.deepEqual(
    kupTagsFor(null, { title: 'K-POP Koncert: Taneczna Mikołajkowa Misja "Łowcy Gwiazd"' }),
    ['muzyka'],
  );
  assert.deepEqual(
    kupTagsFor(null, {
      title: 'Pluto "Podróż"',
      link: 'https://www.kupbilecik.pl/pl/event/227313/rzeszow/koncert-pluto?utm_source=pp&utm_medium=631',
    }),
    ['muzyka'],
  );
  assert.deepEqual(
    kupTagsFor({ Type: 'festiwal' }, { title: 'Lyski Rock Festival 2027' }),
    ['muzyka'],
  );
  assert.deepEqual(
    kupTagsFor({ Type: 'festiwal' }, { title: 'Festiwal Ezoteryki i Rozwoju Osobistego EzoFest' }),
    ['inne'],
  );
  assert.equal(
    kupTagsFor(null, {
      title: 'Spektakl kabaretowy',
      link: 'https://www.kupbilecik.pl/pl/event/226808/jawor/kabaret-flanele-lo-jazzu',
    }),
    null,
  );
  assert.equal(kupTagsFor(null, { title: 'Spektakl świąteczny dla dzieci' }), null);
  assert.equal(kupTagsFor(null, { title: 'Genialna czarna komedia' }), null);
  assert.equal(kupTagsFor(null, { title: 'Festiwal Rękodzieła Cudeńka' }), null);
  assert.equal(kupTagsFor(null, { title: 'Bazar Smaków Świata w Łodzi' }), null);
  assert.equal(kupTagsFor(null, { title: 'Iluzjonista Marcin Gogołowicz - Rodzinny Pokaz Iluzji' }), null);

  const [parsed] = parseKupEvent(
    ev({
      Name: 'Koncert Wiedeński &quot;Z Wiednia na Broadway&quot;',
      Category: { Type: '' },
    }),
    DAY,
    DAY_MS,
  );
  assert.deepEqual(parsed?.tags, ['muzyka']);
});

test('aggregateDayCandidates: two performances of the same event-day-venue → one post with showtimes[]', () => {
  const a = parseKupEvent(ev({ Id: 185922, Date: '2026-09-08 16:00:00' }), DAY, DAY_MS);
  const b = parseKupEvent(ev({
    Id: 185927,
    Date: '2026-09-08 19:00:00',
    TicketsInfo: { Price: 120 },
    Link: 'https://www.kupbilecik.pl/imprezy/185927/Koszalin/x/?utm_source=pp&utm_medium=631',
  }), DAY, DAY_MS);
  const merged = aggregateDayCandidates([...a, ...b]);
  assert.equal(merged.length, 1, 'no duplicate posts for one event-day-venue');
  assert.equal(merged[0].externalId, 'kupbilecik-185922-20260908', 'earliest performance stays canonical');
  assert.deepEqual(merged[0].times, ['16:00', '19:00'], 'showtimes are the union');
  assert.equal(merged[0].price, 120, 'cheapest known price survives');
  // Each showtime keeps its OWN page link (like cinema per-session bookings).
  assert.equal(merged[0].showtimeBooking?.length, 2, 'booking identities are unioned per time');
  const byTime = new Map(merged[0].showtimeBooking!.map((b) => [b.time, b]));
  assert.equal(byTime.get('16:00')?.kind, 'link');
  assert.match(byTime.get('16:00')!.params.url, /\/imprezy\/185922\//, '16:00 → 16:00 page');
  assert.match(byTime.get('19:00')!.params.url, /\/imprezy\/185927\//, '19:00 → 19:00 page');
});

test('parseKupEvent: sold-out requires both Price === 0 and PriceWithFee === 0 and keeps price null', () => {
  const [soldOut] = parseKupEvent(ev({ TicketsInfo: { Price: 0, PriceWithFee: 0 } }), DAY, DAY_MS);
  assert.equal(soldOut.isSoldOut, true);
  assert.equal(soldOut.price, null);

  const [soldOutStrings] = parseKupEvent(ev({ TicketsInfo: { Price: '0', PriceWithFee: '0' } }), DAY, DAY_MS);
  assert.equal(soldOutStrings.isSoldOut, true);
  assert.equal(soldOutStrings.price, null);

  const [onSale] = parseKupEvent(ev({ TicketsInfo: { Price: 120, PriceWithFee: 129 } }), DAY, DAY_MS);
  assert.equal(onSale.isSoldOut, false);
  assert.equal(onSale.price, 120);

  const [nullPrice] = parseKupEvent(ev({ TicketsInfo: { Price: null, PriceWithFee: null } }), DAY, DAY_MS);
  assert.equal(nullPrice.isSoldOut, false);
  assert.equal(nullPrice.price, null);

  const [zeroPriceWithFee] = parseKupEvent(ev({ TicketsInfo: { Price: 0, PriceWithFee: 15 } }), DAY, DAY_MS);
  assert.equal(zeroPriceWithFee.isSoldOut, false);
  assert.equal(zeroPriceWithFee.price, null);

  const [zeroPriceMissingFee] = parseKupEvent(ev({ TicketsInfo: { Price: 0 } }), DAY, DAY_MS);
  assert.equal(zeroPriceMissingFee.isSoldOut, false);
  assert.equal(zeroPriceMissingFee.price, null);
});

test('scanKupEvents: preserves TicketsInfo.PriceWithFee through trimming for sold-out detection', async () => {
  const catalog = JSON.stringify({
    events: [
      ev({ Id: 185930, TicketsInfo: { Currency: 'PLN', Price: 0, PriceWithFee: 0 } }),
      ev({ Id: 185931, TicketsInfo: { Currency: 'PLN', Price: 120, PriceWithFee: 129 } }),
    ],
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(catalog));
      controller.close();
    },
  });
  const { byDay } = await scanKupEvents(stream, 5, { startDay: DAY });
  const rows = byDay.get(DAY) ?? [];
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].TicketsInfo, { Price: 0, PriceWithFee: 0 });
  assert.deepEqual(rows[1].TicketsInfo, { Price: 120, PriceWithFee: 129 });

  const [soldOut] = parseKupEvent(rows[0], DAY, DAY_MS);
  const [onSale] = parseKupEvent(rows[1], DAY, DAY_MS);
  assert.equal(soldOut.isSoldOut, true);
  assert.equal(soldOut.price, null);
  assert.equal(onSale.isSoldOut, false);
  assert.equal(onSale.price, 120);
});

test('aggregateDayCandidates: sold-out and on-sale KupBilecik showtimes merge without zero price', () => {
  const soldOut = parseKupEvent(
    ev({ Id: 185940, Date: '2026-09-08 16:00:00', TicketsInfo: { Price: 0, PriceWithFee: 0 } }),
    DAY,
    DAY_MS,
  );
  const onSale = parseKupEvent(
    ev({ Id: 185941, Date: '2026-09-08 19:00:00', TicketsInfo: { Price: 120, PriceWithFee: 129 } }),
    DAY,
    DAY_MS,
  );
  const [mixed] = aggregateDayCandidates([...soldOut, ...onSale]);
  assert.equal(mixed.isSoldOut, false);
  assert.equal(mixed.price, 120);

  const soldOut2 = parseKupEvent(
    ev({ Id: 185942, Date: '2026-09-08 21:00:00', TicketsInfo: { Price: 0, PriceWithFee: 0 } }),
    DAY,
    DAY_MS,
  );
  const [allSoldOut] = aggregateDayCandidates([...soldOut, ...soldOut2]);
  assert.equal(allSoldOut.isSoldOut, true);
  assert.equal(allSoldOut.price, null);
});

test('decodeHtmlEntities: API leaves &quot; in some names', () => {
  assert.equal(decodeHtmlEntities('Kabaret Ani Mru-Mru &quot;Mniej&quot;'), 'Kabaret Ani Mru-Mru "Mniej"');
  assert.equal(decodeHtmlEntities('normal &amp; ok &#039;x&#039; &lt;y&gt;'), "normal & ok 'x' <y>");
});
