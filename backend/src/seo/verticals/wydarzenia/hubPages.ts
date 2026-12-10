import { CANONICAL_TAGS, TAG_LABELS } from '../../../seed/core/tags';
import { formatPlDate, formatPlDateShort, formatPlNumber, pluralPl } from '../../domain/polish';
import type { FeedItem, GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat, SeoTable, SeoTableCell } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema } from '../../render/schema';
import {
  buildCategoryCard,
  buildCityCard,
  buildEventSchemas,
  buildHubAnswerBox,
  buildNationalEventRow,
  WYDARZENIA_CTA_CAMPAIGN,
} from './components';
import {
  AGGREGATED_SOURCES,
  tagDisplayName,
  WYDARZENIA_CATEGORIES,
  type CityEventSummary,
  type NormalizedLocalEvent,
  type WydarzeniaCategorySpec,
  type WydarzeniaDataset,
} from './data';

const MAX_CATEGORY_TABLE_ROWS = 50;

function buildHubStats(dataset: WydarzeniaDataset): SeoStat[] {
  const stats: SeoStat[] = [
    { label: 'Miasta w Polsce', value: String(dataset.cities.length), hint: 'Pełne katalogi lokalne' },
    { label: 'Kategorie wydarzeń', value: String(CANONICAL_TAGS.length), hint: 'Od koncertów po kino i biegi' },
    { label: 'Źródła danych', value: String(AGGREGATED_SOURCES.length), hint: 'Kina, bileterie i społeczności' },
  ];
  if (dataset.totalLiveEvents > 0) {
    stats.unshift({
      label: 'Aktywne wydarzenia',
      value: formatPlNumber(dataset.totalLiveEvents),
      hint: `Aktualizacja ${formatPlDateShort(dataset.buildDay)}`,
    });
  }
  return stats;
}

