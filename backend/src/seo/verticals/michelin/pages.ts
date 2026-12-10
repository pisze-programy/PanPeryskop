import { formatPlDate, fromAirportPhrase, pluralPl } from '../../domain/polish';
import type { GeneratedPage, SeoFaqItem, SeoLinkCard, SeoStat } from '../../domain/types';
import { esc } from '../../render/escape';
import { renderSeoPage, type SeoCardSection } from '../../render/layout';
import { collectionPageSchema, itemListSchema, restaurantSchema } from '../../render/schema';
import {
  MICHELIN_DISCLAIMER_PL,
  type FactualRestaurant,
  type MichelinCityGroup,
  type MichelinDataset,
} from './data';

const CTA_CAMPAIGN = 'seo_michelin';

export function formatAwardBreakdown(twoStar: number, oneStar: number, bib: number, threeStar = 0): string {
  const parts: string[] = [];
  if (threeStar > 0) parts.push(`${threeStar}× 3 gwiazdki`);
  if (twoStar > 0) parts.push(`${twoStar}× 2 gwiazdki`);
  if (oneStar > 0) parts.push(`${oneStar}× 1 gwiazdka`);
  if (bib > 0) parts.push(`${bib}× Bib Gourmand`);
  return parts.join(', ');
}

function renderWebsiteAnchor(restaurant: FactualRestaurant): string {
  if (!restaurant.websiteUrl || !restaurant.websiteLabel) return '<span class="muted">Brak</span>';
  return `<a href="${esc(restaurant.websiteUrl)}" target="_blank" rel="noopener noreferrer">${esc(restaurant.websiteLabel)}</a>`;
}

function renderCityCell(restaurant: FactualRestaurant, multiCitySlugs: ReadonlySet<string>): string {
  if (multiCitySlugs.has(restaurant.citySlug)) {
    return `<a href="/restauracje-michelin/${esc(restaurant.citySlug)}">${esc(restaurant.city)}</a>`;
  }
  return esc(restaurant.city);
}

function renderNationalRow(restaurant: FactualRestaurant, multiCitySlugs: ReadonlySet<string>): string {
  return `<tr><td>${esc(restaurant.name)}</td><td>${renderCityCell(restaurant, multiCitySlugs)}</td><td><span class="seo-pill">${esc(restaurant.awardLabel)}</span></td><td>${esc(restaurant.cuisine)}</td><td>${esc(restaurant.address)}</td><td>${renderWebsiteAnchor(restaurant)}</td></tr>`;
}

function renderCityRow(restaurant: FactualRestaurant): string {
  return `<tr><td>${esc(restaurant.name)}</td><td><span class="seo-pill">${esc(restaurant.awardLabel)}</span></td><td>${esc(restaurant.cuisine)}</td><td>${esc(restaurant.address)}</td><td>${renderWebsiteAnchor(restaurant)}</td></tr>`;
}

