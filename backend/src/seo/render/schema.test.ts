import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aggregateOfferSchema,
  breadcrumbSchema,
  collectionPageSchema,
  eventSchema,
  faqSchema,
  itemListSchema,
  jsonLdScript,
  organizationSchema,
  restaurantSchema,
  touristDestinationSchema,
  tripOfferSchema,
} from './schema';

test('jsonLdScript escapes closing script tags and HTML comments safely', () => {
  const html = jsonLdScript({ text: 'Hello </script><!-- evil --><script>alert(1)</script>' });
  assert.ok(html.startsWith('<script type="application/ld+json">'));
  assert.ok(html.endsWith('</script>'));
  assert.ok(html.includes('<\\/script>'));
  assert.ok(html.includes('<\\!--'));
  const inner = html.slice('<script type="application/ld+json">'.length, -'</script>'.length);
  assert.ok(!inner.includes('</script>'));
});

test('organization, breadcrumb, faq, collectionPage, and itemList builders return valid JSON-LD', () => {
  const org = organizationSchema();
  assert.equal(org['@type'], 'Organization');
  assert.equal(org['@id'], 'https://panperyskop.app/#organization');

  const crumbs = breadcrumbSchema([
    { label: 'Strona główna', href: '/' },
    { label: 'Wakacje', href: '/wakacje' },
    { label: 'Egipt' },
  ]);
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.equal((crumbs.itemListElement as unknown[]).length, 3);

  const faq = faqSchema([{ q: 'Ile kosztują wakacje?', a: 'Od 1 200 zł.' }]);
  assert.equal(faq['@type'], 'FAQPage');

  const col = collectionPageSchema({
    path: '/wakacje',
    name: 'Wakacje all inclusive',
    description: 'Zestawienie ofert wakacyjnych.',
    dateModified: '2026-12-10',
  });
  assert.equal(col['@type'], 'CollectionPage');
  assert.equal(col.url, 'https://panperyskop.app/wakacje');
  assert.equal('numberOfItems' in col, false);

  const list = itemListSchema({
    name: 'Top kierunki',
    path: '/wakacje',
    items: [{ name: 'Egipt', path: '/wakacje/egipt' }],
  });
  assert.equal(list['@type'], 'ItemList');
  assert.equal(list.numberOfItems, 1);
});

test('offer, trip, destination, event, and restaurant builders set required schema.org fields', () => {
  const agg = aggregateOfferSchema({ lowPrice: 1299.6, highPrice: 4999, offerCount: 18, path: '/wakacje/egipt' });
  assert.equal(agg['@type'], 'AggregateOffer');
  assert.equal(agg.lowPrice, 1300);
  assert.equal(agg.priceCurrency, 'PLN');

  const trip = tripOfferSchema({
    name: 'Wakacje Egipt All Inclusive',
    path: '/wakacje/egipt',
    lowPrice: 1450,
    highPrice: 3900,
    offerCount: 12,
    itineraryNames: ['Hurghada', 'Marsa Alam'],
  });
  assert.equal(trip['@type'], 'TouristTrip');
  assert.equal((trip.offers as Record<string, unknown>)['@type'], 'AggregateOffer');

  const dest = touristDestinationSchema({
    name: 'Barcelona',
    description: 'City-break nad Morzem Śródziemnym.',
    path: '/city-break/barcelona',
    country: 'Hiszpania',
    lat: 41.3874,
    lng: 2.1686,
  });
  assert.equal(dest['@type'], 'TouristDestination');
  assert.equal((dest.geo as Record<string, unknown>)['@type'], 'GeoCoordinates');

  const ev = eventSchema({
    name: 'Maraton w Walencji',
    startDate: '2026-12-06',
    locationName: 'Walencja',
    city: 'Walencja',
    country: 'ES',
    eventType: 'SportsEvent',
  });
  assert.equal(ev['@type'], 'SportsEvent');

  const rest = restaurantSchema({
    name: 'Bottiglieria 1881',
    address: 'Bocheńska 5',
    city: 'Kraków',
    cuisine: 'Kuchnia kreatywna',
    award: '2 gwiazdki Michelin',
    lat: 50.049,
    lng: 19.946,
  });
  assert.equal(rest['@type'], 'Restaurant');
  assert.equal(rest.award, '2 gwiazdki Michelin');
});

test('eventSchema emits InStock or SoldOut availability and keeps non-sold-out without offersUrl unchanged', () => {
  const plain = eventSchema({
    name: 'Koncert w klubie',
    startDate: '2026-12-12T20:00:00',
    path: '/wydarzenia/poznan',
    locationName: 'Tama',
    city: 'Poznań',
    country: 'PL',
  });
  assert.equal('offers' in plain, false);

  const explicitNotSoldOut = eventSchema({
    name: 'Koncert w klubie',
    startDate: '2026-12-12T20:00:00',
    path: '/wydarzenia/poznan',
    locationName: 'Tama',
    isSoldOut: false,
  });
  assert.equal('offers' in explicitNotSoldOut, false);

  const inStockWithUrl = eventSchema({
    name: 'Koncert z biletami',
    startDate: '2026-12-12T20:00:00',
    locationName: 'Tama',
    offersUrl: 'https://tickets.example/1',
  });
  assert.deepEqual(inStockWithUrl.offers, {
    '@type': 'Offer',
    url: 'https://tickets.example/1',
    availability: 'https://schema.org/InStock',
  });

  const soldOutWithUrl = eventSchema({
    name: 'Wyprzedany koncert',
    startDate: '2026-12-12T20:00:00',
    locationName: 'Tama',
    offersUrl: 'https://tickets.example/2',
    isSoldOut: true,
  });
  assert.deepEqual(soldOutWithUrl.offers, {
    '@type': 'Offer',
    url: 'https://tickets.example/2',
    availability: 'https://schema.org/SoldOut',
  });

  const soldOutPageOnly = eventSchema({
    name: 'Wyprzedany stand-up',
    startDate: '2026-12-13T19:30:00',
    path: '/wydarzenia/poznan',
    locationName: 'Scena na Piętrze',
    isSoldOut: true,
  });
  assert.deepEqual(soldOutPageOnly.offers, {
    '@type': 'Offer',
    url: 'https://panperyskop.app/wydarzenia/poznan',
    availability: 'https://schema.org/SoldOut',
  });
});
