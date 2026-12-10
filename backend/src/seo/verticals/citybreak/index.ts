import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { renderCityGuidePage } from './cityPage';
import { buildCityBreakSnapshot } from './data';
import { renderCityBreakHubPage } from './hubPage';
import { renderCityBreakMarkdown } from './markdown';

export function generateCityBreakPages(data: LiveSiteData): GeneratedPage[] {
  const snapshot = buildCityBreakSnapshot(data);
  const hub = renderCityBreakHubPage(snapshot);
  const cityPages = snapshot.cities.map((city) => renderCityGuidePage(city, snapshot));
  const markdownDoc = renderCityBreakMarkdown(snapshot);
  return [hub, ...cityPages, markdownDoc];
}
