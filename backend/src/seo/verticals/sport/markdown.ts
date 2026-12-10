import { canonicalUrl } from '../../domain/paths';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import { EVERGREEN_LEAGUES, EVERGREEN_RUN_CATEGORIES, type SportDataset } from './data';
import { buildMatchesAnswerBox } from './matchesPages';
import { buildRunsAnswerBox } from './runsPages';
import { formatDateTimeCell, matchPlaceLabel, SPORT_CTA_CAMPAIGN } from './shared';

function buildMatchesMarkdownSection(dataset: SportDataset): MarkdownSection {
  const bullets =
    dataset.leagueGroups.length > 0
      ? dataset.leagueGroups.map(
          (group) => `${group.name} (${group.matches.length}): ${canonicalUrl(`/mecze-wyjazdowe/${group.slug}`)}`,
        )
      : EVERGREEN_LEAGUES.map((spec) => `${spec.name} (${spec.countryPl}) — ${spec.cities}`);
  const table =
    dataset.matches.length > 0
      ? {
          headers: ['Data', 'Mecz', 'Liga', 'Miasto', 'Kraj'],
          rows: dataset.matches.slice(0, 25).map((match) => [
            formatDateTimeCell(match.eventDate, match.time),
            match.title,
            match.league ?? 'Europa',
            matchPlaceLabel(match),
            match.countryPl,
          ]),
        }
      : undefined;
  return { heading: 'Mecze wyjazdowe w Europie', body: buildMatchesAnswerBox(dataset), bullets, table };
}

function buildRunsMarkdownSection(dataset: SportDataset): MarkdownSection {
  const bullets =
    dataset.runCountryGroups.length > 0
      ? dataset.runCountryGroups.map(
          (group) => `${group.namePl} (${group.runs.length}): ${canonicalUrl(`/biegi-w-europie/${group.slug}`)}`,
        )
      : EVERGREEN_RUN_CATEGORIES.map((spec) => `${spec.name} (${spec.distance}) — ${spec.examples}`);
  const table =
    dataset.runs.length > 0
      ? {
          headers: ['Data', 'Bieg', 'Miasto', 'Kraj', 'Dystanse'],
          rows: dataset.runs.slice(0, 25).map((run) => [
            formatDateTimeCell(run.eventDate, run.time),
            run.title,
            run.city,
            run.countryPl,
            run.distancesLabel,
          ]),
        }
      : undefined;
  return { heading: 'Biegi i maratony w Europie', body: buildRunsAnswerBox(dataset), bullets, table };
}

export function renderSportMarkdownDoc(dataset: SportDataset): GeneratedPage {
  const sections: MarkdownSection[] = [
    buildMatchesMarkdownSection(dataset),
    buildRunsMarkdownSection(dataset),
    {
      heading: 'Główne adresy URL',
      bullets: [
        `Mecze wyjazdowe: ${canonicalUrl('/mecze-wyjazdowe')}`,
        `Biegi w Europie: ${canonicalUrl('/biegi-w-europie')}`,
        `Biegi lokalne w Polsce: ${canonicalUrl('/wydarzenia/biegi')}`,
      ],
    },
  ];
  const text = renderMarkdownDoc({
    title: 'Mecze wyjazdowe i biegi w Europie — Pan Peryskop',
    canonicalPath: '/mecze-wyjazdowe',
    updatedAt: dataset.buildDay,
    summary: 'Kalendarze europejskich meczów piłkarskich oraz biegów i maratonów z bezpośrednimi lotami z 14 polskich lotnisk.',
    campaign: `${SPORT_CTA_CAMPAIGN}_md`,
    sections,
  });
  return {
    path: '/sport.md',
    filePath: 'sport.md',
    text,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.5,
    title: 'Mecze wyjazdowe i biegi w Europie (Markdown)',
    summary: 'Kompendium Markdown dla europejskiego terminarza meczów piłkarskich i biegów.',
    section: 'sport-md',
  };
}
