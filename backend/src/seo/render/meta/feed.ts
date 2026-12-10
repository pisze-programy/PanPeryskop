import { CONTACT_EMAIL } from '../../../config/seo';
import { PUBLIC_BASE } from '../../../travel/webpage';
import { canonicalUrl } from '../../domain/paths';
import type { FeedItem, GeneratedPage } from '../../domain/types';
import { escXml } from '../escape';
import { isIndexableHtmlPage } from './manifest';

const ATOM_FEED_LIMIT = 50;

function toIsoTimestamp(value: string, fallbackIso: string): string {
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T06:00:00Z`;
  return fallbackIso;
}

function fallbackFeedItems(pages: readonly GeneratedPage[], generatedAt: string): FeedItem[] {
  return pages
    .filter(isIndexableHtmlPage)
    .slice(0, 12)
    .map((page) => ({
      title: page.title,
      path: page.path,
      summary: page.summary,
      updated: toIsoTimestamp(page.lastmod, generatedAt),
      category: page.section,
    }));
}

function renderAtomEntry(item: FeedItem, fallbackIso: string): string {
  const url = canonicalUrl(item.path);
  const updated = toIsoTimestamp(item.updated, fallbackIso);
  const categoryXml = item.category ? `\n    <category term="${escXml(item.category)}" />` : '';
  return [
    '  <entry>',
    `    <title>${escXml(item.title)}</title>`,
    `    <id>${escXml(url)}</id>`,
    `    <link href="${escXml(url)}" />`,
    `    <updated>${escXml(updated)}</updated>`,
    `    <summary>${escXml(item.summary)}</summary>${categoryXml}`,
    '  </entry>',
  ].join('\n');
}

export function renderAtomFeed(pages: readonly GeneratedPage[], generatedAt: string): string {
  const explicit = pages
    .map((page) => page.feedItem)
    .filter((item): item is FeedItem => item !== undefined);
  const selected = (explicit.length > 0 ? explicit : fallbackFeedItems(pages, generatedAt))
    .sort((a, b) => b.updated.localeCompare(a.updated) || a.path.localeCompare(b.path))
    .slice(0, ATOM_FEED_LIMIT);
  const entriesXml = selected.map((item) => renderAtomEntry(item, generatedAt)).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="pl">',
    '  <title>Pan Peryskop — Wakacje, tanie loty i wydarzenia</title>',
    `  <id>${PUBLIC_BASE}/feed.xml</id>`,
    `  <updated>${escXml(generatedAt)}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${PUBLIC_BASE}/feed.xml" />`,
    `  <link rel="alternate" type="text/html" href="${PUBLIC_BASE}/" />`,
    `  <author><name>Pan Peryskop</name><email>${CONTACT_EMAIL}</email></author>`,
    entriesXml,
    '</feed>',
    '',
  ].join('\n');
}
