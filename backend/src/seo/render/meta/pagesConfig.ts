import { FLIGHT_AIRPORT_LINKS, renderPublicRobotsTxt } from '../../../config/seo';
import { PUBLIC_BASE } from '../../../travel/webpage';
import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { countLiveHolidayOffers, countLiveHolidayOrigins } from './llms';
import { countByGroup, countBySection, isIndexableHtmlPage, isMarkdownDoc } from './manifest';

interface HeaderRule {
  path: string;
  headers: readonly string[];
}

const SHORT_CACHE = 'Cache-Control: public, max-age=3600';
const STATIC_ASSET_CACHE = 'Cache-Control: public, max-age=604800, stale-while-revalidate=86400';

const PAGES_HEADER_RULES: readonly HeaderRule[] = [
  { path: '/*', headers: ['X-Content-Type-Options: nosniff', 'Referrer-Policy: strict-origin-when-cross-origin'] },
  { path: '/*.md', headers: ['Content-Type: text/markdown; charset=utf-8', SHORT_CACHE] },
  { path: '/llms.txt', headers: ['Content-Type: text/plain; charset=utf-8', SHORT_CACHE] },
  { path: '/llms-full.txt', headers: ['Content-Type: text/plain; charset=utf-8', SHORT_CACHE] },
  { path: '/robots.txt', headers: ['Content-Type: text/plain; charset=utf-8', SHORT_CACHE] },
  { path: '/sitemap.xml', headers: ['Content-Type: application/xml; charset=utf-8', SHORT_CACHE] },
  { path: '/sitemap-*.xml', headers: ['Content-Type: application/xml; charset=utf-8', SHORT_CACHE] },
  { path: '/feed.xml', headers: ['Content-Type: application/atom+xml; charset=utf-8', SHORT_CACHE] },
  {
    path: '/coverage.json',
    headers: ['Content-Type: application/json; charset=utf-8', 'X-Robots-Tag: noindex, nofollow', SHORT_CACHE],
  },
  {
    path: '/.seo-manifest.json',
    headers: [
      'Content-Type: application/json; charset=utf-8',
      'X-Robots-Tag: noindex, nofollow',
      'Cache-Control: public, max-age=0, must-revalidate',
    ],
  },
  { path: '/assets/*', headers: [STATIC_ASSET_CACHE] },
  { path: '/css/*', headers: [STATIC_ASSET_CACHE] },
  { path: '/js/*', headers: [STATIC_ASSET_CACHE] },
];

export function renderRobotsTxt(): string {
  return renderPublicRobotsTxt(PUBLIC_BASE);
}

export function renderCoverageJson(pages: readonly GeneratedPage[], data: LiveSiteData): string {
  const indexable = pages.filter(isIndexableHtmlPage);
  const mdDocs = pages.filter(isMarkdownDoc);
  const payload = {
    generatedAt: data.generatedAt,
    mode: data.mode,
    totalPages: pages.length,
    indexedPages: indexable.length,
    markdownDocs: mdDocs.length,
    byGroup: countByGroup(pages),
    bySection: countBySection(pages),
    liveCounts: {
      holidaysOrigins: countLiveHolidayOrigins(data),
      holidaysOffers: countLiveHolidayOffers(data),
      travelCities: data.travelCities.length,
      travelEvents: data.travelEvents.length,
      localCities: Object.keys(data.localSearchByCity).length,
    },
    warningsCount: data.fetchWarnings.length,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function renderPagesRedirects(): string {
  const staticRules = [
    '/pl / 301',
    '/pl/ / 301',
    '/index.html / 301',
    '/index.en /en 301',
    '/index.en.html /en 301',
    '/en/index.html /en 301',
    '/plan /tanie-loty 301',
    '/plan/ /tanie-loty 301',
  ];
  const airportRules = FLIGHT_AIRPORT_LINKS.flatMap((airport) => [
    `/plan/${airport.id} /${airport.slug} 301`,
    `/plan/${airport.iata.toLowerCase()} /${airport.slug} 301`,
    `/plan/${airport.iata} /${airport.slug} 301`,
  ]);
  return `${[...staticRules, ...airportRules].join('\n')}\n`;
}

function renderHeaderBlock(rule: HeaderRule): string {
  return [rule.path, ...rule.headers.map((header) => `  ${header}`), ''].join('\n');
}

export function renderPagesHeaders(): string {
  return PAGES_HEADER_RULES.map(renderHeaderBlock).join('\n');
}
