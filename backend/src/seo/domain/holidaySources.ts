import {
  HOLIDAY_PROVIDERS,
  holidayProviderDisplayName,
  isHolidaySourceHost,
  type HolidaySourceHost,
} from '../../config/holidayProviders';

const PREFERRED_DEFAULT_SOURCES: readonly HolidaySourceHost[] = [
  'fly.pl',
  'r.pl',
  'dreamtours.pl',
  'wakacje.pl',
];

const REGISTERED_HOST_SET: ReadonlySet<HolidaySourceHost> = new Set(
  HOLIDAY_PROVIDERS.map((provider) => provider.host),
);

export const DEFAULT_ACTIVE_HOLIDAY_SOURCES: readonly HolidaySourceHost[] =
  PREFERRED_DEFAULT_SOURCES.filter((host) => REGISTERED_HOST_SET.has(host));

export function resolveActiveHolidaySources(
  activeSources?: readonly HolidaySourceHost[] | null,
): readonly HolidaySourceHost[] {
  if (!activeSources || activeSources.length === 0) return DEFAULT_ACTIVE_HOLIDAY_SOURCES;
  const valid = [...new Set(activeSources.filter(isHolidaySourceHost))];
  return valid.length > 0 ? valid : DEFAULT_ACTIVE_HOLIDAY_SOURCES;
}

export function holidaySourceDisplayNames(
  activeSources?: readonly HolidaySourceHost[] | null,
): string[] {
  return resolveActiveHolidaySources(activeSources).map(holidayProviderDisplayName);
}

export function formatHolidaySourcesPl(
  activeSources?: readonly HolidaySourceHost[] | null,
  conjunction: 'i' | 'oraz' = 'i',
): string {
  const names = holidaySourceDisplayNames(activeSources);
  if (names.length === 1) return names[0];
  const head = names.slice(0, -1).join(', ');
  const tail = names[names.length - 1];
  return `${head} ${conjunction} ${tail}`;
}

export function formatHolidaySourcesComma(
  activeSources?: readonly HolidaySourceHost[] | null,
): string {
  return holidaySourceDisplayNames(activeSources).join(', ');
}
