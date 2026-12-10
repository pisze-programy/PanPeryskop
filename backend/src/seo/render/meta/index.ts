import type { GeneratedPage, LiveSiteData, SeoManifest } from '../../domain/types';
import { renderAtomFeed } from './feed';
import { renderLlmsFullTxt, renderLlmsTxt } from './llms';
import {
  countByGroup,
  countBySection,
  diffManifestUrls,
  resolvePageManifest,
  type ContentHashFn,
  type ManifestResolution,
} from './manifest';
import { renderCoverageJson, renderPagesHeaders, renderPagesRedirects, renderRobotsTxt } from './pagesConfig';
import { renderSitemaps, type MetaFileOutput } from './sitemaps';

export type { ContentHashFn, ManifestResolution, MetaFileOutput };
export {
  countByGroup,
  countBySection,
  diffManifestUrls,
  renderAtomFeed,
  renderCoverageJson,
  renderLlmsFullTxt,
  renderLlmsTxt,
  renderPagesHeaders,
  renderPagesRedirects,
  renderRobotsTxt,
  renderSitemaps,
  resolvePageManifest,
};

export interface MetaBundle {
  files: MetaFileOutput[];
  manifest: SeoManifest;
  changedUrls: string[];
  addedUrls: string[];
}

export function buildMetaFiles(
  pages: readonly GeneratedPage[],
  data: LiveSiteData,
  prevManifest: SeoManifest | null,
  hashFn: ContentHashFn,
): MetaBundle {
  const resolution = resolvePageManifest(pages, prevManifest, data.generatedAt, hashFn);
  const sitemaps = renderSitemaps(pages, resolution.lastmodByUrl, data.generatedAt);
  const files: MetaFileOutput[] = [
    { filePath: 'robots.txt', content: renderRobotsTxt() },
    ...sitemaps,
    { filePath: 'llms.txt', content: renderLlmsTxt(pages, data) },
    { filePath: 'llms-full.txt', content: renderLlmsFullTxt(pages, data) },
    { filePath: 'feed.xml', content: renderAtomFeed(pages, data.generatedAt) },
    { filePath: 'coverage.json', content: renderCoverageJson(pages, data) },
    { filePath: '_redirects', content: renderPagesRedirects() },
    { filePath: '_headers', content: renderPagesHeaders() },
    { filePath: '.seo-manifest.json', content: `${JSON.stringify(resolution.manifest, null, 2)}\n` },
  ];
  return {
    files,
    manifest: resolution.manifest,
    changedUrls: resolution.changedUrls,
    addedUrls: resolution.addedUrls,
  };
}
