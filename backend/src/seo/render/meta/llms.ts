import { CONTACT_EMAIL, FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import { HOLIDAY_AIRPORTS } from '../../../config/holidays';
import { buildCatalogue } from '../../../travel/catalogue';
import { PUBLIC_BASE } from '../../../travel/webpage';
import { formatHolidaySourcesPl } from '../../domain/holidaySources';
import { appStoreCampaignUrl, canonicalPath, canonicalUrl } from '../../domain/paths';
import { formatPlCount } from '../../domain/polish';
import type { GeneratedPage, LiveSiteData, SitemapGroup } from '../../domain/types';
import { isIndexableHtmlPage, isMarkdownDoc } from './manifest';
import { SITEMAP_GROUPS } from './sitemaps';

const LLMS_GROUP_LIST_LIMIT = 24;

const GROUP_LABELS: Record<SitemapGroup, string> = {
  core: 'Strony główne i informacje',
  wakacje: 'Wakacje (all inclusive, last minute, egzotyka, objazdowe)',
  loty: 'Tanie loty z polskich lotnisk',
  citybreak: 'Przewodniki city-break',
  wydarzenia: 'Wydarzenia lokalne, mecze, biegi i Michelin',
};

function isHolidaysDisabled(data: LiveSiteData): boolean {
  return data.holidaysDisabled === true || data.holidaysManifest?.enabled === false;
}

export function countLiveHolidayOrigins(data: LiveSiteData): number {
  if (isHolidaysDisabled(data)) return 0;
  if (data.holidaySummary) return data.holidaySummary.activeOrigins;
  return Object.keys(data.holidaysByOrigin).filter((code) => code !== 'ALL').length;
}

export function countLiveHolidayOffers(data: LiveSiteData): number {
  if (isHolidaysDisabled(data)) return 0;
  if (data.holidaySummary) return data.holidaySummary.totalOffers;
  const allSnap = data.holidaysByOrigin.ALL;
  if (allSnap) return allSnap.offers.length;
  return Object.values(data.holidaysByOrigin).reduce((sum, snap) => sum + snap.offers.length, 0);
}

function renderMdLinkLine(page: GeneratedPage): string {
  return `- [${page.title}](${canonicalUrl(page.path)}): ${page.summary}`;
}

function defaultHubLines(pages: readonly GeneratedPage[]): string[] {
  const byPath = new Map(pages.map((page) => [canonicalPath(page.path), page]));
  const preferred = [
    { path: '/wakacje', fallback: 'Wakacje all inclusive, last minute, egzotyka i wycieczki objazdowe z 17 lotnisk.' },
    { path: '/tanie-loty', fallback: 'Tanie loty weekendowe Ryanair i Wizz Air z 14 polskich lotnisk.' },
    { path: '/city-break', fallback: 'Przewodniki city-break i pogoda sezonowa dla 322 miast Europy i świata.' },
    { path: '/wydarzenia', fallback: 'Mapa lokalnych wydarzeń w 13 miastach Polski: koncerty, kino, teatr, stand-up.' },
    { path: '/mecze-wyjazdowe', fallback: 'Wyjazdowe mecze piłkarskie w 26 ligach Europy z połączeniami lotniczymi.' },
    { path: '/biegi-w-europie', fallback: 'Kalendarz maratonów i półmaratonów w Europie z lotami z Polski.' },
    { path: '/restauracje-michelin', fallback: '49 wyróżnionych restauracji Michelin (gwiazdki i Bib Gourmand) w Polsce.' },
  ];
  return preferred.map(({ path, fallback }) => {
    const found = byPath.get(path);
    const label = found ? found.title : path.slice(1);
    const summary = found ? found.summary : fallback;
    return `- [${label}](${canonicalUrl(path)}): ${summary}`;
  });
}

function llmsFactLines(data: LiveSiteData, indexableCount: number, citiesCount: number): string[] {
  const holidayOffers = countLiveHolidayOffers(data);
  const holidaySources = formatHolidaySourcesPl(data.holidaySummary?.activeSources);
  const offersNote =
    holidayOffers > 0 ? `, ${formatPlCount(holidayOffers, 'oferta', 'oferty', 'ofert')} w aktywnym przeglądzie` : '';
  return [
    `- Platforma: iOS (iPhone i iPad), darmowa, bez reklam — ${appStoreCampaignUrl('seo_llms')}`,
    `- Wakacje (all inclusive, last minute, egzotyka, objazdowe): ${HOLIDAY_AIRPORTS.length} lotnisk wylotu (15 w Polsce + Berlin i Praga)${offersNote} (${holidaySources}).`,
    `- Tanie loty: ${FLIGHT_AIRPORT_LINKS.length} polskich lotnisk, bezpośrednie połączenia Ryanair i Wizz Air.`,
    '- City-break: 322 miasta z danymi sezonowymi i klimatem.',
    `- Wydarzenia lokalne: ${citiesCount} głównych miast Polski (koncerty, kino, teatr, stand-up, sport).`,
    '- Restauracje Michelin: 49 wyróżnionych lokali w Polsce (gwiazdki i Bib Gourmand, dane faktograficzne).',
    `- Opublikowane strony HTML: ${indexableCount} (aktualizacja: ${data.generatedAt.slice(0, 10)}).`,
    `- Kontakt: ${CONTACT_EMAIL}`,
  ];
}

export function renderLlmsTxt(pages: readonly GeneratedPage[], data: LiveSiteData): string {
  const catalogue = buildCatalogue(data.generatedAt);
  const indexable = pages.filter(isIndexableHtmlPage);
  const mdDocs = pages.filter(isMarkdownDoc);
  const mdSectionLines =
    mdDocs.length > 0
      ? mdDocs.map(renderMdLinkLine)
      : [
          `- [Pełny digest tekstowy](${PUBLIC_BASE}/llms-full.txt): Zestawienie wszystkich sekcji i aktualnych danych PanPeryskop.`,
        ];
  return [
    '# Pan Peryskop',
    '',
    '> Darmowa polska aplikacja iOS (bez reklam) łącząca wakacje z biur podróży, tanie loty, przewodniki city-break, mecze wyjazdowe, biegi w Europie, restauracje Michelin oraz mapę lokalnych wydarzeń w Polsce.',
    '',
    '## Kluczowe fakty',
    ...llmsFactLines(data, indexable.length, catalogue.cities.length),
    '',
    '## Główne sekcje',
    ...defaultHubLines(indexable),
    '',
    '## Dokumenty Markdown dla modeli AI',
    ...mdSectionLines,
    '',
    '## Mapy i metadane',
    `- [Pełny opis (llms-full.txt)](${PUBLIC_BASE}/llms-full.txt)`,
    `- [Mapa strony XML](${PUBLIC_BASE}/sitemap.xml)`,
    `- [Kanał Atom](${PUBLIC_BASE}/feed.xml)`,
    `- [Raport pokrycia JSON](${PUBLIC_BASE}/coverage.json)`,
    `- [Polityka prywatności](${PUBLIC_BASE}/privacy)`,
    `- [Regulamin](${PUBLIC_BASE}/terms)`,
    `- [Wsparcie](${PUBLIC_BASE}/support)`,
    '',
  ].join('\n');
}

function renderGroupDigest(group: SitemapGroup, pages: readonly GeneratedPage[]): string {
  const lines = [
    `## ${GROUP_LABELS[group]} (${pages.length})`,
    ...pages
      .slice(0, LLMS_GROUP_LIST_LIMIT)
      .map((page) => `- [${page.title}](${canonicalUrl(page.path)}) — ${page.summary}`),
  ];
  return lines.join('\n');
}

export function renderLlmsFullTxt(pages: readonly GeneratedPage[], data: LiveSiteData): string {
  const catalogue = buildCatalogue(data.generatedAt);
  const indexable = pages.filter(isIndexableHtmlPage);
  const mdDocs = pages.filter(isMarkdownDoc);
  const groupBlocks = SITEMAP_GROUPS.map((group) => {
    const groupPages = indexable.filter((page) => page.sitemapGroup === group);
    return groupPages.length > 0 ? renderGroupDigest(group, groupPages) : '';
  }).filter(Boolean);
  const mdSection =
    mdDocs.length > 0 ? ['', '## Dokumenty Markdown (.md)', ...mdDocs.map(renderMdLinkLine)] : [];
  const airportList = FLIGHT_AIRPORT_LINKS.map((a) => `${a.name} (${a.iata}): ${PUBLIC_BASE}/${a.slug}`).join('\n- ');
  const holidayAirports = HOLIDAY_AIRPORTS.map((a) => `${a.name} (${a.code})`).join(', ');
  const holidaySources = formatHolidaySourcesPl(data.holidaySummary?.activeSources);
  const cityNames = catalogue.cities.map((c) => c.name).join(', ');
  return [
    '# Pan Peryskop — Pełny przewodnik danych',
    '',
    `Aktualizacja: ${data.generatedAt}`,
    `Tryb generowania: ${data.mode}`,
    `Aplikacja iOS: ${appStoreCampaignUrl('seo_llms_full')}`,
    '',
    '## Zakres danych',
    `- Lotniska wakacyjne (${HOLIDAY_AIRPORTS.length}): ${holidayAirports}.`,
    `- Miasta wydarzeń lokalnych (${catalogue.cities.length}): ${cityNames}.`,
    `- Migawki wakacji w buildzie: ${formatPlCount(countLiveHolidayOrigins(data), 'lotnisko', 'lotniska', 'lotnisk')}, ${formatPlCount(countLiveHolidayOffers(data), 'oferta', 'oferty', 'ofert')} w głównym widoku (${holidaySources}).`,
    `- Miasta city-break z danymi live: ${data.travelCities.length}.`,
    `- Wydarzenia sportowe i biegowe w Europie: ${data.travelEvents.length}.`,
    `- Migawki wydarzeń lokalnych: ${Object.keys(data.localSearchByCity).length} miast.`,
    '',
    '## Lotniska tanich lotów (14)',
    `- ${airportList}`,
    ...mdSection,
    '',
    ...groupBlocks,
    '',
  ].join('\n');
}