function topCategoryLabelForCity(summary: CityEventSummary): string {
  const ranked = WYDARZENIA_CATEGORIES
    .map((spec) => ({ label: spec.label, count: summary.countsByTag[spec.tag] }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
  if (ranked.length === 0) return 'Koncerty, kino, teatr, biegi';
  return ranked.slice(0, 2).map((entry) => entry.label).join(', ');
}

function buildCityDirectoryRow(summary: CityEventSummary): SeoTableCell[] {
  return [
    { text: summary.city.name, href: `/wydarzenia/${summary.city.id}` },
    summary.totalCount > 0 ? formatPlNumber(summary.totalCount) : 'Mapa na żywo',
    summary.weekendCount > 0 ? formatPlNumber(summary.weekendCount) : 'W aplikacji',
    topCategoryLabelForCity(summary),
    { text: `Zobacz ${summary.grammar.locative}`, href: `/wydarzenia/${summary.city.id}` },
  ];
}

function buildHubTables(dataset: WydarzeniaDataset): SeoTable[] {
  const tables: SeoTable[] = [
    {
      caption: 'Katalog 13 miast z lokalnymi wydarzeniami w Polsce',
      columns: [
        'Miasto',
        { label: 'Wydarzenia', align: 'right' },
        { label: 'Weekend', align: 'right' },
        'Dominujące kategorie',
        'Przewodnik',
      ],
      rows: dataset.cities.map(buildCityDirectoryRow),
    },
  ];
  if (dataset.topFeaturedNationwide.length > 0) {
    tables.push({
      caption: 'Polecane nadchodzące wydarzenia w Polsce',
      columns: ['Data', 'Wydarzenie', 'Miasto', 'Miejsce', 'Źródło'],
      rows: dataset.topFeaturedNationwide.map(buildNationalEventRow),
    });
  }
  return tables;
}

function buildHubCrossLinks(): SeoLinkCard[] {
  return [
    {
      title: 'Mecze wyjazdowe w Europie',
      href: '/mecze-wyjazdowe',
      meta: 'Piłka nożna + loty',
      description: 'Kalendarz spotkań Premier League, La Liga, Serie A, Bundesligi i Ligi Mistrzów z wylotem z Polski.',
    },
    {
      title: 'Biegi i maratony w Europie',
      href: '/biegi-w-europie',
      meta: 'Maratony i półmaratony',
      description: 'Europejskie i polskie biegi uliczne oraz trail z WorldsMarathons i MaratonyPolskie.',
    },
    {
      title: 'Restauracje Michelin w Polsce',
      href: '/restauracje-michelin',
      meta: '49 lokali w 19 miastach',
      description: 'Faktograficzny spis polskich restauracji wyróżnionych gwiazdkami oraz Bib Gourmand.',
    },
    {
      title: 'Tanie loty z 14 lotnisk',
      href: '/tanie-loty',
      meta: 'Ryanair i Wizz Air',
      description: 'Bezpośrednie połączenia weekendowe z 14 polskich lotnisk do miast Europy.',
    },
    {
      title: 'Wakacje all inclusive i last minute',
      href: '/wakacje',
      meta: '17 lotnisk wylotu',
      description: 'Porównanie ofert all inclusive, last minute, egzotyki i wycieczek objazdowych.',
    },
  ];
}

function buildHubBodyHtml(dataset: WydarzeniaDataset): string {
  const cityNames = dataset.cities.map((item) => item.city.name).join(', ');
  const tagLabels = CANONICAL_TAGS.map((tag) => TAG_LABELS[tag]).join(', ');
  const sourcesText = AGGREGATED_SOURCES.join(', ');
  return [
    `<p>Kalendarz obejmuje <strong>${dataset.cities.length} głównych miast Polski</strong>: ${esc(cityNames)}. Każdy wpis przypisujemy do jednej z ${CANONICAL_TAGS.length} kategorii (${esc(tagLabels)}), dzięki czemu szybko sprawdzisz, co dzieje się dzisiaj lub w najbliższy weekend.</p>`,
    `<p>Źródła agregowane codziennie (${AGGREGATED_SOURCES.length}): ${esc(sourcesText)}. Pełną interaktywną mapę z filtrem daty, godzinami seansów i bezpośrednimi linkami do organizatorów znajdziesz w darmowej aplikacji iOS Pan Peryskop.</p>`,
  ].join('\n');
}

function buildHubFaq(dataset: WydarzeniaDataset): SeoFaqItem[] {
  const cityNames = dataset.cities.map((item) => item.city.name).join(', ');
  return [
    {
      q: 'Jakie miasta Polski obejmuje kalendarz wydarzeń Pan Peryskop?',
      a: `Katalog obejmuje ${dataset.cities.length} miast: ${cityNames}. Dla każdego miasta prezentujemy osobny przewodnik z nadchodzącymi wydarzeniami, kategoriami oraz powiązanymi połączeniami lotniczymi.`,
    },
    {
      q: 'Z jakich źródeł pochodzą wydarzenia w serwisie?',
      a: `Agregujemy ${AGGREGATED_SOURCES.length} źródeł: ${AGGREGATED_SOURCES.join(', ')}. Zestawienie odświeża się codziennie bez reklam i ukrytych prowizji.`,
    },
    {
      q: 'Jakie kategorie wydarzeń mogę przeglądać?',
      a: `Wydarzenia porządkujemy w ${CANONICAL_TAGS.length} kategoriach: ${CANONICAL_TAGS.map((tag) => TAG_LABELS[tag]).join(', ')}. Dedykowane strony ogólnopolskie zbierają koncerty, teatr, komedię, biegi, repertuar kin i meetupy.`,
    },
  ];
}

function buildHubFeedItem(dataset: WydarzeniaDataset): FeedItem | undefined {
  if (dataset.topFeaturedNationwide.length === 0) return undefined;
  const highlightsText = dataset.topFeaturedNationwide
    .slice(0, 5)
    .map((event) => `${event.title} (${event.cityName})`)
    .join('; ');
  return {
    title: `Polecane wydarzenia w Polsce (${formatPlDateShort(dataset.buildDay)})`,
    path: '/wydarzenia',
    summary: `Najważniejsze nadchodzące wydarzenia w 13 miastach Polski: ${highlightsText}.`,
    updated: `${dataset.buildDay}T06:00:00Z`,
    category: 'wydarzenia',
  };
}

function buildHubCardSections(dataset: WydarzeniaDataset): SeoCardSection[] {
  return [
    {
      heading: 'Wydarzenia według kategorii',
      lead: 'Sześć ogólnopolskich kalendarzy z podziałem na najważniejsze typy wydarzeń.',
      cards: WYDARZENIA_CATEGORIES.map((spec) => buildCategoryCard(spec, dataset)),
    },
    {
      heading: 'Wybierz miasto w Polsce',
      lead: 'Przejdź do lokalnego harmonogramu koncertów, seansów kinowych, spektakli i biegów.',
      cards: dataset.cities.map(buildCityCard),
    },
    { heading: 'Powiązane przewodniki w Pan Peryskop', cards: buildHubCrossLinks() },
  ];
}

function buildHubJsonLd(dataset: WydarzeniaDataset, path: string, description: string): unknown[] {
  return [
    collectionPageSchema({
      path,
      name: 'Wydarzenia w Polsce',
      description,
      dateModified: dataset.buildDay,
      itemCount: dataset.totalLiveEvents || dataset.cities.length,
    }),
    itemListSchema({
      name: 'Miasta wydarzeń w Pan Peryskop',
      path,
      items: dataset.cities.map((item) => ({
        name: `Wydarzenia ${item.grammar.locative}`,
        path: `/wydarzenia/${item.city.id}`,
      })),
    }),
  ];
}

export function renderWydarzeniaHubPage(dataset: WydarzeniaDataset): GeneratedPage {
  const path = '/wydarzenia';
  const title = 'Wydarzenia w 13 miastach Polski — koncerty, kino, teatr, biegi | Pan Peryskop';
  const description = `Kalendarz wydarzeń w ${dataset.cities.length} miastach Polski z ${AGGREGATED_SOURCES.length} źródeł: koncerty, repertuar kin, teatr, stand-up, biegi i meetupy.`;
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Lokalny przewodnik · ${dataset.cities.length} miast · ${AGGREGATED_SOURCES.length} źródeł`,
    h1: 'Wydarzenia w Polsce: koncerty, kino, teatr i biegi',
    answerBox: buildHubAnswerBox(dataset),
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/wydarzenia.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'Wydarzenia' }],
    stats: buildHubStats(dataset),
    bodyHtml: buildHubBodyHtml(dataset),
    tables: buildHubTables(dataset),
    cardSections: buildHubCardSections(dataset),
    faq: buildHubFaq(dataset),
    cta: {
      campaign: WYDARZENIA_CTA_CAMPAIGN,
      heading: 'Przeglądaj wszystkie wydarzenia na żywej mapie',
      body: 'W darmowej aplikacji iOS Pan Peryskop filtrujesz wydarzenia według dzielnicy, daty i kategorii, a jednym kliknięciem przechodzisz do biletów.',
    },
    jsonLd: buildHubJsonLd(dataset, path, description),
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
    section: 'wydarzenia-hub',
    feedItem: buildHubFeedItem(dataset),
  };
}

function buildCategoryAnswerBox(
  spec: WydarzeniaCategorySpec,
  events: readonly NormalizedLocalEvent[],
  dataset: WydarzeniaDataset,
): string {
  if (events.length > 0) {
    const activeCities = new Set(events.map((e) => e.cityId)).size;
    return `${spec.label} w Polsce: w aktualnym zestawieniu Pan Peryskop znajduje się ${formatPlNumber(events.length)} ${pluralPl(events.length, 'nadchodzące wydarzenie', 'nadchodzące wydarzenia', 'nadchodzących wydarzeń')} w ${activeCities} z ${dataset.cities.length} obsługiwanych miast. ${spec.lead}`;
  }
  return `${spec.label} w ${dataset.cities.length} miastach Polski. ${spec.lead} Bieżące godziny i lokalizacje na żywo sprawdzisz w darmowej aplikacji iOS Pan Peryskop.`;
}

function buildCategoryStats(
  spec: WydarzeniaCategorySpec,
  events: readonly NormalizedLocalEvent[],
  dataset: WydarzeniaDataset,
): SeoStat[] {
  const activeCities = new Set(events.map((e) => e.cityId)).size;
  const activeSources = new Set(events.map((e) => e.sourceLabel)).size;
  if (events.length === 0) {
    return [
      { label: 'Obsługiwane miasta', value: String(dataset.cities.length), hint: 'Cała Polska' },
      { label: 'Kategoria', value: tagDisplayName(spec.tag), hint: 'Kanoniczny filtr w aplikacji' },
      { label: 'Agregowane źródła', value: String(AGGREGATED_SOURCES.length), hint: 'Aktualizacja codzienna' },
    ];
  }
  return [
    { label: 'Nadchodzące pozycje', value: formatPlNumber(events.length), hint: tagDisplayName(spec.tag) },
    { label: 'Miasta z ofertą', value: String(activeCities), hint: `z ${dataset.cities.length} miast` },
    { label: 'Aktywne źródła', value: String(activeSources), hint: 'Zweryfikowane bileterie i sieci' },
  ];
}

function buildCategoryTables(spec: WydarzeniaCategorySpec, events: readonly NormalizedLocalEvent[]): SeoTable[] {
  if (events.length === 0) return [];
  return [
    {
      caption: `${spec.label} — nadchodzące wydarzenia w Polsce`,
      columns: ['Data', 'Wydarzenie', 'Miasto', 'Miejsce', 'Źródło'],
      rows: events.slice(0, MAX_CATEGORY_TABLE_ROWS).map(buildNationalEventRow),
    },
  ];
}

function buildCategoryExtraCards(spec: WydarzeniaCategorySpec, dataset: WydarzeniaDataset): SeoCardSection[] {
  const siblingCategories = WYDARZENIA_CATEGORIES
    .filter((item) => item.slug !== spec.slug)
    .map((item) => buildCategoryCard(item, dataset));
  const sections: SeoCardSection[] = [];
  if (spec.slug === 'biegi') {
    sections.push({
      heading: 'Wyjazdy na biegi za granicę',
      cards: [
        {
          title: 'Biegi i maratony w Europie',
          href: '/biegi-w-europie',
          meta: 'WorldsMarathons + MaratonyPolskie',
          description: 'Pełny kalendarz europejskich maratonów, półmaratonów i biegów górskich z lotami z Polski.',
        },
        {
          title: 'Tanie loty z 14 polskich lotnisk',
          href: '/tanie-loty',
          meta: 'Ryanair i Wizz Air',
          description: 'Sprawdź połączenia weekendowe na starty w całej Europie.',
        },
      ],
    });
  }
  sections.push(
    { heading: 'Przeglądaj według miasta', cards: dataset.cities.map(buildCityCard) },
    { heading: 'Pozostałe kategorie wydarzeń', cards: siblingCategories },
  );
  return sections;
}

function buildCategoryFaq(spec: WydarzeniaCategorySpec, dataset: WydarzeniaDataset): SeoFaqItem[] {
  return [
    {
      q: `Jak często aktualizowana jest kategoria ${spec.label}?`,
      a: `Zestawienie odświeża się codziennie na podstawie danych z ${AGGREGATED_SOURCES.length} źródeł. W aplikacji Pan Peryskop widzisz też bieżące zmiany godzin i status dostępności biletów.`,
    },
    {
      q: `W ilu miastach znajdę wydarzenia z kategorii ${spec.label}?`,
      a: `Katalog obejmuje ${dataset.cities.length} głównych miast Polski, m.in. Warszawę, Kraków, Wrocław, Poznań, Gdańsk, Katowice i Łódź.`,
    },
  ];
}

export function renderWydarzeniaCategoryPage(spec: WydarzeniaCategorySpec, dataset: WydarzeniaDataset): GeneratedPage {
  const path = `/wydarzenia/${spec.slug}`;
  const events = dataset.allEvents.filter((event) => event.tags.includes(spec.tag));
  const description = `${spec.label} w ${dataset.cities.length} miastach Polski. ${spec.lead}`;
  const bodyHtml =
    events.length === 0
      ? `<p>${esc(spec.lead)} Wybierz interesujące Cię miasto z poniższej listy lub otwórz interaktywną mapę na żywo w aplikacji Pan Peryskop na iOS.</p>`
      : undefined;
  const html = renderSeoPage({
    path,
    title: spec.title,
    description,
    kicker: spec.kicker,
    h1: spec.h1,
    answerBox: buildCategoryAnswerBox(spec, events, dataset),
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/wydarzenia.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Wydarzenia', href: '/wydarzenia' },
      { label: spec.label },
    ],
    stats: buildCategoryStats(spec, events, dataset),
    bodyHtml,
    tables: buildCategoryTables(spec, events),
    cardSections: buildCategoryExtraCards(spec, dataset),
    faq: buildCategoryFaq(spec, dataset),
    cta: {
      campaign: WYDARZENIA_CTA_CAMPAIGN,
      heading: `Filtruj „${spec.label}” na mapie iOS`,
      body: 'W Pan Peryskop wybierasz miasto, dzień i kategorię jednym dotknięciem — bez konta z reklamami i zbędnego szumu.',
    },
    jsonLd: [
      collectionPageSchema({
        path,
        name: spec.h1,
        description,
        dateModified: dataset.buildDay,
        itemCount: events.length || undefined,
      }),
      ...buildEventSchemas(events, path),
    ],
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'daily',
    priority: 0.8,
    title: spec.title,
    summary: description,
    section: 'wydarzenia-category',
  };
}
