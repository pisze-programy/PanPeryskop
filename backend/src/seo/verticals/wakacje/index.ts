import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildWakacjeDataset } from './data';
import { buildAirportCountryPage, buildCountryPage, buildRegionPage } from './geoPages';
import { WAKACJE_THEMES } from './grammar';
import { buildAirportPage, buildHubPage, buildThemePage } from './hubPages';
import { buildWakacjeMarkdownPage } from './markdown';

const MAX_WAKACJE_FEED_ITEMS = 15;

export function generateWakacjePages(data: LiveSiteData): GeneratedPage[] {
  const dataset = buildWakacjeDataset(data);
  const hubPage = buildHubPage(dataset);
  let feedBudget = MAX_WAKACJE_FEED_ITEMS - (hubPage.feedItem ? 1 : 0);

  const themePages = WAKACJE_THEMES.map((theme) => {
    const page = buildThemePage(theme, dataset, feedBudget > 0);
    if (page.feedItem) feedBudget -= 1;
    return page;
  });

  const airportPages = dataset.airports.map((summary) => buildAirportPage(summary, dataset));

  const countryPages = dataset.publishedCountries.map((country) => {
    const page = buildCountryPage(country, dataset, feedBudget > 0);
    if (page.feedItem) feedBudget -= 1;
    return page;
  });

  const regionPages = dataset.publishedRegions.map((region) => buildRegionPage(region, dataset));
  const routePages = dataset.publishedAirportCountries.map((route) => buildAirportCountryPage(route, dataset));
  const mdPage = buildWakacjeMarkdownPage(dataset);

  return [hubPage, ...themePages, ...airportPages, ...countryPages, ...regionPages, ...routePages, mdPage];
}
