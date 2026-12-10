import { canonicalUrl } from '../../domain/paths';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import { MICHELIN_DISCLAIMER_PL, type MichelinDataset } from './data';
import { formatAwardBreakdown } from './pages';

const CTA_CAMPAIGN = 'seo_michelin';

function buildMichelinMdSections(dataset: MichelinDataset): MarkdownSection[] {
  return [
    { heading: 'Nota informacyjna', body: MICHELIN_DISCLAIMER_PL },
    {
      heading: 'Strony miejskie (co najmniej 2 restauracje)',
      bullets: dataset.multiCityGroups.map(
        (group) =>
          `${group.city} (${group.restaurants.length}: ${formatAwardBreakdown(group.twoStarCount, group.oneStarCount, group.bibCount, group.threeStarCount)}): ${canonicalUrl(`/restauracje-michelin/${group.citySlug}`)}`,
      ),
    },
    {
      heading: `Pełna lista faktograficzna (${dataset.restaurants.length} restauracji w ${dataset.allCityGroups.length} miastach)`,
      table: {
        headers: ['Restauracja', 'Miasto', 'Wyróżnienie', 'Kuchnia', 'Adres', 'Strona'],
        rows: dataset.restaurants.map((item) => [
          item.name,
          item.city,
          item.awardLabel,
          item.cuisine,
          item.address,
          item.websiteUrl ?? '-',
        ]),
      },
    },
  ];
}

export function renderMichelinMarkdownDoc(dataset: MichelinDataset): GeneratedPage {
  const breakdown = formatAwardBreakdown(dataset.twoStarCount, dataset.oneStarCount, dataset.bibCount, dataset.threeStarCount);
  const text = renderMarkdownDoc({
    title: 'Restauracje Michelin w Polsce — lista faktograficzna | Pan Peryskop',
    canonicalPath: '/restauracje-michelin',
    updatedAt: dataset.buildDay,
    summary: `Faktograficzny spis ${dataset.restaurants.length} restauracji w ${dataset.allCityGroups.length} miastach Polski (${breakdown}).`,
    campaign: `${CTA_CAMPAIGN}_md`,
    sections: buildMichelinMdSections(dataset),
  });
  return {
    path: '/restauracje-michelin.md',
    filePath: 'restauracje-michelin.md',
    text,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'monthly',
    priority: 0.5,
    title: 'Restauracje Michelin w Polsce (Markdown)',
    summary: `Faktograficzny spis ${dataset.restaurants.length} wyróżnionych restauracji w Polsce w formacie Markdown.`,
    section: 'michelin-md',
  };
}
