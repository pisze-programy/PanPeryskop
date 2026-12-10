import { formatPlDate, formatPlDateShort, formatPlNumber, pluralPl } from '../../domain/polish';
import type { FeedItem, GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema } from '../../render/schema';
import { EVERGREEN_RUN_CATEGORIES, type NormalizedRun, type RunCountryGroup, type SportDataset } from './data';
import {
  buildSportCrossLinks,
  formatDateTimeCell,
  MAX_SPORT_HUB_ROWS,
  MAX_SPORT_SCHEMA_EVENTS,
  MAX_SPORT_SUBPAGE_ROWS,
  runSchemaNode,
  SPORT_CTA_CAMPAIGN,
} from './shared';

function buildRunHubRow(run: NormalizedRun, liveCountrySlugs: ReadonlySet<string>): SeoTableCell[] {
  const countryCell: SeoTableCell = liveCountrySlugs.has(run.countrySlug)
    ? { text: run.countryPl, href: `/biegi-w-europie/${run.countrySlug}` }
    : run.countryPl;
  const distCell: SeoTableCell = run.surfaceLabel
    ? { text: run.distancesLabel, badge: run.surfaceLabel }
    : run.distancesLabel;
  return [formatDateTimeCell(run.eventDate, run.time), run.title, run.city, countryCell, distCell];
}

function buildCountryRunRow(run: NormalizedRun): SeoTableCell[] {
  const distCell: SeoTableCell = run.surfaceLabel
    ? { text: run.distancesLabel, badge: run.surfaceLabel }
    : run.distancesLabel;
  return [
    formatDateTimeCell(run.eventDate, run.time),
    run.title,
    run.city,
    distCell,
    { text: run.sourceLabel, muted: true },
  ];
}

function buildRunCountryCard(group: RunCountryGroup): SeoLinkCard {
  const countLabel = `${formatPlNumber(group.runs.length)} ${pluralPl(group.runs.length, 'bieg', 'biegi', 'biegów')}`;
  return {
    title: `Biegi ${group.locativePl}`,
    href: `/biegi-w-europie/${group.slug}`,
    meta: countLabel,
    badge: `${group.citiesCount} ${pluralPl(group.citiesCount, 'miasto', 'miasta', 'miast')}`,
    description: `Kalendarz nadchodzących maratonów, półmaratonów i biegów ${group.locativePl}.`,
  };
}

export function buildRunsAnswerBox(dataset: SportDataset): string {
  if (dataset.runs.length > 0) {
    const runCount = `${formatPlNumber(dataset.runs.length)} ${pluralPl(dataset.runs.length, 'nadchodzący bieg', 'nadchodzące biegi', 'nadchodzących biegów')}`;
    const countriesCount = new Set(dataset.runs.map((r) => r.countryPl)).size;
    return `Kalendarz biegowy Pan Peryskop zbiera ${runCount} w ${countriesCount} krajach Europy (w tym w Polsce) — maratony, półmaratony, 10 km, 5 km oraz biegi trail i ultra z WorldsMarathons i MaratonyPolskie. Sprawdź terminy i dopasuj bezpośrednie loty z 14 polskich lotnisk.`;
  }
  return 'Kalendarz biegów w Europie i Polsce: maratony, półmaratony, biegi na 10 km, 5 km oraz zawody trail i ultra agregowane z WorldsMarathons i MaratonyPolskie. Pan Peryskop pomaga połączyć zagraniczny start z tanim lotem z 14 polskich lotnisk i noclegiem na miejscu.';
}

