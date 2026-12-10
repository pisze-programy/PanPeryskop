import { PUBLIC_BASE } from '../../../travel/webpage';
import { canonicalUrl } from '../../domain/paths';
import { formatPln, pluralPl } from '../../domain/polish';
import type { GeneratedPage } from '../../domain/types';
import { renderMarkdownDoc, type MarkdownSection } from '../../render/layout';
import type { CityBreakSnapshot } from './data';
import { flightSummaryCell } from './hubPage';

function buildCityBreakMdSections(snapshot: CityBreakSnapshot): MarkdownSection[] {
  return [
    {
      heading: 'Najlepiej skomunikowane miasta z Polski',
      table: {
        headers: ['Miasto', 'Kraj', 'Lotniska PL', 'Czas lotu', 'Budżet/dzień', 'URL'],
        rows: snapshot.topConnectedCities.map((city) => [
          city.namePl,
          city.countryPl,
          `${city.directOriginCount} (${city.directOriginIatas.join(', ')})`,
          flightSummaryCell(city),
          `ok. ${formatPln(city.dailyBudgetPln)}`,
          canonicalUrl(city.path),
        ]),
      },
    },
    {
      heading: 'Najtańsze city-break z bezpośrednim lotem z Polski',
      table: {
        headers: ['Miasto', 'Kraj', 'Budżet/dzień', 'Lotniska PL', 'URL'],
        rows: snapshot.topBudgetCities.map((city) => [
          city.namePl,
          city.countryPl,
          `ok. ${formatPln(city.dailyBudgetPln)}`,
          String(city.directOriginCount),
          canonicalUrl(city.path),
        ]),
      },
    },
    {
      heading: `Kraje w katalogu (${snapshot.countriesCount})`,
      table: {
        headers: ['Kraj', 'Miasta', 'Z lotem z PL', 'Budżet od/dzień', 'Przykładowy przewodnik'],
        rows: snapshot.countryGroups.map((group) => [
          group.countryPl,
          String(group.cities.length),
          String(group.directCount),
          `ok. ${formatPln(group.cheapestDailyPln)}`,
          canonicalUrl(group.flagshipCity.path),
        ]),
      },
    },
    {
      heading: 'Powiązane działy',
      bullets: [
        `Tanie loty z 14 polskich lotnisk: ${PUBLIC_BASE}/tanie-loty`,
        `Wakacje all inclusive i last minute: ${PUBLIC_BASE}/wakacje`,
        `Mecze wyjazdowe w Europie: ${PUBLIC_BASE}/mecze-wyjazdowe`,
        `Biegi w Europie: ${PUBLIC_BASE}/biegi-w-europie`,
      ],
    },
  ];
}

export function renderCityBreakMarkdown(snapshot: CityBreakSnapshot): GeneratedPage {
  const guidesNom = pluralPl(snapshot.cities.length, 'przewodnik', 'przewodniki', 'przewodników');
  const title = `City-break w Europie — ${snapshot.cities.length} ${guidesNom} | Pan Peryskop`;
  const summary = `Katalog ${snapshot.cities.length} miast w ${snapshot.countriesCount} krajach: ${snapshot.directReachableCount} kierunków z bezpośrednimi lotami z ${snapshot.totalPlAirports} polskich lotnisk, szacowany budżet dzienny, klimat i sezonowość.`;
  const text = renderMarkdownDoc({
    title,
    canonicalPath: '/city-break',
    updatedAt: snapshot.day,
    summary,
    campaign: 'seo_citybreak_md',
    sections: buildCityBreakMdSections(snapshot),
  });
  return {
    path: '/city-break.md',
    filePath: 'city-break.md',
    text,
    sitemapGroup: 'citybreak',
    lastmod: snapshot.day,
    changefreq: 'weekly',
    priority: 0.5,
    title,
    summary,
    section: 'citybreak-md',
  };
}
