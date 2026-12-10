import { formatPlNumber, pluralPl, polishGenitivePlural } from '../../domain/polish';

export { pluralPl };
export {
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_AIRPORT_BY_SLUG,
  WAKACJE_AIRPORTS,
  type WakacjeAirportMeta,
} from './airports';
export {
  countryGrammarFor,
  countryHeadingLabel,
  countryInPhrase,
  countryToPhrase,
  CURATED_COUNTRY_SLUGS,
  CURATED_WAKACJE_COUNTRIES,
  type WakacjeCountryGrammar,
} from './countries';
export {
  boardLabelForGroup,
  boardLabelForOffer,
  WAKACJE_BOARD_QUERY_TOKEN,
  WAKACJE_THEME_BY_ID,
  WAKACJE_THEMES,
  type WakacjeThemeId,
  type WakacjeThemeSpec,
} from './themes';

export function formatOfferCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'oferta', 'oferty', 'ofert')}`;
}

export function formatOfferCountAccusativePl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'ofertę', 'oferty', 'ofert')}`;
}

export function formatHolidayOfferCountAccusativePl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'ofertę wakacyjną', 'oferty wakacyjne', 'ofert wakacyjnych')}`;
}

export function formatHolidayOfferCountGenitivePl(count: number): string {
  return `${formatPlNumber(count)} ${polishGenitivePlural(count, 'oferty wakacyjnej', 'ofert wakacyjnych')}`;
}

export function formatAvailableOffersPl(count: number): string {
  const verb = pluralPl(count, 'dostępna jest', 'dostępne są', 'dostępnych jest');
  return `${verb} ${formatOfferCountPl(count)}`;
}

export function formatNightCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'noc', 'noce', 'nocy')}`;
}

export function formatCountryCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'kraj', 'kraje', 'krajów')}`;
}

export function formatCountryCountInPl(count: number): string {
  return `w ${formatPlNumber(count)} ${polishGenitivePlural(count, 'kraju', 'krajach')}`;
}

export function formatCountryCountToPl(count: number): string {
  return `do ${formatPlNumber(count)} ${polishGenitivePlural(count, 'kraju', 'krajów')}`;
}

export function formatRegionCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'region', 'regiony', 'regionów')}`;
}

export function formatAirportCountPl(count: number): string {
  return `${formatPlNumber(count)} ${pluralPl(count, 'lotnisko', 'lotniska', 'lotnisk')}`;
}

export function formatAirportCountFromPl(count: number): string {
  return `z ${formatPlNumber(count)} ${polishGenitivePlural(count, 'lotniska', 'lotnisk')}`;
}
