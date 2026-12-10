import { formatPlDate, formatPlDateShort, formatPlNumber, pluralPl } from '../../domain/polish';
import type { FeedItem, GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema } from '../../render/schema';
import { EVERGREEN_LEAGUES, type LeagueGroup, type NormalizedMatch, type SportDataset } from './data';
import {
  buildSportCrossLinks,
  formatDateTimeCell,
  matchPlaceLabel,
  matchSchemaNode,
  MAX_SPORT_HUB_ROWS,
  MAX_SPORT_SCHEMA_EVENTS,
  MAX_SPORT_SUBPAGE_ROWS,
  SPORT_CTA_CAMPAIGN,
} from './shared';

function matchLeagueCell(match: NormalizedMatch, liveLeagueSlugs: ReadonlySet<string>): SeoTableCell {
  const label = match.league ?? 'Rozgrywki europejskie';
  if (match.leagueSlug && liveLeagueSlugs.has(match.leagueSlug)) {
    return { text: label, href: `/mecze-wyjazdowe/${match.leagueSlug}` };
  }
  return label;
}

function buildMatchHubRow(match: NormalizedMatch, liveLeagueSlugs: ReadonlySet<string>): SeoTableCell[] {
  return [
    formatDateTimeCell(match.eventDate, match.time),
    match.title,
    matchLeagueCell(match, liveLeagueSlugs),
    matchPlaceLabel(match),
    match.countryPl,
  ];
}

function buildLeagueMatchRow(match: NormalizedMatch): SeoTableCell[] {
  return [formatDateTimeCell(match.eventDate, match.time), match.title, matchPlaceLabel(match), match.countryPl];
}

function buildLeagueCard(group: LeagueGroup): SeoLinkCard {
  const countLabel = `${formatPlNumber(group.matches.length)} ${pluralPl(group.matches.length, 'mecz', 'mecze', 'meczów')}`;
  const countriesText = group.countries.slice(0, 3).join(', ');
  return {
    title: group.name,
    href: `/mecze-wyjazdowe/${group.slug}`,
    meta: countLabel,
    badge: `${group.citiesCount} ${pluralPl(group.citiesCount, 'miasto', 'miasta', 'miast')}`,
    description: `Nadchodzące mecze ${group.name} (${countriesText}) z możliwością dopasowania lotu z Polski.`,
  };
}

export function buildMatchesAnswerBox(dataset: SportDataset): string {
  if (dataset.matches.length > 0) {
    const matchCount = `${formatPlNumber(dataset.matches.length)} ${pluralPl(dataset.matches.length, 'nadchodzący mecz', 'nadchodzące mecze', 'nadchodzących meczów')}`;
    const leagueCount = new Set(dataset.matches.map((m) => m.league).filter(Boolean)).size;
    return `Kalendarz wyjazdów piłkarskich Pan Peryskop obejmuje ${matchCount} w ${leagueCount} ligach europejskich — m.in. Premier League, La Liga, Serie A, Bundeslidze, Ligue 1 i Lidze Mistrzów UEFA. W aplikacji dopasujesz mecz do bezpośrednich lotów z 14 polskich lotnisk.`;
  }
  return 'Mecze wyjazdowe w Europie z bezpośrednim lotem z Polski: Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Liga Mistrzów UEFA i kilkanaście innych lig. Pan Peryskop łączy terminarz spotkań z lotami Ryanair i Wizz Air z 14 polskich lotnisk w darmowej aplikacji iOS.';
}

