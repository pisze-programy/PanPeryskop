import { TAG_LABELS } from '../../../seed/core/tags';
import { canonicalUrl } from '../../domain/paths';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import { buildHubAnswerBox, formatEventDateCell, WYDARZENIA_CTA_CAMPAIGN } from './components';
import { AGGREGATED_SOURCES, WYDARZENIA_CATEGORIES, type WydarzeniaDataset } from './data';

function buildWydarzeniaMdSections(dataset: WydarzeniaDataset): MarkdownSection[] {
  const sections: MarkdownSection[] = [
    {
      heading: '13 miast Polski',
      table: {
        headers: ['Miasto', 'Wydarzenia', 'Weekend', 'URL'],
        rows: dataset.cities.map((item) => [
          item.city.name,
          item.totalCount > 0 ? String(item.totalCount) : 'Na żywo w aplikacji',
          item.weekendCount > 0 ? String(item.weekendCount) : '-',
          canonicalUrl(`/wydarzenia/${item.city.id}`),
        ]),
      },
    },
    {
      heading: 'Kategorie ogólnopolskie',
      bullets: WYDARZENIA_CATEGORIES.map(
        (spec) => `${spec.label} (${TAG_LABELS[spec.tag]}): ${canonicalUrl(`/wydarzenia/${spec.slug}`)}`,
      ),
    },
    { heading: `Agregowane źródła (${AGGREGATED_SOURCES.length})`, body: AGGREGATED_SOURCES.join(', ') },
  ];
  if (dataset.topFeaturedNationwide.length > 0) {
    sections.push({
      heading: 'Polecane nadchodzące wydarzenia',
      table: {
        headers: ['Data', 'Wydarzenie', 'Miasto', 'Miejsce', 'Źródło'],
        rows: dataset.topFeaturedNationwide.map((event) => [
          formatEventDateCell(event),
          event.title,
          event.cityName,
          event.venue,
          event.sourceLabel,
        ]),
      },
    });
  }
  return sections;
}

export function renderWydarzeniaMarkdownDoc(dataset: WydarzeniaDataset): GeneratedPage {
  const text = renderMarkdownDoc({
    title: 'Wydarzenia w 13 miastach Polski — Pan Peryskop',
    canonicalPath: '/wydarzenia',
    updatedAt: dataset.buildDay,
    summary: buildHubAnswerBox(dataset),
    campaign: `${WYDARZENIA_CTA_CAMPAIGN}_md`,
    sections: buildWydarzeniaMdSections(dataset),
  });
  return {
    path: '/wydarzenia.md',
    filePath: 'wydarzenia.md',
    text,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.5,
    title: 'Wydarzenia w 13 miastach Polski (Markdown)',
    summary: 'Zestawienie 13 polskich miast, 8 kategorii wydarzeń i 12 źródeł w formacie Markdown.',
    section: 'wydarzenia-md',
  };
}
