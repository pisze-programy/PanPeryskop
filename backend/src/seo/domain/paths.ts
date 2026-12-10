import { APP_STORE_URL } from '../../config/seo';
import { PUBLIC_BASE } from '../../travel/webpage';
import type { GeneratedPage } from './types';

export function canonicalPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === '/') return '/';
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withSlash.replace(/\/+$/, '');
  return withoutTrailing || '/';
}

export function canonicalUrl(path: string, base = PUBLIC_BASE): string {
  const cleanBase = base.replace(/\/+$/, '');
  return `${cleanBase}${canonicalPath(path)}`;
}

export function assertSafeRelativePath(relPath: string): string {
  const clean = relPath.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) {
    throw new Error(`Invalid output path: ${relPath}`);
  }
  return clean;
}

export function resolveOutputFilePath(page: GeneratedPage): string {
  if (page.filePath) return assertSafeRelativePath(page.filePath);
  const norm = canonicalPath(page.path);
  if (page.text !== undefined) return assertSafeRelativePath(norm);
  if (norm === '/') return 'index.html';
  return assertSafeRelativePath(`${norm.slice(1)}.html`);
}

export function appStoreCampaignUrl(campaign: string): string {
  const cleaned = campaign.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'seo_site';
  return `${APP_STORE_URL}?ct=${encodeURIComponent(cleaned)}&mt=8`;
}
