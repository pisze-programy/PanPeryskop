import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildSportDataset } from './data';
import { renderSportMarkdownDoc } from './markdown';
import { renderLeagueSubpage, renderMatchesHubPage } from './matchesPages';
import { renderRunCountrySubpage, renderRunsHubPage } from './runsPages';

export function generateSportPages(data: LiveSiteData): GeneratedPage[] {
  const dataset = buildSportDataset(data);
  const matchesHub = renderMatchesHubPage(dataset);
  const leaguePages = dataset.leagueGroups.map((group) => renderLeagueSubpage(group, dataset));
  const runsHub = renderRunsHubPage(dataset);
  const countryPages = dataset.runCountryGroups.map((group) => renderRunCountrySubpage(group, dataset));
  const markdownDoc = renderSportMarkdownDoc(dataset);
  return [matchesHub, ...leaguePages, runsHub, ...countryPages, markdownDoc];
}