function renderNationalFactualTable(dataset: MichelinDataset): string {
  const multiSlugs = new Set(dataset.multiCityGroups.map((group) => group.citySlug));
  const rowsHtml = dataset.restaurants.map((item) => renderNationalRow(item, multiSlugs)).join('');
  return `<div class="seo-table-wrap"><table class="seo-table"><caption>Wszystkie ${dataset.restaurants.length} wyróżnionych restauracji w Polsce (dane faktograficzne)</caption><thead><tr><th scope="col">Restauracja</th><th scope="col">Miasto</th><th scope="col">Wyróżnienie</th><th scope="col">Kuchnia</th><th scope="col">Adres</th><th scope="col">Oficjalna strona</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function renderCityFactualTable(group: MichelinCityGroup): string {
  const rowsHtml = group.restaurants.map(renderCityRow).join('');
  return `<div class="seo-table-wrap"><table class="seo-table"><caption>Wyróżnione restauracje ${esc(group.grammar.locative)} (${group.restaurants.length})</caption><thead><tr><th scope="col">Restauracja</th><th scope="col">Wyróżnienie</th><th scope="col">Kuchnia</th><th scope="col">Adres</th><th scope="col">Oficjalna strona</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function renderSingleCitiesBlock(dataset: MichelinDataset): string {
  if (dataset.singleCityGroups.length === 0) return '';
  const itemsHtml = dataset.singleCityGroups
    .map((group) => {
      const r = group.restaurants[0];
      return `<li><strong>${esc(group.city)}</strong>: ${esc(r.name)} (${esc(r.awardLabel)}, ${esc(r.cuisine)}, ${esc(r.address)})</li>`;
    })
    .join('');
  return `<h2>Pozostałe miasta z pojedynczym wyróżnieniem (${dataset.singleCityGroups.length})</h2><p>W poniższych miastach Polski znajduje się po jednej restauracji z wyróżnieniem gwiazdkowym lub Bib Gourmand:</p><ul>${itemsHtml}</ul>`;
}

function renderDisclaimerHtml(): string {
  return `<p class="muted">${esc(MICHELIN_DISCLAIMER_PL)}</p>`;
}

function buildCityCard(group: MichelinCityGroup): SeoLinkCard {
  const countText = `${group.restaurants.length} ${pluralPl(group.restaurants.length, 'restauracja', 'restauracje', 'restauracji')}`;
  const breakdown = formatAwardBreakdown(group.twoStarCount, group.oneStarCount, group.bibCount, group.threeStarCount);
  const starsTotal = group.threeStarCount + group.twoStarCount + group.oneStarCount;
  return {
    title: `Restauracje Michelin ${group.grammar.locative}`,
    href: `/restauracje-michelin/${group.citySlug}`,
    meta: countText,
    badge: starsTotal > 0 ? 'Gwiazdki + Bib' : 'Bib Gourmand',
    description: `${breakdown}. Zobacz adresy, kuchnie i oficjalne strony lokali ${group.grammar.locative}.`,
  };
}

function toRestaurantSchemaNode(restaurant: FactualRestaurant): Record<string, unknown> {
  return restaurantSchema({
    name: restaurant.name,
    address: restaurant.address,
    city: restaurant.city,
    country: 'PL',
    cuisine: restaurant.cuisine,
    url: restaurant.websiteUrl ?? undefined,
    lat: restaurant.lat,
    lng: restaurant.lng,
    award: restaurant.awardLabel,
  });
}

function buildHubStats(dataset: MichelinDataset): SeoStat[] {
  const starsTotal = dataset.threeStarCount + dataset.twoStarCount + dataset.oneStarCount;
  const starsHint = formatAwardBreakdown(dataset.twoStarCount, dataset.oneStarCount, 0, dataset.threeStarCount) || 'Brak';
  return [
    { label: 'Wyróżnione lokale', value: String(dataset.restaurants.length), hint: 'W całej Polsce' },
    { label: 'Miasta', value: String(dataset.allCityGroups.length), hint: `${dataset.multiCityGroups.length} stron miejskich` },
    { label: 'Gwiazdki', value: String(starsTotal), hint: starsHint },
    { label: 'Bib Gourmand', value: String(dataset.bibCount), hint: 'Wyłącznie wyróżnienia' },
  ];
}

function buildHubFaq(dataset: MichelinDataset): SeoFaqItem[] {
  const starsTotal = dataset.threeStarCount + dataset.twoStarCount + dataset.oneStarCount;
  const topCities = dataset.multiCityGroups.map((group) => `${group.city} (${group.restaurants.length})`).join(', ');
  const breakdown = formatAwardBreakdown(dataset.twoStarCount, dataset.oneStarCount, dataset.bibCount, dataset.threeStarCount);
  const restWord = pluralPl(dataset.restaurants.length, 'restaurację', 'restauracje', 'restauracji');
  const starWord = pluralPl(starsTotal, 'restauracja gwiazdkowa', 'restauracje gwiazdkowe', 'restauracji gwiazdkowych');
  return [
    {
      q: 'Ile restauracji z gwiazdkami Michelin i Bib Gourmand działa w Polsce?',
      a: `Faktograficzne zestawienie obejmuje ${dataset.restaurants.length} ${restWord} w ${dataset.allCityGroups.length} miastach Polski (${breakdown}; łącznie ${starsTotal} ${starWord}).`,
    },
    {
      q: 'Które polskie miasta mają najwięcej wyróżnionych restauracji?',
      a: `Najwięcej wyróżnionych lokali znajduje się w miastach: ${topCities}. Dla każdego z tych miast przygotowaliśmy osobną stronę faktograficzną.`,
    },
    {
      q: 'Czy Pan Peryskop jest oficjalnym partnerem Michelin i pokazuje godziny otwarcia?',
      a: 'Nie. Pan Peryskop jest niezależnym serwisem i nie jest powiązany z firmą Michelin ani Przewodnikiem Michelin. Publikujemy wyłącznie podstawowe fakty (nazwę, adres, rodzaj kuchni, wyróżnienie i oficjalną stronę), a aktualne informacje sprawdzisz bezpośrednio na stronie wybranej restauracji.',
    },
  ];
}

function buildHubCrossLinks(): SeoLinkCard[] {
  return [
    {
      title: 'Wydarzenia lokalne w 13 miastach Polski',
      href: '/wydarzenia',
      meta: 'Koncerty, kino, teatr',
      description: 'Połącz kolację z koncertem, spektaklem lub seansami w tym samym mieście.',
    },
    {
      title: 'Tanie loty z 14 polskich lotnisk',
      href: '/tanie-loty',
      meta: 'Ryanair i Wizz Air',
      description: 'Zaplanuj kulinarny weekend w Polsce lub bezpośredni lot po Europie.',
    },
    {
      title: 'Przewodniki city-break',
      href: '/city-break',
      meta: '322 miasta',
      description: 'Sezonowość, pogoda i praktyczne informacje o miastach Europy.',
    },
    {
      title: 'Wakacje all inclusive i last minute',
      href: '/wakacje',
      meta: '17 lotnisk wylotu',
      description: 'Porównanie ofert wakacyjnych z polskich lotnisk oraz z Berlina i Pragi.',
    },
  ];
}

function buildHubJsonLd(dataset: MichelinDataset, path: string, description: string): unknown[] {
  return [
    collectionPageSchema({
      path,
      name: 'Restauracje Michelin w Polsce',
      description,
      dateModified: dataset.buildDay,
    }),
    itemListSchema({
      name: 'Wyróżnione restauracje w Polsce',
      path,
      items: dataset.restaurants.map((item) => ({
        name: `${item.name} (${item.city})`,
        url: item.websiteUrl ?? undefined,
        description: `${item.awardLabel} · ${item.cuisine} · ${item.address}`,
      })),
    }),
    ...dataset.restaurants.map(toRestaurantSchemaNode),
  ];
}

export function renderMichelinHubPage(dataset: MichelinDataset): GeneratedPage {
  const path = '/restauracje-michelin';
  const title = `Restauracje Michelin w Polsce (${dataset.restaurants.length}) — gwiazdki i Bib Gourmand | Pan Peryskop`;
  const breakdown = formatAwardBreakdown(dataset.twoStarCount, dataset.oneStarCount, dataset.bibCount, dataset.threeStarCount);
  const description = `Faktograficzny spis ${dataset.restaurants.length} wyróżnionych restauracji w ${dataset.allCityGroups.length} miastach Polski: ${breakdown}.`;
  const restWord = pluralPl(dataset.restaurants.length, 'wyróżnioną restaurację', 'wyróżnione restauracje', 'wyróżnionych restauracji');
  const answerBox = `Zestawienie Pan Peryskop obejmuje ${dataset.restaurants.length} ${restWord} w ${dataset.allCityGroups.length} miastach Polski (${breakdown}). Tabela prezentuje wyłącznie dane faktograficzne: nazwę, miasto, wyróżnienie, rodzaj kuchni, adres oraz oficjalną stronę restauracji.`;
  const cardSections: SeoCardSection[] = [
    {
      heading: 'Miasta z co najmniej dwoma wyróżnionymi lokalami',
      lead: 'Przejdź do zestawienia dla wybranego miasta wraz z adresami i linkami do oficjalnych stron.',
      cards: dataset.multiCityGroups.map(buildCityCard),
    },
    { heading: 'Powiązane sekcje w Pan Peryskop', cards: buildHubCrossLinks() },
  ];
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Gastronomia · ${dataset.allCityGroups.length} miast Polski`,
    h1: 'Restauracje Michelin w Polsce: gwiazdki i Bib Gourmand',
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/restauracje-michelin.md',
    breadcrumbs: [{ label: 'Strona główna', href: '/' }, { label: 'Restauracje Michelin' }],
    stats: buildHubStats(dataset),
    bodyHtml: [renderDisclaimerHtml(), renderNationalFactualTable(dataset), renderSingleCitiesBlock(dataset)].join('\n'),
    cardSections,
    faq: buildHubFaq(dataset),
    cta: {
      campaign: CTA_CAMPAIGN,
      heading: `Zobacz wszystkie ${dataset.restaurants.length} restauracji na mapie w iOS`,
      body: 'W darmowej aplikacji Pan Peryskop znajdziesz pinezki wszystkich wyróżnionych lokali w Polsce obok lokalnych wydarzeń — bez reklam i bez opłat.',
    },
    jsonLd: buildHubJsonLd(dataset, path, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'monthly',
    priority: 0.8,
    title,
    summary: description,
    section: 'michelin-hub',
  };
}

function buildCityStats(group: MichelinCityGroup): SeoStat[] {
  const starsTotal = group.threeStarCount + group.twoStarCount + group.oneStarCount;
  const cuisinesCount = new Set(group.restaurants.map((r) => r.cuisine)).size;
  return [
    { label: 'Wyróżnione lokale', value: String(group.restaurants.length), hint: group.grammar.locative },
    {
      label: 'Gwiazdki',
      value: String(starsTotal),
      hint: formatAwardBreakdown(group.twoStarCount, group.oneStarCount, 0, group.threeStarCount) || 'Brak',
    },
    { label: 'Bib Gourmand', value: String(group.bibCount), hint: group.city },
    { label: 'Rodzaje kuchni', value: String(cuisinesCount), hint: 'Dane faktograficzne' },
  ];
}

function buildCityCrossLinks(group: MichelinCityGroup, dataset: MichelinDataset): SeoLinkCard[] {
  const cards: SeoLinkCard[] = [];
  if (group.hasWydarzeniaPage) {
    cards.push({
      title: `Wydarzenia ${group.grammar.locative}`,
      href: `/wydarzenia/${group.citySlug}`,
      meta: 'Koncerty, kino, teatr',
      description: `Sprawdź nadchodzące wydarzenia kulturalne i weekendowe ${group.grammar.locative}.`,
    });
  }
  for (const airport of group.flightAirports) {
    cards.push({
      title: `Tanie loty ${fromAirportPhrase(airport)} (${airport.iata})`,
      href: `/${airport.slug}`,
      meta: 'Ryanair i Wizz Air',
      description: `Bezpośrednie połączenia lotnicze z lotniska ${airport.name}.`,
    });
  }
  const totalWord = pluralPl(dataset.restaurants.length, 'lokal', 'lokale', 'lokali');
  cards.push({
    title: 'Wszystkie restauracje Michelin w Polsce',
    href: '/restauracje-michelin',
    meta: `${dataset.restaurants.length} ${totalWord} w ${dataset.allCityGroups.length} miastach`,
    description: 'Pełny ogólnopolski wykaz gwiazdek i wyróżnień Bib Gourmand.',
  });
  return cards;
}

function buildCityFaq(group: MichelinCityGroup, breakdown: string): SeoFaqItem[] {
  const loc = group.grammar.locative;
  const localWord = pluralPl(group.restaurants.length, 'lokal', 'lokale', 'lokali');
  return [
    {
      q: `Ile wyróżnionych restauracji znajduje się ${loc}?`,
      a: `Faktograficzny spis dla miasta ${group.city} obejmuje ${group.restaurants.length} ${localWord} (${breakdown}).`,
    },
    {
      q: `Czy zestawienie dla ${group.grammar.genitive} jest oficjalną stroną Michelin?`,
      a: 'Nie. Pan Peryskop publikuje wyłącznie publicznie znane fakty i nie jest powiązany z firmą Michelin ani Przewodnikiem Michelin.',
    },
  ];
}

function buildCityJsonLd(group: MichelinCityGroup, dataset: MichelinDataset, path: string, description: string): unknown[] {
  const loc = group.grammar.locative;
  return [
    collectionPageSchema({
      path,
      name: `Restauracje Michelin ${loc}`,
      description,
      dateModified: dataset.buildDay,
    }),
    itemListSchema({
      name: `Wyróżnione restauracje ${loc}`,
      path,
      items: group.restaurants.map((item) => ({
        name: item.name,
        url: item.websiteUrl ?? undefined,
        description: `${item.awardLabel} · ${item.cuisine} · ${item.address}`,
      })),
    }),
    ...group.restaurants.map(toRestaurantSchemaNode),
  ];
}

export function renderMichelinCityPage(group: MichelinCityGroup, dataset: MichelinDataset): GeneratedPage {
  const path = `/restauracje-michelin/${group.citySlug}`;
  const loc = group.grammar.locative;
  const breakdown = formatAwardBreakdown(group.twoStarCount, group.oneStarCount, group.bibCount, group.threeStarCount);
  const title = `Restauracje Michelin ${loc} (${group.restaurants.length}) — gwiazdki i Bib Gourmand | Pan Peryskop`;
  const description = `Faktograficzna lista ${group.restaurants.length} wyróżnionych restauracji ${loc}: ${breakdown}. Nazwy, adresy, kuchnie i oficjalne strony.`;
  const answerBox = `Zestawienie dla miasta ${group.city} obejmuje ${group.restaurants.length} ${pluralPl(group.restaurants.length, 'wyróżnioną restaurację', 'wyróżnione restauracje', 'wyróżnionych restauracji')}: ${breakdown}. Poniżej prezentujemy wyłącznie zweryfikowane fakty — nazwę, wyróżnienie, rodzaj kuchni, adres oraz oficjalną stronę każdego lokalu.`;
  const otherCities = dataset.multiCityGroups.filter((other) => other.citySlug !== group.citySlug).map(buildCityCard);
  const html = renderSeoPage({
    path,
    title,
    description,
    kicker: `Gastronomia · ${group.city}`,
    h1: `Restauracje Michelin ${loc}`,
    answerBox,
    updatedLabel: `Aktualizacja: ${formatPlDate(dataset.buildDay)}`,
    mdHref: '/restauracje-michelin.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Restauracje Michelin', href: '/restauracje-michelin' },
      { label: group.city },
    ],
    stats: buildCityStats(group),
    bodyHtml: `${renderDisclaimerHtml()}\n${renderCityFactualTable(group)}`,
    cardSections: [
      { heading: `Powiązane strony dla ${group.grammar.genitive}`, cards: buildCityCrossLinks(group, dataset) },
      { heading: 'Inne miasta z wieloma wyróżnionymi restauracjami', cards: otherCities },
    ],
    faq: buildCityFaq(group, breakdown),
    cta: {
      campaign: CTA_CAMPAIGN,
      heading: `Odkryj restauracje ${loc} na mapie iOS`,
      body: `W darmowej aplikacji Pan Peryskop zobaczysz pinezki wyróżnionych restauracji oraz bieżące wydarzenia ${loc} w jednym widoku.`,
    },
    jsonLd: buildCityJsonLd(group, dataset, path, description),
  });
  return {
    path,
    html,
    sitemapGroup: 'wydarzenia',
    lastmod: dataset.buildDay,
    changefreq: 'monthly',
    priority: 0.7,
    title,
    summary: description,
    section: 'michelin-city',
  };
}
