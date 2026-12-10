import { FLIGHT_AIRPORT_LINKS, type FlightAirportLink } from '../../../config/seo';
import { parseEventDescription } from '../../../seed/core/eventFormat';
import { CANONICAL_TAGS, isCanonicalTag, TAG_LABELS, type CanonicalTag } from '../../../seed/core/tags';
import { RESTAURANTS } from '../../../seed/manual/restaurants';
import { buildCatalogue, type CatalogueCity } from '../../../travel/catalogue';
import { grammarForCity, slugifyPl, type CityGrammar } from '../../domain/polish';
import type {
  LiveSiteData,
  LocalHighlightsSnapshot,
  LocalSearchItem,
  LocalSearchSnapshot,
  LocalStoryHighlight,
} from '../../domain/types';

export interface WydarzeniaCategorySpec {
  slug: string;
  tag: CanonicalTag;
  label: string;
  h1: string;
  kicker: string;
  title: string;
  lead: string;
  eventType: 'Event' | 'MusicEvent' | 'SportsEvent';
}

export interface NormalizedLocalEvent {
  id: string;
  cityId: string;
  cityName: string;
  title: string;
  eventDate: string | null;
  showtime: string | null;
  venue: string;
  primaryTag: CanonicalTag;
  tags: CanonicalTag[];
  sourceKey: string;
  sourceLabel: string;
  isFeatured: boolean;
  isSoldOut: boolean;
  rankScore: number;
}

export interface CityEventSummary {
  city: CatalogueCity;
  grammar: CityGrammar;
  flightAirports: FlightAirportLink[];
  michelinCount: number;
  hasMichelinPage: boolean;
  totalCount: number;
  featuredCount: number;
  weekendCount: number;
  events: NormalizedLocalEvent[];
  featuredEvents: NormalizedLocalEvent[];
  weekendEvents: NormalizedLocalEvent[];
  countsByTag: Record<CanonicalTag, number>;
}

export interface WydarzeniaDataset {
  buildDay: string;
  mode: 'live' | 'offline';
  cities: CityEventSummary[];
  allEvents: NormalizedLocalEvent[];
  topFeaturedNationwide: NormalizedLocalEvent[];
  totalLiveEvents: number;
  weekendDays: string[];
}

export const AGGREGATED_SOURCES: readonly string[] = [
  'Helios',
  'Multikino',
  'Cinema City',
  'Going',
  'Luma',
  'Meetup',
  'KupBilecik',
  'eBilet',
  'Eventim',
  'Ticketmaster',
  'Resident Advisor',
  'MaratonyPolskie',
];

const SOURCE_LABELS: Record<string, string> = {
  helios: 'Helios',
  multikino: 'Multikino',
  cinemacity: 'Cinema City',
  going: 'Going',
  luma: 'Luma',
  meetup: 'Meetup',
  kupbilecik: 'KupBilecik',
  ebilet: 'eBilet',
  eventim: 'Eventim',
  ticketmaster: 'Ticketmaster',
  residentadvisor: 'Resident Advisor',
  ra: 'Resident Advisor',
  maratonypolskie: 'MaratonyPolskie',
};