function buildMatchesStats(dataset: SportDataset): SeoStat[] {
  if (dataset.matches.length === 0) {
    return [
      { label: 'Główne ligi Europy', value: `${EVERGREEN_LEAGUES.length}+`, hint: 'Premier League, La Liga, Serie A i inne' },
      { label: 'Polskie lotniska', value: '14', hint: 'Bezpośrednie połączenia weekendowe' },
      { label: 'Miasta city-break', value: '322', hint: 'Noclegi i przewodniki' },
    ];
  }
  const leaguesCount = new Set(dataset.matches.map((m) => m.league).filter(Boolean)).size;
  const countriesCount = new Set(dataset.matches.map((m) => m.countryPl)).size;
  return [
    { label: 'Nadchodzące mecze', value: formatPlNumber(dataset.matches.length), hint: `Od ${formatPlDateShort(dataset.buildDay)}` },
    { label: 'Ligi i puchary', value: String(leaguesCount), hint: `${dataset.leagueGroups.length} osobnych terminarzy` },
    { label: 'Kraje Europy', value: String(countriesCount), hint: 'Połączenia z 14 polskich lotnisk' },
  ];
}

function buildMatchesTables(dataset: SportDataset, liveLeagueSlugs: ReadonlySet<string>): SeoTable[] {
  if (dataset.matches.length > 0) {
    return [
      {
        caption: 'Najbliższe mecze piłkarskie w Europie',
        columns: ['Data', 'Mecz', 'Liga', 'Miasto / Stadion', 'Kraj'],
        rows: dataset.matches.slice(0, MAX_SPORT_HUB_ROWS).map((match) => buildMatchHubRow(match, liveLeagueSlugs)),
      },
    ];
  }
  return [
    {
      caption: 'Najpopularniejsze ligi Europy na piłkarski wyjazd weekendowy',
      columns: ['Liga', 'Kraj', 'Główne miasta stadionowe', 'Okres rozgrywek'],
      rows: EVERGREEN_LEAGUES.map((spec) => [spec.name, spec.countryPl, spec.cities, spec.seasonNote]),
    },
  ];
}

function buildMatchesFeedItem(dataset: SportDataset): FeedItem | undefined {
  if (dataset.matches.length === 0) return undefined;
  const lead = dataset.matches[0];
  return {
    title: `Mecze wyjazdowe w Europie: ${formatPlNumber(dataset.matches.length)} spotkań`,
    path: '/mecze-wyjazdowe',
    summary: `Najbliższy hit: ${lead.title} (${lead.city}, ${formatPlDateShort(lead.eventDate)}). Zobacz pełny kalendarz meczów z lotami z Polski.`,
    updated: `${dataset.buildDay}T06:00:00Z`,
    category: 'sport',
  };
}

function buildMatchesHubCards(dataset: SportDataset, path: string): SeoCardSection[] {
  const sections: SeoCardSection[] = [];
  if (dataset.leagueGroups.length > 0) {
    sections.push({
      heading: 'Terminarze według ligi',
      lead: 'Wybierz rozgrywki, aby zobaczyć nadchodzące kolejki i miasta gospodarzy.',
      cards: dataset.leagueGroups.map(buildLeagueCard),
    });
  }
  sections.push({ heading: 'Zaplanuj cały wyjazd', cards: buildSportCrossLinks(path) });
  return sections;
}

function buildMatchesHubJsonLd(dataset: SportDataset, path: string, description: string): unknown[] {
  const nodes: unknown[] = [
    collectionPageSchema({
      path,
      name: 'Mecze wyjazdowe w Europie',
      description,
      dateModified: dataset.buildDay,
      itemCount: dataset.matches.length || EVERGREEN_LEAGUES.length,
    }),
    ...dataset.matches.slice(0, MAX_SPORT_SCHEMA_EVENTS).map((match) => matchSchemaNode(match, path)),
  ];
  if (dataset.leagueGroups.length > 0) {
    nodes.push(
      itemListSchema({
        name: 'Ligi piłkarskie na wyjazd',
        path,
        items: dataset.leagueGroups.map((group) => ({ name: group.name, path: `/mecze-wyjazdowe/${group.slug}` })),
      }),
    );
  }
  return nodes;
}

