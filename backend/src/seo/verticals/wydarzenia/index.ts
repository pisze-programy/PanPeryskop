import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { renderWydarzeniaCityPage } from './cityPage';
import { buildWydarzeniaDataset, WYDARZENIA_CATEGORIES, type CityEventSummary } from './data';
import { renderWydarzeniaCategoryPage, renderWydarzeniaHubPage } from './hubPages';
import { renderWydarzeniaMarkdownDoc } from './markdown';

const MAX_CITY_FEED_ITEMS = 4;

function selectFeedCityIds(cities: readonly CityEventSummary[]): Set<string> {
  const ranked = cities
    .filter((summary) => summary.events.length > 0)
    .sort((a, b) => b.featuredCount - a.featuredCount || b.totalCount - a.totalCount)
    .slice(0, MAX_CITY_FEED_ITEMS);
  return new Set(ranked.map((summary) => summary.city.id));
}

export function generateWydarzeniaPages(data: LiveSiteData): GeneratedPage[] {
  const dataset = buildWydarzeniaDataset(data);
  const feedCityIds = selectFeedCityIds(dataset.cities);
  const hubPage = renderWydarzeniaHubPage(dataset);
  const cityPages = dataset.cities.map((summary) =>
    renderWydarzeniaCityPage(summary, dataset, feedCityIds.has(summary.city.id)),
  );
  const categoryPages = WYDARZENIA_CATEGORIES.map((spec) => renderWydarzeniaCategoryPage(spec, dataset));
  const markdownDoc = renderWydarzeniaMarkdownDoc(dataset);
  return [hubPage, ...cityPages, ...categoryPages, markdownDoc];
}
