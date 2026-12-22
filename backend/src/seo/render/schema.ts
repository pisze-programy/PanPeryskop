import { APP_STORE_URL, CONTACT_EMAIL } from '../../config/seo';
import { PUBLIC_BASE } from '../../travel/webpage';
import { canonicalUrl } from '../domain/paths';
import type { SeoBreadcrumb, SeoFaqItem } from '../domain/types';

const ORG_ID = `${PUBLIC_BASE}/#organization`;

export type JsonLdObject = Record<string, unknown>;

export interface CollectionPageSchemaOptions {
  path: string;
  name: string;
  description: string;
  dateModified?: string;
  inLanguage?: string;
}

export interface ItemListEntry {
  name: string;
  path?: string;
  url?: string;
  description?: string;
}

export interface ItemListSchemaOptions {
  name: string;
  path?: string;
  items: ItemListEntry[];
}

export interface AggregateOfferSchemaOptions {
  lowPrice: number;
  highPrice?: number;
  offerCount: number;
  priceCurrency?: string;
  path?: string;
  url?: string;
}

export interface TripOfferSchemaOptions {
  name: string;
  description?: string;
  path?: string;
  url?: string;
  lowPrice: number;
  highPrice?: number;
  offerCount?: number;
  priceCurrency?: string;
  providerName?: string;
  touristType?: string;
  itineraryNames?: string[];
}

export interface TouristDestinationSchemaOptions {
  name: string;
  description: string;
  path?: string;
  url?: string;
  country?: string;
  lat?: number;
  lng?: number;
  image?: string;
  touristType?: string[];
}

export interface EventSchemaOptions {
  name: string;
  startDate: string;
  endDate?: string;
  path?: string;
  url?: string;
  locationName: string;
  city?: string;
  country?: string;
  description?: string;
  image?: string;
  eventType?: 'Event' | 'SportsEvent' | 'MusicEvent';
  offersUrl?: string;
  isSoldOut?: boolean;
}

export interface RestaurantSchemaOptions {
  name: string;
  address?: string;
  city: string;
  country?: string;
  cuisine?: string;
  url?: string;
  lat?: number;
  lng?: number;
  award?: string;
}

function escapeJsonLd(json: string): string {
  return json
    .replace(/<\//g, '<\\/')
    .replace(/<!--/g, '<\\!--')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function jsonLdScript(data: unknown): string {
  const safe = escapeJsonLd(JSON.stringify(data));
  return `<script type="application/ld+json">${safe}</script>`;
}

export function organizationSchema(): JsonLdObject {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'Pan Peryskop',
    url: `${PUBLIC_BASE}/`,
    logo: `${PUBLIC_BASE}/assets/logo.png`,
    email: CONTACT_EMAIL,
    sameAs: [APP_STORE_URL],
  };
}

function breadcrumbElement(item: SeoBreadcrumb, index: number): JsonLdObject {
  const base: JsonLdObject = {
    '@type': 'ListItem',
    position: index + 1,
    name: item.label,
  };
  if (item.href) base.item = canonicalUrl(item.href);
  return base;
}

export function breadcrumbSchema(items: SeoBreadcrumb[]): JsonLdObject {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(breadcrumbElement),
  };
}

export function faqSchema(items: SeoFaqItem[]): JsonLdObject {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  };
}

export function collectionPageSchema(opts: CollectionPageSchemaOptions): JsonLdObject {
  const url = canonicalUrl(opts.path);
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${url}#webpage`,
    url,
    name: opts.name,
    description: opts.description,
    inLanguage: opts.inLanguage ?? 'pl',
    isPartOf: { '@id': `${PUBLIC_BASE}/#website` },
    publisher: { '@id': ORG_ID },
  };
  if (opts.dateModified) schema.dateModified = opts.dateModified;
  return schema;
}

function itemListElement(entry: ItemListEntry, index: number): JsonLdObject {
  const url = entry.url ?? (entry.path ? canonicalUrl(entry.path) : undefined);
  const node: JsonLdObject = {
    '@type': 'ListItem',
    position: index + 1,
    name: entry.name,
  };
  if (url) node.url = url;
  if (entry.description) node.description = entry.description;
  return node;
}

export function itemListSchema(opts: ItemListSchemaOptions): JsonLdObject {
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: opts.name,
    numberOfItems: opts.items.length,
    itemListElement: opts.items.map(itemListElement),
  };
  if (opts.path) schema.url = canonicalUrl(opts.path);
  return schema;
}

export function aggregateOfferSchema(opts: AggregateOfferSchemaOptions): JsonLdObject {
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'AggregateOffer',
    priceCurrency: opts.priceCurrency ?? 'PLN',
    lowPrice: Math.round(opts.lowPrice),
    offerCount: opts.offerCount,
    availability: 'https://schema.org/InStock',
  };
  if (opts.highPrice !== undefined) schema.highPrice = Math.round(opts.highPrice);
  const url = opts.url ?? (opts.path ? canonicalUrl(opts.path) : undefined);
  if (url) schema.url = url;
  return schema;
}

