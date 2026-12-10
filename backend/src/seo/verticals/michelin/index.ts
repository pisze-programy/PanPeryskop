import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { buildMichelinDataset } from './data';
import { renderMichelinMarkdownDoc } from './markdown';
import { renderMichelinCityPage, renderMichelinHubPage } from './pages';

export function generateMichelinPages(data: LiveSiteData): GeneratedPage[] {
  const dataset = buildMichelinDataset(data.generatedAt);
  const hubPage = renderMichelinHubPage(dataset);
  const cityPages = dataset.multiCityGroups.map((group) => renderMichelinCityPage(group, dataset));
  const markdownDoc = renderMichelinMarkdownDoc(dataset);
  return [hubPage, ...cityPages, markdownDoc];
}