const MATCHES_HUB_FAQ: SeoFaqItem[] = [
  {
    q: 'Jakie ligi piłkarskie można zaplanować na wyjazd z Polski?',
    a: 'Pan Peryskop śledzi kilkadziesiąt rozgrywek w Europie, w tym Premier League, La Liga, Serie A, Bundesligę, Ligue 1, Ligę Mistrzów UEFA, Ligę Europy, Eredivisie oraz Primeira Liga.',
  },
  {
    q: 'Z jakich polskich lotnisk najłatwiej polecieć na mecz w Europie?',
    a: 'Bezpośrednie połączenia Ryanair i Wizz Air do Londynu, Mediolanu, Rzymu, Barcelony, Madrytu, Dortmundu czy Eindhoven obsługuje 14 polskich lotnisk, m.in. Warszawa, Modlin, Kraków, Katowice, Gdańsk, Wrocław i Poznań.',
  },
  {
    q: 'Czy w Pan Peryskop kupię bilety na mecz?',
    a: 'Pan Peryskop jest darmowym narzędziem do planowania i wyszukiwania wyjazdów bez prowizji — przy każdym spotkaniu podajemy bezpośredni link do informacji o biletach oraz połączeń lotniczych.',
  },
];

export function renderMatchesHubPage(dataset: SportDataset): GeneratedPage {
  const path = '/mecze-wyjazdowe';
  const title = 'Mecze wyjazdowe w Europie — Premier League, La Liga, Serie A z lotem z Polski | Pan Peryskop';
  const description = 'Kalendarz europejskich meczów piłkarskich z bezpośrednimi lotami z 14 polskich lotnisk: Premier League, La Liga, Serie A, Bundesliga, Ligue 1 i Liga Mistrzów UEFA.';
  const liveLeagueSlugs = new Set(dataset.leagueGroups.map((group) => group.slug));
  const bodyHtml =
    dataset.matches.length === 0
      ? '<p>W Pan Peryskop łączymy terminarz najważniejszych europejskich rozgrywek piłkarskich z rozkładem tanich lotów Ryanair i Wizz Air z 14 polskich lotnisk. W aplikacji iOS filtrujesz mecze według wybranego lotniska wylotu, wolnego weekendu oraz ulubionej ligi.</p>'
      : undefined;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: 'Wyjazdy piłkarskie · Europa',
    h1: 'Mecze wyjazdowe w Europie z lotem z Polski',
    answerBox: buildMatchesAnswerBox(dataset),
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/sport.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'Mecze wyjazdowe' }],
    stats: buildMatchesStats(dataset),
    bodyHtml,
    tables: buildMatchesTables(dataset, liveLeagueSlugs),
    cardSections: buildMatchesHubCards(dataset, path),
    faq: MATCHES_HUB_FAQ,
    cta: {
      campaign: SPORT_CTA_CAMPAIGN,
      heading: 'Dopasuj mecz w Europie do lotu z Twojego lotniska',
      body: 'W darmowej aplikacji iOS Pan Peryskop filtrujesz mecze, na które faktycznie dolecisz w dany weekend z wybranego polskiego lotniska.',
    },
    jsonLd: buildMatchesHubJsonLd(dataset, path, description),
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
    section: 'sport-matches-hub',
    feedItem: buildMatchesFeedItem(dataset),
  };
}

function buildLeagueCardSections(group: LeagueGroup, dataset: SportDataset): SeoCardSection[] {
  const otherLeagues = dataset.leagueGroups
    .filter((item) => item.slug !== group.slug)
    .slice(0, 8)
    .map(buildLeagueCard);
  const sections: SeoCardSection[] = [];
  if (otherLeagues.length > 0) sections.push({ heading: 'Inne ligi europejskie', cards: otherLeagues });
  sections.push({
    heading: 'Planowanie podróży na mecz',
    cards: [
      {
        title: 'Wszystkie mecze wyjazdowe',
        href: '/mecze-wyjazdowe',
        meta: `${formatPlNumber(dataset.matches.length)} spotkań`,
        description: 'Pełny kalendarz wszystkich rozgrywek europejskich w jednym miejscu.',
      },
      {
        title: 'Tanie loty z 14 polskich lotnisk',
        href: '/tanie-loty',
        meta: 'Ryanair i Wizz Air',
        description: 'Porównaj połączenia weekendowe do miast rozgrywek.',
      },
      {
        title: 'Przewodniki city-break',
        href: '/city-break',
        meta: '322 miasta Europy',
        description: 'Pogoda, koszty pobytu i dojazd w miastach gospodarzy.',
      },
    ],
  });
  return sections;
}