export const WYDARZENIA_CATEGORIES: readonly WydarzeniaCategorySpec[] = [
  {
    slug: 'koncerty',
    tag: 'muzyka',
    label: 'Koncerty i muzyka',
    h1: 'Koncerty i muzyka na żywo w Polsce',
    kicker: 'Koncerty · 13 miast',
    title: 'Koncerty i muzyka na żywo w Polsce — Pan Peryskop',
    lead: 'Zestawienie nadchodzących koncertów, występów klubowych i festiwali z Going, eBilet, Eventim, Ticketmaster, KupBilecik oraz Resident Advisor.',
    eventType: 'MusicEvent',
  },
  {
    slug: 'teatr',
    tag: 'teatr',
    label: 'Teatr i spektakle',
    h1: 'Teatr i spektakle w Polsce',
    kicker: 'Teatr · 13 miast',
    title: 'Teatr i spektakle w Polsce — Pan Peryskop',
    lead: 'Aktualne spektakle teatralne, musicale i premiery sceniczne w 13 miastach Polski z eBilet, KupBilecik, Eventim i Going.',
    eventType: 'Event',
  },
  {
    slug: 'komedia',
    tag: 'komedia',
    label: 'Stand-up i komedia',
    h1: 'Stand-up i komedia w Polsce',
    kicker: 'Komedia · 13 miast',
    title: 'Stand-up, kabaret i komedia w Polsce — Pan Peryskop',
    lead: 'Najbliższe wieczory stand-up, występy komediowe i spektakle improwizowane w Polsce z KupBilecik, Going, eBilet i Eventim.',
    eventType: 'Event',
  },
  {
    slug: 'biegi',
    tag: 'biegi',
    label: 'Biegi lokalne',
    h1: 'Biegi lokalne i zawody w Polsce',
    kicker: 'Biegi · 13 miast',
    title: 'Biegi lokalne i zawody biegowe w Polsce — Pan Peryskop',
    lead: 'Kalendarz lokalnych biegów ulicznych, parkrunów, półmaratonów i startów przełajowych w 13 miastach Polski na podstawie MaratonyPolskie.',
    eventType: 'SportsEvent',
  },
  {
    slug: 'kino',
    tag: 'filmy',
    label: 'Kino i repertuar',
    h1: 'Repertuar kin i seanse w Polsce',
    kicker: 'Kino · Helios, Multikino, Cinema City',
    title: 'Repertuar kin i seanse filmowe w Polsce — Pan Peryskop',
    lead: 'Dzisiejsze i najbliższe seanse w sieciach Helios, Multikino oraz Cinema City w 13 miastach Polski.',
    eventType: 'Event',
  },
  {
    slug: 'meetup',
    tag: 'meetup',
    label: 'Meetupy i spotkania',
    h1: 'Meetupy i spotkania branżowe w Polsce',
    kicker: 'Meetup · Luma i Meetup',
    title: 'Meetupy, warsztaty i spotkania w Polsce — Pan Peryskop',
    lead: 'Spotkania technologiczne, społecznościowe i warsztaty w 13 miastach Polski agregowane z Luma oraz Meetup.',
    eventType: 'Event',
  },
];

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;
const AIRPORT_BY_IATA = new Map(FLIGHT_AIRPORT_LINKS.map((item) => [item.iata, item]));

function michelinCountsByCitySlug(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const restaurant of RESTAURANTS) {
    const slug = slugifyPl(restaurant.city);
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return counts;
}

function addDaysIso(isoDay: string, offset: number): string {
  const parts = isoDay.split('-').map(Number);
  const ms = Date.UTC(parts[0], parts[1] - 1, parts[2] + offset);
  return new Date(ms).toISOString().slice(0, 10);
}

export function upcomingWeekendDays(buildDay: string): string[] {
  if (!ISO_DAY_RE.test(buildDay)) return [];
  const parts = buildDay.split('-').map(Number);
  const dow = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
  if (dow === 0) return [buildDay];
  if (dow === 6) return [buildDay, addDaysIso(buildDay, 1)];
  if (dow === 5) return [buildDay, addDaysIso(buildDay, 1), addDaysIso(buildDay, 2)];
  const toFriday = 5 - dow;
  return [addDaysIso(buildDay, toFriday), addDaysIso(buildDay, toFriday + 1), addDaysIso(buildDay, toFriday + 2)];
}

function normalizeSourceKey(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) return '';
  const dash = cleaned.indexOf('-');
  return dash === -1 ? cleaned : cleaned.slice(0, dash);
}

export function displaySourceLabel(raw: string | null | undefined): string {
  const key = normalizeSourceKey(raw);
  if (!key) return 'Pan Peryskop';
  return SOURCE_LABELS[key] ?? key;
}

function normalizeEventDate(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().slice(0, 10);
  return ISO_DAY_RE.test(trimmed) ? trimmed : null;
}

function normalizeShowtime(times: readonly string[] | null | undefined, parsedTime: string | null): string | null {
  const candidate = (times ?? []).find((t) => HHMM_RE.test(t.trim()));
  if (candidate) return candidate.trim();
  if (parsedTime && HHMM_RE.test(parsedTime)) return parsedTime;
  return null;
}

function extractMetaVenue(meta: string | null | undefined): string {
  if (!meta) return '';
  try {
    const parsed = JSON.parse(meta) as Record<string, unknown>;
    return typeof parsed.venue === 'string' ? parsed.venue.trim() : '';
  } catch {
    return '';
  }
}

function fallbackTitleFromDescription(description: string): string {
  const dash = description.indexOf(' — ');
  if (dash > 0) return description.slice(0, dash).trim();
  const colon = description.indexOf(':');
  if (colon > 0) return description.slice(0, colon).trim();
  return description.trim();
}

