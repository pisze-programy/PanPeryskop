import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GeneratedPage, SeoManifest } from '../domain/types';
import type { LegalPageSpec, SiteStore } from '../usecases/ports';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(MODULE_DIR, '../../../..');
export const DEFAULT_SITE_DIR = join(REPO_ROOT, 'site');
export const DEFAULT_OUT_DIR = join(REPO_ROOT, 'dist-site');

function shouldSkipAsset(name: string): boolean {
  if (name === '.DS_Store') return true;
  return /^hero-.*\.mp4$/i.test(name);
}

function copyAssetEntry(srcPath: string, dstPath: string): { files: number; bytes: number } {
  const stats = statSync(srcPath);
  if (stats.isDirectory()) return copySiteAssets(srcPath, dstPath);
  mkdirSync(dirname(dstPath), { recursive: true });
  copyFileSync(srcPath, dstPath);
  return { files: 1, bytes: stats.size };
}

export function copySiteAssets(siteDir: string, outDir: string): { files: number; bytes: number } {
  if (!existsSync(siteDir)) return { files: 0, bytes: 0 };
  mkdirSync(outDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  for (const name of readdirSync(siteDir).filter((entry) => !shouldSkipAsset(entry))) {
    const copied = copyAssetEntry(join(siteDir, name), join(outDir, name));
    files += copied.files;
    bytes += copied.bytes;
  }
  return { files, bytes };
}

export function resetOutputDir(outDir: string): void {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
}

export function writeUtf8File(outDir: string, relPath: string, content: string): number {
  const fullPath = join(outDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
  return Buffer.byteLength(content, 'utf8');
}

export function readLegalPage(siteDir: string, spec: LegalPageSpec, lastmod: string): GeneratedPage | null {
  const fullPath = join(siteDir, spec.fileName);
  if (!existsSync(fullPath)) return null;
  return {
    path: spec.path,
    filePath: spec.fileName,
    html: readFileSync(fullPath, 'utf8'),
    sitemapGroup: 'core',
    lastmod,
    changefreq: 'monthly',
    priority: spec.priority,
    title: spec.title,
    summary: spec.summary,
    section: 'legal',
  };
}

function isValidManifestShape(parsed: Partial<SeoManifest>): parsed is SeoManifest {
  return Boolean(parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object');
}

export function loadSeoManifest(filePath: string): SeoManifest | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<SeoManifest>;
  if (!isValidManifestShape(parsed)) {
    throw new Error(`Invalid SEO manifest format: ${filePath}`);
  }
  return parsed;
}

function parseManifestJson(raw: string, prevPath: string, warnings: string[]): SeoManifest | null {
  const parsed = JSON.parse(raw) as Partial<SeoManifest>;
  if (isValidManifestShape(parsed)) return parsed;
  warnings.push(`Invalid previous manifest shape at ${prevPath}`);
  return null;
}

export function readPreviousManifest(prevPath: string | undefined, warnings: string[]): SeoManifest | null {
  if (!prevPath || !existsSync(prevPath)) return null;
  try {
    return parseManifestJson(readFileSync(prevPath, 'utf8'), prevPath, warnings);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Could not read previous manifest at ${prevPath}: ${message}`);
    return null;
  }
}

function measurePath(fullPath: string): { files: number; bytes: number } {
  const stats = statSync(fullPath);
  if (stats.isDirectory()) return countOutputDir(fullPath);
  return { files: 1, bytes: stats.size };
}

export function countOutputDir(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const name of readdirSync(dir)) {
    const measured = measurePath(join(dir, name));
    files += measured.files;
    bytes += measured.bytes;
  }
  return { files, bytes };
}

export function createFsSiteStore(): SiteStore {
  return {
    resolvePath: (rawPath) => resolve(rawPath),
    joinPath: (...segments) => join(...segments),
    resetOutputDir,
    copySiteAssets,
    writeUtf8File,
    readLegalPage,
    readPreviousManifest,
    countOutputDir,
  };
}
