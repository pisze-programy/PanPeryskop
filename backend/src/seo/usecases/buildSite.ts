import { canonicalPath, resolveOutputFilePath } from '../domain/paths';
import type { BuildOptions, BuildReport, GeneratedPage, LiveSiteData, VerticalGenerator } from '../domain/types';
import { buildMetaFiles, countByGroup, countBySection } from '../render/meta';
import { generateCityBreakPages } from '../verticals/citybreak';
import { generateLotyPages } from '../verticals/loty';
import { generateMichelinPages } from '../verticals/michelin';
import { generateSportPages } from '../verticals/sport';
import { generateWakacjePages } from '../verticals/wakacje';
import { generateWydarzeniaPages } from '../verticals/wydarzenia';
import type { BuildSiteDeps, CoreSiteRenderer, LegalPageSpec, SiteStore } from './ports';

export const verticalGenerators: VerticalGenerator[] = [
  generateWakacjePages,
  generateLotyPages,
  generateCityBreakPages,
  generateWydarzeniaPages,
  generateSportPages,
  generateMichelinPages,
];

const LEGAL_PAGE_SPECS: readonly LegalPageSpec[] = [
  {
    path: '/privacy',
    fileName: 'privacy.html',
    title: 'Polityka prywatności — Pan Peryskop',
    summary: 'Zasady przetwarzania danych, retencji i prywatności w aplikacji Pan Peryskop.',
    priority: 0.3,
  },
  {
    path: '/terms',
    fileName: 'terms.html',
    title: 'Regulamin — Pan Peryskop',
    summary: 'Zasady korzystania z aplikacji i serwisu internetowego Pan Peryskop.',
    priority: 0.3,
  },
  {
    path: '/support',
    fileName: 'support.html',
    title: 'Wsparcie — Pan Peryskop',
    summary: 'Pomoc techniczna i kontakt dla użytkowników aplikacji Pan Peryskop.',
    priority: 0.4,
  },
];

function buildHomePage(
  lang: 'pl' | 'en',
  day: string,
  coreRenderer: CoreSiteRenderer,
): GeneratedPage {
  const meta = coreRenderer.homeMeta(lang);
  return {
    path: lang === 'pl' ? '/' : '/en',
    filePath: lang === 'pl' ? 'index.html' : 'en.html',
    html: coreRenderer.renderHome(lang),
    sitemapGroup: 'core',
    lastmod: day,
    changefreq: 'daily',
    priority: lang === 'pl' ? 1.0 : 0.9,
    title: meta.title,
    summary: meta.description,
    section: 'home',
  };
}

export function buildCorePages(
  siteDir: string,
  generatedAt: string,
  store: SiteStore,
  coreRenderer: CoreSiteRenderer,
): GeneratedPage[] {
  const day = generatedAt.slice(0, 10);
  const homePages: GeneratedPage[] = [
    buildHomePage('pl', day, coreRenderer),
    buildHomePage('en', day, coreRenderer),
  ];
  const legalPages = LEGAL_PAGE_SPECS.map((spec) => store.readLegalPage(siteDir, spec, day)).filter(
    (page): page is GeneratedPage => page !== null,
  );
  return [...homePages, ...legalPages];
}

function assertUniquePageEntry(page: GeneratedPage, seenPaths: Set<string>, seenFiles: Set<string>): void {
  const canon = canonicalPath(page.path);
  if (seenPaths.has(canon)) throw new Error(`Duplicate generated canonical path: ${canon}`);
  seenPaths.add(canon);
  const filePath = resolveOutputFilePath(page);
  if (seenFiles.has(filePath)) throw new Error(`Duplicate generated file path: ${filePath}`);
  seenFiles.add(filePath);
}

function assertUniqueOutputPaths(pages: readonly GeneratedPage[]): void {
  const seenFiles = new Set<string>();
  const seenPaths = new Set<string>();
  for (const page of pages) {
    assertUniquePageEntry(page, seenPaths, seenFiles);
  }
}

function collectAllPages(
  siteDir: string,
  data: LiveSiteData,
  generators: readonly VerticalGenerator[],
  deps: BuildSiteDeps,
): GeneratedPage[] {
  const core = buildCorePages(siteDir, data.generatedAt, deps.store, deps.coreRenderer);
  const vertical = generators.flatMap((generator) => generator(data));
  const pages = [...core, ...vertical];
  assertUniqueOutputPaths(pages);
  return pages;
}

function writeGeneratedPages(outDir: string, pages: readonly GeneratedPage[], store: SiteStore): void {
  for (const page of pages) {
    const relPath = resolveOutputFilePath(page);
    store.writeUtf8File(outDir, relPath, page.html ?? page.text ?? '');
  }
}

export async function buildSite(options: BuildOptions, deps: BuildSiteDeps): Promise<BuildReport> {
  const outDir = deps.store.resolvePath(options.outDir);
  const siteDir = deps.store.resolvePath(options.siteDir ?? deps.defaultSiteDir);
  const data =
    options.data ??
    (await deps.loadData({
      apiBase: options.apiBase,
      holidaysCdnBase: options.holidaysCdnBase,
      offline: options.offline,
    }));
  const warnings = [...data.fetchWarnings];
  const prevManifest = deps.store.readPreviousManifest(options.prevManifestPath, warnings);
  const generators = options.generators ?? verticalGenerators;

  deps.store.resetOutputDir(outDir);
  deps.store.copySiteAssets(siteDir, outDir);

  const pages = collectAllPages(siteDir, data, generators, deps);
  writeGeneratedPages(outDir, pages, deps.store);

  const meta = buildMetaFiles(pages, data, prevManifest, deps.hashContent);
  for (const file of meta.files) {
    deps.store.writeUtf8File(outDir, file.filePath, file.content);
  }

  const totals = deps.store.countOutputDir(outDir);
  return {
    outDir,
    mode: data.mode,
    generatedAt: data.generatedAt,
    totalFiles: totals.files,
    totalBytes: totals.bytes,
    pagesByGroup: countByGroup(pages),
    pagesBySection: countBySection(pages),
    warnings,
    manifestPath: deps.store.joinPath(outDir, '.seo-manifest.json'),
  };
}