function buildAggregateTripOffer(
  opts: TripOfferSchemaOptions,
  currency: string,
  url: string | undefined,
): JsonLdObject {
  const agg: JsonLdObject = {
    '@type': 'AggregateOffer',
    priceCurrency: currency,
    lowPrice: Math.round(opts.lowPrice),
    offerCount: opts.offerCount,
    availability: 'https://schema.org/InStock',
  };
  if (opts.highPrice !== undefined) agg.highPrice = Math.round(opts.highPrice);
  if (url) agg.url = url;
  return agg;
}

function buildSingleTripOffer(
  opts: TripOfferSchemaOptions,
  currency: string,
  url: string | undefined,
): JsonLdObject {
  const single: JsonLdObject = {
    '@type': 'Offer',
    priceCurrency: currency,
    price: Math.round(opts.lowPrice),
    availability: 'https://schema.org/InStock',
  };
  if (url) single.url = url;
  return single;
}

function buildTripOfferNode(opts: TripOfferSchemaOptions, url: string | undefined): JsonLdObject {
  const currency = opts.priceCurrency ?? 'PLN';
  if (opts.offerCount && opts.offerCount > 1) return buildAggregateTripOffer(opts, currency, url);
  return buildSingleTripOffer(opts, currency, url);
}

export function tripOfferSchema(opts: TripOfferSchemaOptions): JsonLdObject {
  const url = opts.url ?? (opts.path ? canonicalUrl(opts.path) : undefined);
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'TouristTrip',
    name: opts.name,
    offers: buildTripOfferNode(opts, url),
  };
  if (opts.description) schema.description = opts.description;
  if (url) schema.url = url;
  if (opts.touristType) schema.touristType = opts.touristType;
  if (opts.providerName) schema.provider = { '@type': 'Organization', name: opts.providerName };
  if (opts.itineraryNames && opts.itineraryNames.length > 0) {
    schema.itinerary = opts.itineraryNames.map((name) => ({ '@type': 'Place', name }));
  }
  return schema;
}

export function touristDestinationSchema(opts: TouristDestinationSchemaOptions): JsonLdObject {
  const url = opts.url ?? (opts.path ? canonicalUrl(opts.path) : undefined);
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'TouristDestination',
    name: opts.name,
    description: opts.description,
  };
  if (url) schema.url = url;
  if (opts.image) schema.image = opts.image;
  if (opts.touristType && opts.touristType.length > 0) schema.touristType = opts.touristType;
  if (opts.country) schema.containedInPlace = { '@type': 'Country', name: opts.country };
  if (opts.lat !== undefined && opts.lng !== undefined) {
    schema.geo = { '@type': 'GeoCoordinates', latitude: opts.lat, longitude: opts.lng };
  }
  return schema;
}

function buildAddressNode(city?: string, country?: string, streetAddress?: string): JsonLdObject | null {
  const address: JsonLdObject = { '@type': 'PostalAddress' };
  let hasField = false;
  if (streetAddress) {
    address.streetAddress = streetAddress;
    hasField = true;
  }
  if (city) {
    address.addressLocality = city;
    hasField = true;
  }
  if (country) {
    address.addressCountry = country;
    hasField = true;
  }
  return hasField ? address : null;
}

function buildEventOffer(opts: EventSchemaOptions, pageUrl: string | undefined): JsonLdObject | null {
  if (!opts.offersUrl && !opts.isSoldOut) return null;
  const offer: JsonLdObject = {
    '@type': 'Offer',
    availability: opts.isSoldOut ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
  };
  const offerUrl = opts.offersUrl ?? pageUrl;
  if (offerUrl) offer.url = offerUrl;
  return offer;
}

export function eventSchema(opts: EventSchemaOptions): JsonLdObject {
  const url = opts.url ?? (opts.path ? canonicalUrl(opts.path) : undefined);
  const location: JsonLdObject = { '@type': 'Place', name: opts.locationName };
  const address = buildAddressNode(opts.city, opts.country);
  if (address) location.address = address;
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': opts.eventType ?? 'Event',
    name: opts.name,
    startDate: opts.startDate,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    eventStatus: 'https://schema.org/EventScheduled',
    location,
  };
  if (opts.endDate) schema.endDate = opts.endDate;
  if (url) schema.url = url;
  if (opts.description) schema.description = opts.description;
  if (opts.image) schema.image = opts.image;
  const offer = buildEventOffer(opts, url);
  if (offer) schema.offers = offer;
  return schema;
}

export function restaurantSchema(opts: RestaurantSchemaOptions): JsonLdObject {
  const schema: JsonLdObject = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: opts.name,
  };
  const address = buildAddressNode(opts.city, opts.country ?? 'PL', opts.address);
  if (address) schema.address = address;
  if (opts.cuisine) schema.servesCuisine = opts.cuisine;
  if (opts.url) schema.url = opts.url;
  if (opts.award) schema.award = opts.award;
  if (opts.lat !== undefined && opts.lng !== undefined) {
    schema.geo = { '@type': 'GeoCoordinates', latitude: opts.lat, longitude: opts.lng };
  }
  return schema;
}