function buildLeagueFaq(group: LeagueGroup, buildDay: string): SeoFaqItem[] {
  return [
    {
      q: `Ile nadchodzących meczów ${group.name} obejmuje aktualny kalendarz?`,
      a: `Zestawienie zawiera ${formatPlNumber(group.matches.length)} nadchodzących spotkań w ${group.citiesCount} miastach, aktualizowanych na dzień ${formatPlDate(buildDay)}.`,
    },
    {
      q: `Jak dopasować lot z Polski na mecz ${group.name}?`,
      a: 'W aplikacji Pan Peryskop na iOS wybierasz swoje lotnisko wylotu w Polsce, a system automatycznie pokazuje spotkania z dostępnym połączeniem lotniczym w oknie weekendowym.',
    },
  ];
}

export function renderLeagueSubpage(group: LeagueGroup, dataset: SportDataset): GeneratedPage {
  const path = `/mecze-wyjazdowe/${group.slug}`;
  const title = `${group.name} — mecze wyjazdowe i terminarz z lotami z Polski | Pan Peryskop`;
  const description = `Sprawdź ${formatPlNumber(group.matches.length)} nadchodzących meczów ${group.name} w ${group.citiesCount} miastach i dopasuj bezpośredni lot z Polski.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Liga piłkarska · ${group.countries.slice(0, 2).join(', ')}`,
    h1: `${group.name}: nadchodzące mecze wyjazdowe`,
    answerBox: `W aktualnym kalendarzu ${group.name} znajduje się ${formatPlNumber(group.matches.length)} ${pluralPl(group.matches.length, 'nadchodzący mecz', 'nadchodzące mecze', 'nadchodzących meczów')} w ${group.citiesCount} miastach (${group.countries.join(', ')}). Sprawdź daty spotkań i dopasuj bezpośredni lot z 14 polskich lotnisk w darmowej aplikacji Pan Peryskop.`,
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/sport.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Mecze wyjazdowe', href: '/mecze-wyjazdowe' },
      { label: group.name },
    ],
    stats: [
      { label: 'Nadchodzące mecze', value: formatPlNumber(group.matches.length), hint: group.name },
      { label: 'Miasta gospodarze', value: String(group.citiesCount), hint: group.countries.slice(0, 2).join(', ') },
      { label: 'Lotniska w Polsce', value: '14', hint: 'Ryanair i Wizz Air' },
    ],
    tables: [
      {
        caption: `Terminarz nadchodzących spotkań — ${group.name}`,
        columns: ['Data', 'Mecz', 'Miasto / Stadion', 'Kraj'],
        rows: group.matches.slice(0, MAX_SPORT_SUBPAGE_ROWS).map(buildLeagueMatchRow),
      },
    ],
    cardSections: buildLeagueCardSections(group, dataset),
    faq: buildLeagueFaq(group, dataset.buildDay),
    cta: {
      campaign: SPORT_CTA_CAMPAIGN,
      heading: `Sprawdź loty na mecze ${group.name}`,
      body: 'Otwórz Pan Peryskop na iOS, wybierz swoje lotnisko w Polsce i odfiltruj spotkania z pewnym przelotem w obie strony.',
    },
    jsonLd: [
      collectionPageSchema({
        path,
        name: `${group.name} — mecze wyjazdowe`,
        description,
        dateModified: dataset.buildDay,
        itemCount: group.matches.length,
      }),
      ...group.matches.slice(0, MAX_SPORT_SCHEMA_EVENTS).map((match) => matchSchemaNode(match, path)),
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
    section: 'sport-league',
  };
}