function buildRunsStats(dataset: SportDataset): SeoStat[] {
  if (dataset.runs.length === 0) {
    return [
      { label: 'Dystanse', value: '5 km – Ultra', hint: 'Maraton, półmaraton, 10 km, trail' },
      { label: 'Źródła kalendarza', value: '2', hint: 'WorldsMarathons i MaratonyPolskie' },
      { label: 'Lotniska wylotu', value: '14', hint: 'Bezpośrednie połączenia z Polski' },
    ];
  }
  const countriesCount = new Set(dataset.runs.map((r) => r.countryPl)).size;
  const marathons = dataset.runs.filter((r) => r.isMarathonOrHalf).length;
  return [
    { label: 'Nadchodzące biegi', value: formatPlNumber(dataset.runs.length), hint: `Od ${formatPlDateShort(dataset.buildDay)}` },
    { label: 'Kraje Europy', value: String(countriesCount), hint: `${dataset.runCountryGroups.length} kalendarzy krajowych` },
    { label: 'Maratony i półmaratony', value: formatPlNumber(marathons), hint: 'WorldsMarathons + MaratonyPolskie' },
  ];
}

function buildRunsTables(dataset: SportDataset, liveCountrySlugs: ReadonlySet<string>): SeoTable[] {
  if (dataset.runs.length > 0) {
    return [
      {
        caption: 'Najbliższe biegi, maratony i półmaratony w Europie',
        columns: ['Data', 'Bieg', 'Miasto', 'Kraj', 'Dystanse / kategoria'],
        rows: dataset.runs.slice(0, MAX_SPORT_HUB_ROWS).map((run) => buildRunHubRow(run, liveCountrySlugs)),
      },
    ];
  }
  return [
    {
      caption: 'Przewodnik po sezonach i dystansach biegowych w Europie',
      columns: ['Kategoria', 'Dystans', 'Główne okna startowe', 'Popularne miasta'],
      rows: EVERGREEN_RUN_CATEGORIES.map((spec) => [spec.name, spec.distance, spec.seasonWindow, spec.examples]),
    },
  ];
}

function buildRunsFeedItem(dataset: SportDataset): FeedItem | undefined {
  if (dataset.runs.length === 0) return undefined;
  const lead = dataset.runs[0];
  return {
    title: `Biegi w Europie i Polsce: ${formatPlNumber(dataset.runs.length)} nadchodzących startów`,
    path: '/biegi-w-europie',
    summary: `Najbliższy bieg: ${lead.title} (${lead.city}, ${lead.countryPl}, ${formatPlDateShort(lead.eventDate)}). Zobacz pełny kalendarz maratonów i półmaratonów.`,
    updated: `${dataset.buildDay}T06:00:00Z`,
    category: 'sport',
  };
}

function buildRunsHubCards(dataset: SportDataset, path: string): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  if (dataset.runCountryGroups.length > 0) {
    sections.push({
      heading: 'Kalendarz biegów według kraju',
      lead: 'Wybierz kraj, aby sprawdzić nadchodzące maratony, półmaratony i biegi uliczne.',
      cards: dataset.runCountryGroups.map(buildRunCountryCard),
    });
  }
  sections.push({
    heading: 'Powiązane przewodniki biegowe i podróżne',
    cards: [
      {
        title: 'Biegi lokalne w 13 miastach Polski',
        href: '/wydarzenia/biegi',
        meta: 'MaratonyPolskie',
        description: 'Przegląd lokalnych startów biegowych w największych polskich miastach.',
      },
      ...buildSportCrossLinks(path),
    ],
  });
  return sections;
}

function buildRunsHubJsonLd(dataset: SportDataset, path: string, description: string): unknown[] {
  const nodes: unknown[] = [
    collectionPageSchema({
      path,
      name: 'Biegi w Europie i Polsce',
      description,
      dateModified: dataset.buildDay,
      itemCount: dataset.runs.length || EVERGREEN_RUN_CATEGORIES.length,
    }),
    ...dataset.runs.slice(0, MAX_SPORT_SCHEMA_EVENTS).map((run) => runSchemaNode(run, path)),
  ];
  if (dataset.runCountryGroups.length > 0) {
    nodes.push(
      itemListSchema({
        name: 'Kraje w kalendarzu biegów w Europie',
        path,
        items: dataset.runCountryGroups.map((group) => ({
          name: `Biegi ${group.locativePl}`,
          path: `/biegi-w-europie/${group.slug}`,
        })),
      }),
    );
  }
  return nodes;
}

