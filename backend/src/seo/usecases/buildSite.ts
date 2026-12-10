import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSite, siteText } from '../../travel/sitePage';
import { canonicalPath, resolveOutputFilePath } from '../domain/paths';
import type { BuildOptions, BuildReport, GeneratedPage, LiveSiteData, VerticalGenerator } from '../domain/types';
import { loadSiteData } from '../infra/apiClient';
import { sha256Short } from '../infra/hash';
import {
  copySiteAssets,
  countOutputDir,
  readLegalPage,
  readPreviousManifest,
  resetOutputDir,
  writeUtf8File,
  type LegalPageSpec,
} from '../infra/fsStore';
import { buildMetaFiles, countByGroup, countBySection } from '../render/meta';
import { generateCityBreakPages } from '../verticals/citybreak';
import { generateLotyPages } from '../verticals/loty';
import { generateMichelinPages } from '../verticals/michelin';
import { generateSportPages } from '../verticals/sport';
import { generateWakacjePages } from '../verticals/wakacje';
import { generateWydarzeniaPages } from '../verticals/wydarzenia';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(MODULE_DIR, '../../../..');
export const DEFAULT_SITE_DIR = join(REPO_ROOT, 'site');
export const DEFAULT_OUT_DIR = join(REPO_ROOT, 'dist-site');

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

export function buildCorePages(siteDir: string, generatedAt: string): GeneratedPage[] {
  const day = generatedAt.slice(0, 10);
  const pl = siteText('pl');
  const en = siteText('en');
  const homePages: GeneratedPage[] = [
    {
      path: '/',
      filePath: 'index.html',
      html: renderSite('pl'),
      sitemapGroup: 'core',
      lastmod: day,
      changefreq: 'daily',
      priority: 1.0,
      title: pl.title,
      summary: pl.description,
      section: 'home',
    },
    {
      path: '/en',
      filePath: 'en.html',
      html: renderSite('en'),
      sitemapGroup: 'core',
      lastmod: day,
      changefreq: 'daily',
      priority: 0.9,
      title: en.title,
      summary: en.description,
      section: 'home',
    },
  ];
  const legalPages = LEGAL_PAGE_SPECS.map((spec) => readLegalPage(siteDir, spec, day)).filter(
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

function collectAllPages(siteDir: string, data: LiveSiteData, generators: readonly VerticalGenerator[]): GeneratedPage[] {
  const core = buildCorePages(siteDir, data.generatedAt);
  const vertical = generators.flatMap((generator) => generator(data));
  const pages = [...core, ...vertical];
  assertUniqueOutputPaths(pages);
  return pages;
}

function writeGeneratedPages(outDir: string, pages: readonly GeneratedPage[]): void {
  for (const page of pages) {
    const relPath = resolveOutputFilePath(page);
    writeUtf8File(outDir, relPath, page.html ?? page.text ?? '');
  }
}

export async function buildSite(options: BuildOptions): Promise<BuildReport> {
  const outDir = resolve(options.outDir);
  const siteDir = resolve(options.siteDir ?? DEFAULT_SITE_DIR);
  const data = options.data ?? (await loadSiteData({ apiBase: options.apiBase, offline: options.offline }));
  const warnings = [...data.fetchWarnings];
  const prevManifest = readPreviousManifest(options.prevManifestPath, warnings);
  const generators = options.generators ?? verticalGenerators;

  resetOutputDir(outDir);
  copySiteAssets(siteDir, outDir);

  const pages = collectAllPages(siteDir, data, generators);
  writeGeneratedPages(outDir, pages);

  const meta = buildMetaFiles(pages, data, prevManifest, sha256Short);
  for (const file of meta.files) {
    writeUtf8File(outDir, file.filePath, file.content);
  }

  const totals = countOutputDir(outDir);
  return {
    outDir,
    mode: data.mode,
    generatedAt: data.generatedAt,
    totalFiles: totals.files,
    totalBytes: totals.bytes,
    pagesByGroup: countByGroup(pages),
    pagesBySection: countBySection(pages),
    warnings,
    manifestPath: join(outDir, '.seo-manifest.json'),
  };
}
