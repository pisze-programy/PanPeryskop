import { canonicalPath } from '../../domain/paths';
import type { SeoBreadcrumb } from '../../domain/types';
import {
  WAKACJE_AIRPORTS,
  WAKACJE_THEMES,
  type WakacjeAirportMeta,
  type WakacjeThemeId,
  type WakacjeThemeSpec,
} from './grammar';

export const WAKACJE_HUB_PATH = '/wakacje';
export const WAKACJE_MD_PATH = '/wakacje.md';
export const WAKACJE_MD_FILE_PATH = 'wakacje.md';
export const WAKACJE_CTA_CAMPAIGN = 'seo_wakacje';

export const RESERVED_WAKACJE_SLUGS: ReadonlySet<string> = new Set([
  ...WAKACJE_THEMES.map((theme) => theme.slug),
  ...WAKACJE_AIRPORTS.map((airport) => airport.slug),
]);

export function wakacjeThemePath(themeId: WakacjeThemeId): string {
  return canonicalPath(`/wakacje/${themeId}`);
}

export function wakacjeAirportPath(airportSlug: string): string {
  return canonicalPath(`/wakacje/${airportSlug}`);
}

export function wakacjeCountryPath(countrySlug: string): string {
  return canonicalPath(`/wakacje/${countrySlug}`);
}

export function wakacjeRegionPath(countrySlug: string, regionSlug: string): string {
  return canonicalPath(`/wakacje/${countrySlug}/${regionSlug}`);
}

export function wakacjeAirportCountryPath(airportSlug: string, countrySlug: string): string {
  return canonicalPath(`/wakacje/${airportSlug}/${countrySlug}`);
}

export function isReservedWakacjeSlug(slug: string): boolean {
  if (!slug) return true;
  if (slug.startsWith('z-')) return true;
  return RESERVED_WAKACJE_SLUGS.has(slug);
}

export function hubBreadcrumbs(): SeoBreadcrumb[] {
  return [{ label: 'Pan Peryskop', href: '/' }, { label: 'Wakacje' }];
}

export function themeBreadcrumbs(theme: WakacjeThemeSpec): SeoBreadcrumb[] {
  return [
    { label: 'Pan Peryskop', href: '/' },
    { label: 'Wakacje', href: WAKACJE_HUB_PATH },
    { label: theme.shortTitle },
  ];
}

export function airportBreadcrumbs(airport: WakacjeAirportMeta): SeoBreadcrumb[] {
  return [
    { label: 'Pan Peryskop', href: '/' },
    { label: 'Wakacje', href: WAKACJE_HUB_PATH },
    { label: `Wylot ${airport.fromPhrase}` },
  ];
}

export function countryBreadcrumbs(countryName: string): SeoBreadcrumb[] {
  return [
    { label: 'Pan Peryskop', href: '/' },
    { label: 'Wakacje', href: WAKACJE_HUB_PATH },
    { label: countryName },
  ];
}

export function regionBreadcrumbs(
  countryName: string,
  countrySlug: string,
  regionName: string,
  hasCountryPage: boolean,
): SeoBreadcrumb[] {
  const countryCrumb: SeoBreadcrumb = hasCountryPage
    ? { label: countryName, href: wakacjeCountryPath(countrySlug) }
    : { label: countryName };
  return [
    { label: 'Pan Peryskop', href: '/' },
    { label: 'Wakacje', href: WAKACJE_HUB_PATH },
    countryCrumb,
    { label: regionName },
  ];
}

export function airportCountryBreadcrumbs(airport: WakacjeAirportMeta, countryName: string): SeoBreadcrumb[] {
  return [
    { label: 'Pan Peryskop', href: '/' },
    { label: 'Wakacje', href: WAKACJE_HUB_PATH },
    { label: airport.shortName, href: wakacjeAirportPath(airport.slug) },
    { label: countryName },
  ];
}