const RUNS_HUB_FAQ: SeoFaqItem[] = [
  {
    q: 'Skąd pochodzą dane w kalendarzu biegów w Europie?',
    a: 'Zestawienie agreguje biegi europejskie z serwisu WorldsMarathons oraz polskie imprezy biegowe z portalu MaratonyPolskie, usuwając duplikaty.',
  },
  {
    q: 'Jakie dystanse obejmuje kalendarz biegowy?',
    a: 'Uwzględniamy maratony (42,2 km), półmaratony (21,1 km), biegi na 10 km i 5 km, a także biegi górskie, trail i ultra.',
  },
  {
    q: 'Jak zaplanować lot na zagraniczny maraton?',
    a: 'W aplikacji iOS Pan Peryskop wybierasz lotnisko wylotu w Polsce, a kalendarz od razu wskazuje zagraniczne starty z pasującym lotem weekendowym Ryanair lub Wizz Air.',
  },
];

export function renderRunsHubPage(dataset: SportDataset): GeneratedPage {
  const path = '/biegi-w-europie';
  const title = 'Biegi w Europie i Polsce — kalendarz maratonów, półmaratonów i biegów trail | Pan Peryskop';
  const description = 'Kalendarz europejskich i polskich biegów ulicznych i górskich (maratony, półmaratony, 10 km, 5 km, trail/ultra) z WorldsMarathons i MaratonyPolskie.';
  const liveCountrySlugs = new Set(dataset.runCountryGroups.map((group) => group.slug));
  const bodyHtml =
    dataset.runs.length === 0
      ? '<p>Kalendarz biegowy Pan Peryskop łączy dane z WorldsMarathons (biegi w całej Europie) oraz MaratonyPolskie (starty w Polsce). W darmowej aplikacji iOS przefiltrujesz biegi według kraju, miesiąca i dostępnych bezpośrednich lotów z 14 polskich lotnisk.</p>'
      : undefined;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: 'Kalendarz biegowy · Europa i Polska',
    h1: 'Biegi, maratony i półmaratony w Europie',
    answerBox: buildRunsAnswerBox(dataset),
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/sport.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'Biegi w Europie' }],
    stats: buildRunsStats(dataset),
    bodyHtml,
    tables: buildRunsTables(dataset, liveCountrySlugs),
    cardSections: buildRunsHubCards(dataset, path),
    faq: RUNS_HUB_FAQ,
    cta: {
      campaign: SPORT_CTA_CAMPAIGN,
      heading: 'Znajdź zagraniczny bieg z lotem z Polski',
      body: 'W darmowej aplikacji iOS Pan Peryskop filtrujesz maratony i półmaratony według lotniska wylotu, miesiąca oraz pogody w mieście startu.',
    },
    jsonLd: buildRunsHubJsonLd(dataset, path, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.9,
    title,
    summary: description,
    section: 'sport-runs-hub',
    feedItem: buildRunsFeedItem(dataset),
  };
}

function buildRunCountryTravelCards(group: RunCountryGroup, dataset: SportDataset): SeoLinkCard[] {
  const cards: SeoLinkCard[] = [
    {
      title: 'Wszystkie biegi w Europie',
      href: '/biegi-w-europie',
      meta: `${formatPlNumber(dataset.runs.length)} startów`,
      description: 'Wróć do pełnego europejskiego kalendarza biegów.',
    },
    {
      title: 'Tanie loty z 14 polskich lotnisk',
      href: '/tanie-loty',
      meta: 'Ryanair i Wizz Air',
      description: 'Sprawdź bezpośrednie loty weekendowe na wybrany bieg.',
    },
    {
      title: 'Przewodniki city-break',
      href: '/city-break',
      meta: '322 miasta Europy',
      description: 'Klimat, sezonowość i koszty noclegu w mieście startu.',
    },
  ];
  if (group.slug === 'polska') {
    cards.unshift({
      title: 'Biegi lokalne w 13 miastach Polski',
      href: '/wydarzenia/biegi',
      meta: 'Katalog miejski',
      description: 'Lokalny przegląd biegów w największych miastach Polski.',
    });
  }
  return cards;
}

