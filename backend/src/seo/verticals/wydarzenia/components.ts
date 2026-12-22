import { CANONICAL_TAGS } from '../../../seed/core/tags';
import { formatPlDateShort, formatPlNumber, pluralPl } from '../../domain/polish';
import type { SeoLinkCard, SeoTableCell } from '../../domain/types';
import { eventSchema } from '../../render/schema';
import {
  AGGREGATED_SOURCES,
  tagDisplayName,
  type CityEventSummary,
  type NormalizedLocalEvent,
  type WydarzeniaCategorySpec,
  type WydarzeniaDataset,
} from './data';

export const WYDARZENIA_CTA_CAMPAIGN = 'seo_wydarzenia';
const MAX_EVENT_SCHEMA_ITEMS = 15;

export function formatEventDateCell(event: NormalizedLocalEvent): string {
  if (!event.eventDate) return 'Wkrótce';
  const datePart = formatPlDateShort(event.eventDate);
  return event.showtime ? `${datePart}, ${event.showtime}` : datePart;
}

function eventStartDateIso(event: NormalizedLocalEvent): string | null {
  if (!event.eventDate) return null;
  return event.showtime ? `${event.eventDate}T${event.showtime}:00` : event.eventDate;
}

function eventSchemaTypeFor(event: NormalizedLocalEvent): 'Event' | 'MusicEvent' | 'SportsEvent' {
  if (event.primaryTag === 'muzyka') return 'MusicEvent';
  if (event.primaryTag === 'biegi') return 'SportsEvent';
  return 'Event';
}

function toEventSchemaNode(event: NormalizedLocalEvent, pagePath: string): Record<string, unknown> | null {
  const startDate = eventStartDateIso(event);
  if (!startDate || !event.title || !event.venue) return null;
  return eventSchema({
    name: event.title,
    startDate,
    path: pagePath,
    locationName: event.venue,
    city: event.cityName,
    country: 'PL',
    eventType: eventSchemaTypeFor(event),
    isSoldOut: event.isSoldOut,
  });
}

export function buildEventSchemas(events: readonly NormalizedLocalEvent[], pagePath: string): unknown[] {
  return events
    .map((event) => toEventSchemaNode(event, pagePath))
    .filter((node): node is Record<string, unknown> => node !== null)
    .slice(0, MAX_EVENT_SCHEMA_ITEMS);
}

function renderTitleCell(event: NormalizedLocalEvent): SeoTableCell {
  if (event.isSoldOut) return { text: event.title, badge: 'Wyprzedane' };
  if (event.isFeatured) return { text: event.title, badge: 'Polecane' };
  return event.title;
}

export function buildCityEventRow(event: NormalizedLocalEvent): SeoTableCell[] {
  return [
    formatEventDateCell(event),
    renderTitleCell(event),
    event.venue,
    tagDisplayName(event.primaryTag),
    { text: event.sourceLabel, muted: true },
  ];
}

export function buildNationalEventRow(event: NormalizedLocalEvent): SeoTableCell[] {
  return [
    formatEventDateCell(event),
    renderTitleCell(event),
    { text: event.cityName, href: `/wydarzenia/${event.cityId}` },
    event.venue,
    { text: event.sourceLabel, muted: true },
  ];
}

export function buildHubAnswerBox(dataset: WydarzeniaDataset): string {
  const cityCount = dataset.cities.length;
  const catCount = CANONICAL_TAGS.length;
  const sourceCount = AGGREGATED_SOURCES.length;
  if (dataset.totalLiveEvents > 0) {
    const countLabel = `${formatPlNumber(dataset.totalLiveEvents)} ${pluralPl(dataset.totalLiveEvents, 'nadchodzące wydarzenie', 'nadchodzące wydarzenia', 'nadchodzących wydarzeń')}`;
    return `Pan Peryskop zbiera ${countLabel} w ${cityCount} miastach Polski w ${catCount} kategoriach: od koncertów, teatru i stand-upu po repertuar kin, biegi i meetupy. Dane pochodzą z ${sourceCount} źródeł biletowych, kinowych i społecznościowych, bez reklam i opłat.`;
  }
  return `Pan Peryskop agreguje lokalne wydarzenia w ${cityCount} miastach Polski w ${catCount} kategoriach: koncerty, kino, teatr, stand-up, biegi, meetupy i gastronomia. Kalendarz łączy ${sourceCount} sprawdzonych źródeł (m.in. Helios, Multikino, Cinema City, Going, eBilet, Eventim, Ticketmaster, Luma i Meetup) w darmowej aplikacji iOS.`;
}

export function buildCityCard(summary: CityEventSummary): SeoLinkCard {
  const meta =
    summary.totalCount > 0
      ? `${formatPlNumber(summary.totalCount)} ${pluralPl(summary.totalCount, 'wydarzenie', 'wydarzenia', 'wydarzeń')}`
      : '12 źródeł · mapa iOS';
  const badge = summary.weekendCount > 0 ? `${summary.weekendCount} w weekend` : undefined;
  return {
    title: `Wydarzenia ${summary.grammar.locative}`,
    href: `/wydarzenia/${summary.city.id}`,
    meta,
    badge,
    description: `Koncerty, kino, teatr, stand-up, biegi i meetupy ${summary.grammar.locative}.`,
  };
}

export function buildCategoryCard(spec: WydarzeniaCategorySpec, dataset: WydarzeniaDataset): SeoLinkCard {
  const matchingCount = dataset.allEvents.filter((event) => event.tags.includes(spec.tag)).length;
  const meta =
    matchingCount > 0
      ? `${formatPlNumber(matchingCount)} ${pluralPl(matchingCount, 'wydarzenie', 'wydarzenia', 'wydarzeń')}`
      : `${dataset.cities.length} miast Polski`;
  return { title: spec.label, href: `/wydarzenia/${spec.slug}`, meta, description: spec.lead };
}
