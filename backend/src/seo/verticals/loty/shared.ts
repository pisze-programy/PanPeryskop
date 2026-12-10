import { formatFlightDuration } from '../../domain/flightCatalog';
import { formatPln, pluralPl } from '../../domain/polish';
import type { SeoTableCell } from '../../domain/types';
import type { LotyRoute, OriginSummary } from './data';

export const LOTY_CTA_CAMPAIGN = 'seo_loty';

export function carrierSplitSentence(origin: OriginSummary): string {
  const rWord = pluralPl(origin.ryanairCount, 'połączenie', 'połączenia', 'połączeń');
  const wWord = pluralPl(origin.wizzairCount, 'połączenie', 'połączenia', 'połączeń');
  if (origin.ryanairCount > 0 && origin.wizzairCount > 0) {
    const bothWord = pluralPl(origin.bothCarriersCount, 'trasie', 'trasach', 'trasach');
    const bothPart =
      origin.bothCarriersCount > 0 ? ` (na ${origin.bothCarriersCount} ${bothWord} latają obie linie)` : '';
    return `Ryanair obsługuje ${origin.ryanairCount} ${rWord}, a Wizz Air ${origin.wizzairCount} ${wWord}${bothPart}.`;
  }
  if (origin.ryanairCount > 0) {
    const allWord = pluralPl(origin.ryanairCount, 'bezpośrednią trasę', 'bezpośrednie trasy', 'bezpośrednich tras');
    return `Wszystkie ${origin.ryanairCount} ${allWord} obsługuje Ryanair.`;
  }
  if (origin.wizzairCount > 0) {
    const allWord = pluralPl(origin.wizzairCount, 'bezpośrednią trasę', 'bezpośrednie trasy', 'bezpośrednich tras');
    return `Wszystkie ${origin.wizzairCount} ${allWord} obsługuje Wizz Air.`;
  }
  return 'Siatka połączeń obejmuje przewoźników niskokosztowych.';
}

export function flightSpanSentence(origin: OriginSummary): string {
  if (!origin.shortestRoute || !origin.longestRoute) return '';
  if (origin.shortestRoute.iata === origin.longestRoute.iata) {
    return `Szacowany czas lotu to ${formatFlightDuration(origin.shortestRoute.flightMinutes)} (${origin.shortestRoute.cityName}).`;
  }
  return `Najkrótszy lot trwa ${formatFlightDuration(origin.shortestRoute.flightMinutes)} (${origin.shortestRoute.cityName}), a najdłuższy ${formatFlightDuration(origin.longestRoute.flightMinutes)} (${origin.longestRoute.cityName}).`;
}

export function routeBudgetCell(route: LotyRoute): SeoTableCell {
  if (route.dailyBudgetPln === null) return { text: '—', muted: true };
  return `ok. ${formatPln(route.dailyBudgetPln)}`;
}

export function routeCityCell(route: LotyRoute): SeoTableCell {
  if (route.citySlug) return { text: route.cityName, href: `/city-break/${route.citySlug}` };
  return route.cityName;
}

export function routeGuideCell(route: LotyRoute): SeoTableCell {
  if (route.citySlug) return { text: 'Przewodnik', href: `/city-break/${route.citySlug}` };
  return { text: '—', muted: true };
}