function normalizeTags(rawTags: readonly string[] | null | undefined): CanonicalTag[] {
  const valid = (rawTags ?? []).filter(isCanonicalTag);
  if (valid.length === 0) return ['inne'];
  return [...new Set(valid)];
}

function isRestaurantRecord(category: string | null | undefined, tags: readonly string[] | null | undefined): boolean {
  if (category === 'food') return true;
  return (tags ?? []).includes('restauracje');
}

function normalizeHighlight(
  item: LocalStoryHighlight,
  city: CatalogueCity,
  isFeatured: boolean,
): NormalizedLocalEvent | null {
  if (isRestaurantRecord(item.category, item.tags)) return null;
  const parsed = parseEventDescription(item.description);
  const title = (parsed?.title ?? fallbackTitleFromDescription(item.description)).trim();
  if (!title) return null;
  const venue = parsed?.loc || extractMetaVenue(item.meta) || city.name;
  const tags = normalizeTags(item.tags);
  const sourceKey = normalizeSourceKey(item.source);
  return {
    id: item.id,
    cityId: city.id,
    cityName: city.name,
    title,
    eventDate: normalizeEventDate(item.event_date),
    showtime: normalizeShowtime(item.showtimes, parsed?.time ?? null),
    venue,
    primaryTag: tags[0],
    tags,
    sourceKey,
    sourceLabel: displaySourceLabel(sourceKey),
    isFeatured,
    isSoldOut: Boolean(item.is_sold_out),
    rankScore: isFeatured ? 100 : 50,
  };
}

function normalizeSearchItem(item: LocalSearchItem, city: CatalogueCity): NormalizedLocalEvent | null {
  if (isRestaurantRecord(null, item.tg)) return null;
  const parsed = parseEventDescription(item.ds);
  const title = (parsed?.title ?? fallbackTitleFromDescription(item.ds)).trim();
  if (!title) return null;
  const venue = (item.lu ?? '').trim() || parsed?.loc || city.name;
  const tags = normalizeTags(item.tg);
  const sourceKey = normalizeSourceKey(item.s);
  return {
    id: item.id,
    cityId: city.id,
    cityName: city.name,
    title,
    eventDate: normalizeEventDate(item.d),
    showtime: normalizeShowtime(item.tm, parsed?.time ?? null),
    venue,
    primaryTag: tags[0],
    tags,
    sourceKey,
    sourceLabel: displaySourceLabel(sourceKey),
    isFeatured: false,
    isSoldOut: item.so === 1,
    rankScore: Number.isFinite(item.rk) ? item.rk : 0,
  };
}

function mergeNormalizedEvents(a: NormalizedLocalEvent, b: NormalizedLocalEvent): NormalizedLocalEvent {
  const tags = [...new Set([...a.tags, ...b.tags])].filter((t) => t !== 'inne' || a.tags.length === 1);
  const resolvedTags: CanonicalTag[] = tags.length > 0 ? tags : ['inne'];
  return {
    ...a,
    eventDate: a.eventDate ?? b.eventDate,
    showtime: a.showtime ?? b.showtime,
    venue: a.venue !== a.cityName ? a.venue : b.venue,
    primaryTag: resolvedTags[0],
    tags: resolvedTags,
    sourceKey: a.sourceKey || b.sourceKey,
    sourceLabel: a.sourceKey ? a.sourceLabel : b.sourceLabel,
    isFeatured: a.isFeatured || b.isFeatured,
    isSoldOut: a.isSoldOut || b.isSoldOut,
    rankScore: Math.max(a.rankScore, b.rankScore),
  };
}

function upsertEvent(byId: Map<string, NormalizedLocalEvent>, candidate: NormalizedLocalEvent | null): void {
  if (!candidate) return;
  const existing = byId.get(candidate.id);
  byId.set(candidate.id, existing ? mergeNormalizedEvents(existing, candidate) : candidate);
}

function isUpcomingEvent(event: NormalizedLocalEvent, buildDay: string): boolean {
  if (!event.eventDate) return true;
  return event.eventDate >= buildDay;
}

function compareLocalEvents(a: NormalizedLocalEvent, b: NormalizedLocalEvent): number {
  if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
  const aDate = a.eventDate ?? '9999-99-99';
  const bDate = b.eventDate ?? '9999-99-99';
  if (aDate !== bDate) return aDate.localeCompare(bDate);
  if (a.rankScore !== b.rankScore) return b.rankScore - a.rankScore;
  return a.title.localeCompare(b.title, 'pl');
}

