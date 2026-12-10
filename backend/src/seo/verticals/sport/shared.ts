import { formatPlDateShort } from '../../domain/polish';
import type { SeoLinkCard } from '../../domain/types';
import { eventSchema } from '../../render/schema';
import type { NormalizedMatch, NormalizedRun } from './data';

export const SPORT_CTA_CAMPAIGN = 'seo_sport';
export const MAX_SPORT_SCHEMA_EVENTS = 15;
export const MAX_SPORT_HUB_ROWS = 60;
export const MAX_SPORT_SUBPAGE_ROWS = 80;

export function formatDateTimeCell(eventDate: string, time: string | null): string {
  const datePart = formatPlDateShort(eventDate);
  return time ? `${datePart}, ${time}` : datePart;
}

function isoStartDate(eventDate: string, time: string | null): string {
  return time ? `${eventDate}T${time}:00` : eventDate;
}

export function matchPlaceLabel(match: NormalizedMatch): string {
  if (!match.venue) return match.city;
  if (match.venue.toLowerCase().includes(match.city.toLowerCase())) return match.venue;
  return `${match.city} · ${match.venue}`;
}

export function matchSchemaNode(match: NormalizedMatch, pagePath: string): Record<string, unknown> {
  return eventSchema({
    name: match.title,
    startDate: isoStartDate(match.eventDate, match.time),
    path: pagePath,
    locationName: match.venue ?? match.city,
    city: match.city,
    country: match.countryPl,
    eventType: 'SportsEvent',
  });
}

export function runSchemaNode(run: NormalizedRun, pagePath: string): Record<string, unknown> {
  return eventSchema({
    name: run.title,
    startDate: isoStartDate(run.eventDate, run.time),
    path: pagePath,
    locationName: run.city,
    city: run.city,
    country: run.countryPl,
    description: run.distancesLabel,
    eventType: 'SportsEvent',
  });
}

export function buildSportCrossLinks(excludePath: string): SeoLinkCard[] {
  const all: SeoLinkCard[] = [
    {
      title: 'Biegi i maratony w Europie',
      href: '/biegi-w-europie',
      meta: 'Maratony i półmaratony',
      description: 'Europejskie i polskie starty biegowe połączone z lotami z Polski.',
    },
    {
      title: 'Mecze wyjazdowe w Europie',
      href: '/mecze-wyjazdowe',
      meta: 'Piłka nożna + loty',
      description: 'Terminarze lig europejskich dopasowane do lotów z 14 lotnisk.',
    },
    {
      title: 'Tanie loty z 14 polskich lotnisk',
      href: '/tanie-loty',
      meta: 'Ryanair i Wizz Air',
      description: 'Sprawdź bezpośrednie loty weekendowe do miast stadionowych i biegowych.',
    },
    {
      title: 'Przewodniki city-break (322 miasta)',
      href: '/city-break',
      meta: 'Pogoda i noclegi',
      description: 'Praktyczne informacje o miastach Europy, klimacie i kosztach pobytu.',
    },
    {
      title: 'Wydarzenia lokalne w 13 miastach Polski',
      href: '/wydarzenia',
      meta: 'Koncerty, kino, biegi',
      description: 'Sprawdź, co dzieje się w Polsce na co dzień i w najbliższy weekend.',
    },
  ];
  return all.filter((card) => card.href !== excludePath);
}