function buildRunCountryExtraLinks(group: RunCountryGroup, dataset: SportDataset): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  const otherCountries = dataset.runCountryGroups
    .filter((item) => item.slug !== group.slug)
    .slice(0, 8)
    .map(buildRunCountryCard);
  if (otherCountries.length > 0) sections.push({ heading: 'Biegi w innych krajach Europy', cards: otherCountries });
  sections.push({ heading: 'Planowanie wyjazdu biegowego', cards: buildRunCountryTravelCards(group, dataset) });
  return sections;
}

function buildRunCountryFaq(group: RunCountryGroup): SeoFaqItem[] {
  return [
    {
      q: `Ile biegów ${group.locativePl} znajduje się w aktualnym kalendarzu?`,
      a: `Aktualnie publikujemy ${formatPlNumber(group.runs.length)} nadchodzących zawodów biegowych w ${group.citiesCount} miastach (${group.namePl}).`,
    },
    {
      q: `Jak połączyć start ${group.locativePl} z lotem z Polski?`,
      a: 'W aplikacji iOS Pan Peryskop wybierasz swoje polskie lotnisko wylotu i od razu widzisz biegi z dopasowanym bezpośrednim lotem w terminie zawodów.',
    },
  ];
}

export function renderRunCountrySubpage(group: RunCountryGroup, dataset: SportDataset): GeneratedPage {
  const path = `/biegi-w-europie/${group.slug}`;
  const title = `Biegi i maratony ${group.locativePl} — kalendarz startów | Pan Peryskop`;
  const description = `Kalendarz ${formatPlNumber(group.runs.length)} nadchodzących biegów, maratonów i półmaratonów ${group.locativePl} w ${group.citiesCount} miastach.`;
  const sources = [...new Set(group.runs.map((run) => run.sourceLabel))].join(', ');
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Kalendarz biegowy · ${group.namePl}`,
    h1: `Biegi i maratony ${group.locativePl}`,
    answerBox: `W aktualnym kalendarzu ${group.locativePl} znajduje się ${formatPlNumber(group.runs.length)} ${pluralPl(group.runs.length, 'nadchodzący bieg', 'nadchodzące biegi', 'nadchodzących biegów')} w ${group.citiesCount} miastach. Zestawienie obejmuje maratony, półmaratony, biegi na 10 km oraz trail (${sources}) z aktualizacją na ${formatPlDate(dataset.buildDay)}.`,
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/sport.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Biegi w Europie', href: '/biegi-w-europie' },
      { label: group.namePl },
    ],
    stats: [
      { label: 'Nadchodzące biegi', value: formatPlNumber(group.runs.length), hint: group.locativePl },
      { label: 'Miasta startowe', value: String(group.citiesCount), hint: group.namePl },
      { label: 'Źródła', value: sources, hint: 'Bez duplikatów' },
    ],
    tables: [
      {
        caption: `Nadchodzące zawody biegowe ${group.locativePl}`,
        columns: ['Data', 'Bieg', 'Miasto', 'Dystanse / kategoria', 'Źródło'],
        rows: group.runs.slice(0, MAX_SPORT_SUBPAGE_ROWS).map(buildCountryRunRow),
      },
    ],
    cardSections: buildRunCountryExtraLinks(group, dataset),
    faq: buildRunCountryFaq(group),
    cta: {
      campaign: SPORT_CTA_CAMPAIGN,
      heading: `Zaplanuj start ${group.locativePl} w Pan Peryskop`,
      body: 'Sprawdź kalendarz na mapie Europy, dopasuj lot z Polski i sprawdź pogodę sezonową w darmowej aplikacji iOS.',
    },
    jsonLd: [
      collectionPageSchema({
        path,
        name: `Biegi i maratony ${group.locativePl}`,
        description,
        dateModified: dataset.buildDay,
        itemCount: group.runs.length,
      }),
      ...group.runs.slice(0, MAX_SPORT_SCHEMA_EVENTS).map((run) => runSchemaNode(run, path)),
    ],
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.7,
    title,
    summary: description,
    section: 'sport-run-country',
  };
}
