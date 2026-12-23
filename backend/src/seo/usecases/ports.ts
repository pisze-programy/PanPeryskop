import type { GeneratedPage, LiveSiteData, SeoManifest } from '../domain/types';
import type { ContentHashFn } from '../render/meta';

export interface LegalPageSpec {
  path: string;
  fileName: string;
  title: string;
  summary: string;
  priority: number;
}

export interface SiteStore {
  resolvePath(rawPath: string): string;
  joinPath(...segments: string[]): string;
  resetOutputDir(outDir: string): void;
  copySiteAssets(siteDir: string, outDir: string): { files: number; bytes: number };
  writeUtf8File(outDir: string, relPath: string, content: string): number;
  readLegalPage(siteDir: string, spec: LegalPageSpec, lastmod: string): GeneratedPage | null;
  readPreviousManifest(prevPath: string | undefined, warnings: string[]): SeoManifest | null;
  countOutputDir(dir: string): { files: number; bytes: number };
}

export type SiteDataLoader = (options: {
  apiBase?: string;
  holidaysCdnBase?: string;
  offline?: boolean;
}) => Promise<LiveSiteData>;

export interface CoreSiteRenderer {
  renderHome(lang: 'pl' | 'en'): string;
  homeMeta(lang: 'pl' | 'en'): { title: string; description: string };
}

export interface BuildSiteDeps {
  store: SiteStore;
  loadData: SiteDataLoader;
  hashContent: ContentHashFn;
  coreRenderer: CoreSiteRenderer;
  defaultSiteDir: string;
}

export interface IndexNowDeps {
  loadManifest(filePath: string): SeoManifest | null;
  submitUrls(urls: string[]): Promise<number>;
}
