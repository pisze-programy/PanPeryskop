import { PUBLIC_BASE } from '../../../travel/webpage';
import { formatFlightRange } from '../../domain/flightCatalog';
import { canonicalUrl } from '../../domain/paths';
import { formatPln } from '../../domain/polish';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import type { LotySnapshot } from './data';

function buildLotyMdSections(snapshot: LotySnapshot): MarkdownSection[] {
  return [
    {
      heading: 'Zestawienie 14 polskich lotnisk',
      table: {
        headers: ['Lotnisko', 'IATA', 'Trasy', 'Ryanair', 'Wizz Air', 'Strona lotniska', 'Pełna lista'],
        rows: snapshot.originsByCount.map((origin) => [
          origin.airport.name,
          origin.airport.iata,
          String(origin.totalRoutes),
          String(origin.ryanairCount),
          String(origin.wizzairCount),
          canonicalUrl(origin.originHref),
          canonicalUrl(origin.connectionsHref),
        ]),
      },
    },
    {
      heading: 'Najlepiej skomunikowane miasta z Polski',
      table: {
        headers: ['Miasto', 'Kraj', 'Lotniska w Polsce', 'Czas lotu', 'Budżet/dzień', 'Przewodnik'],
        rows: snapshot.popularCities.slice(0, 20).map((city) => [
          city.cityName,
          city.countryPl,
          `${city.originCount} (${city.originIatas.join(', ')})`,
          formatFlightRange(city.minFlightMinutes, city.maxFlightMinutes),
          `ok. ${formatPln(city.dailyBudgetPln)}`,
          canonicalUrl(`/city-break/${city.citySlug}`),
        ]),
      },
    },
    {
      heading: 'Powiązane sekcje',
      bullets: [
        `Wakacje all inclusive i last minute: ${PUBLIC_BASE}/wakacje`,
        `Przewodniki city-break (322 miasta): ${PUBLIC_BASE}/city-break`,
        `Mecze wyjazdowe w Europie: ${PUBLIC_BASE}/mecze-wyjazdowe`,
        `Biegi w Europie: ${PUBLIC_BASE}/biegi-w-europie`,
      ],
    },
  ];
}

export function renderLotyMarkdown(snapshot: LotySnapshot): GeneratedPage {
  const title = `Tanie loty z ${snapshot.originsCanonical.length} polskich lotnisk — Pan Peryskop`;
  const summary = `Kompletne zestawienie ${snapshot.totalRoutes} bezpośrednich tras Ryanair i Wizz Air z ${snapshot.originsCanonical.length} polskich lotnisk do ${snapshot.uniqueDestAirports} portów w ${snapshot.uniqueCountries} krajach.`;
  const text = renderMarkdownDoc({
    title,
    canonicalPath: '/tanie-loty',
    updatedAt: snapshot.day,
    summary,
    campaign: 'seo_loty_md',
    sections: buildLotyMdSections(snapshot),
  });
  return {
    path: '/tanie-loty.md',
    filePath: 'tanie-loty.md',
    text,
    sitemapGroup: 'loty',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.5,
    title,
    summary,
    section: 'loty-md',
  };
}
