import { submitIndexNow } from '../../travel/indexnow';
import { renderSite, siteText } from '../../travel/sitePage';
import type { BuildSiteDeps, IndexNowDeps } from '../usecases/ports';
import { loadSiteData } from './apiClient';
import { createFsSiteStore, DEFAULT_SITE_DIR, loadSeoManifest } from './fsStore';
import { sha256Short } from './hash';

export function createDefaultBuildDeps(): BuildSiteDeps {
  return {
    store: createFsSiteStore(),
    loadData: loadSiteData,
    hashContent: sha256Short,
    coreRenderer: {
      renderHome: (lang) => renderSite(lang),
      homeMeta: (lang) => {
        const text = siteText(lang);
        return { title: text.title, description: text.description };
      },
    },
    defaultSiteDir: DEFAULT_SITE_DIR,
  };
}

export function createDefaultIndexNowDeps(
  overrides: Partial<IndexNowDeps> = {},
): IndexNowDeps {
  return {
    loadManifest: overrides.loadManifest ?? loadSeoManifest,
    submitUrls: overrides.submitUrls ?? submitIndexNow,
  };
}