function emptyTagCounts(): Record<CanonicalTag, number> {
  return { filmy: 0, muzyka: 0, meetup: 0, komedia: 0, teatr: 0, biegi: 0, restauracje: 0, inne: 0 };
}

function countEventsByTag(events: readonly NormalizedLocalEvent[]): Record<CanonicalTag, number> {
  const counts = emptyTagCounts();
  for (const event of events) counts[event.primaryTag] += 1;
  return counts;
}

function collectCityEvents(
  city: CatalogueCity,
  highlights: LocalHighlightsSnapshot | undefined,
  search: LocalSearchSnapshot | undefined,
  buildDay: string,
): NormalizedLocalEvent[] {
  const byId = new Map<string, NormalizedLocalEvent>();
  for (const item of highlights?.featured ?? []) upsertEvent(byId, normalizeHighlight(item, city, true));
  for (const item of highlights?.newest ?? []) upsertEvent(byId, normalizeHighlight(item, city, false));
  for (const item of search?.items ?? []) upsertEvent(byId, normalizeSearchItem(item, city));
  return [...byId.values()].filter((event) => isUpcomingEvent(event, buildDay)).sort(compareLocalEvents);
}

function resolveFlightAirports(city: CatalogueCity): FlightAirportLink[] {
  return city.airports
    .map((iata) => AIRPORT_BY_IATA.get(iata))
    .filter((item): item is FlightAirportLink => item !== undefined);
}

function buildCitySummary(
  city: CatalogueCity,
  data: LiveSiteData,
  buildDay: string,
  weekendSet: ReadonlySet<string>,
  michelinCounts: ReadonlyMap<string, number>,
): CityEventSummary {
  const highlights = data.localHighlightsByCity[city.id];
  const search = data.localSearchByCity[city.id];
  const events = collectCityEvents(city, highlights, search, buildDay);
  const featuredEvents = events.filter((event) => event.isFeatured);
  const weekendEvents = events.filter((event) => event.eventDate !== null && weekendSet.has(event.eventDate));
  const michelinCount = michelinCounts.get(city.id) ?? 0;
  const searchTotal = search?.count ?? 0;
  return {
    city,
    grammar: grammarForCity(city.id, city.name),
    flightAirports: resolveFlightAirports(city),
    michelinCount,
    hasMichelinPage: michelinCount >= 2,
    totalCount: Math.max(events.length, searchTotal),
    featuredCount: featuredEvents.length,
    weekendCount: weekendEvents.length,
    events,
    featuredEvents,
    weekendEvents,
    countsByTag: countEventsByTag(events),
  };
}

function selectNationwideFeatured(cities: readonly CityEventSummary[], limit = 5): NormalizedLocalEvent[] {
  const perCityTop = cities
    .map((summary) => summary.featuredEvents[0] ?? summary.events[0])
    .filter((item): item is NormalizedLocalEvent => item !== undefined)
    .sort(compareLocalEvents);
  if (perCityTop.length >= limit) return perCityTop.slice(0, limit);
  const seen = new Set(perCityTop.map((item) => item.id));
  const extras = cities
    .flatMap((summary) => summary.events)
    .filter((item) => !seen.has(item.id))
    .sort(compareLocalEvents);
  return [...perCityTop, ...extras].slice(0, limit);
}

export function buildWydarzeniaDataset(data: LiveSiteData): WydarzeniaDataset {
  const buildDay = data.generatedAt.slice(0, 10);
  const weekendDays = upcomingWeekendDays(buildDay);
  const weekendSet = new Set(weekendDays);
  const michelinCounts = michelinCountsByCitySlug();
  const catalogue = buildCatalogue(data.generatedAt);
  const cities = catalogue.cities.map((city) => buildCitySummary(city, data, buildDay, weekendSet, michelinCounts));
  const allEvents = cities.flatMap((summary) => summary.events).sort(compareLocalEvents);
  const totalLiveEvents = cities.reduce((sum, summary) => sum + summary.totalCount, 0);
  return {
    buildDay,
    mode: data.mode,
    cities,
    allEvents,
    topFeaturedNationwide: selectNationwideFeatured(cities, 5),
    totalLiveEvents,
    weekendDays,
  };
}

export function canonicalCategoryCount(): number {
  return CANONICAL_TAGS.length;
}

export function tagDisplayName(tag: CanonicalTag): string {
  return TAG_LABELS[tag] ?? tag;
}
