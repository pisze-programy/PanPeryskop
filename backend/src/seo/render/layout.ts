import {
  renderMenuSheet,
  siteFooter,
  siteNav,
  siteOfficial,
  SMART_APP_BANNER,
  stylesheetLinks,
  type SiteLang,
} from '../../travel/sitePage';
import { PUBLIC_BASE } from '../../travel/webpage';
import { appStoreCampaignUrl, canonicalPath, canonicalUrl } from '../domain/paths';
import type {
  SeoBreadcrumb,
  SeoCtaConfig,
  SeoFaqItem,
  SeoLinkCard,
  SeoStat,
  SeoTable,
  SeoTableCell,
  SeoTableColumn,
} from '../domain/types';
import { esc } from './escape';
import { renderQrSvg } from './qr';
import { breadcrumbSchema, faqSchema, jsonLdScript, organizationSchema } from './schema';

export interface SeoCardSection {
  heading: string;
  lead?: string;
  cards: SeoLinkCard[];
}

export interface SeoPageOptions {
  path: string;
  title: string;
  description: string;
  h1: string;
  kicker?: string;
  answerBox: string;
  updatedLabel?: string;
  breadcrumbs: SeoBreadcrumb[];
  stats?: SeoStat[];
  bodyHtml?: string;
  tables?: SeoTable[];
  cardSections?: SeoCardSection[];
  faq?: SeoFaqItem[];
  cta: SeoCtaConfig;
  jsonLd?: unknown[];
  mdHref?: string;
  lang?: SiteLang;
  noindex?: boolean;
  ogImage?: string;
  ogType?: 'website' | 'article';
}

export interface MarkdownSection {
  heading: string;
  body?: string;
  bullets?: string[];
  table?: { headers: string[]; rows: string[][] };
}

export interface MarkdownDocOptions {
  title: string;
  canonicalPath: string;
  updatedAt: string;
  summary: string;
  sections: MarkdownSection[];
  campaign: string;
}

const DEFAULT_OG_IMAGE = `${PUBLIC_BASE}/assets/og-image.png`;
const STORE_BADGE_SRC = '/assets/app-store-badge.svg';

function renderCrumbItem(item: SeoBreadcrumb, isLast: boolean): string {
  if (isLast || !item.href) {
    return `<li aria-current="page"><span>${esc(item.label)}</span></li>`;
  }
  return `<li><a href="${esc(canonicalPath(item.href))}">${esc(item.label)}</a></li>`;
}

export function renderBreadcrumbs(items: SeoBreadcrumb[]): string {
  if (items.length === 0) return '';
  const list = items.map((item, idx) => renderCrumbItem(item, idx === items.length - 1)).join('');
  return `<nav class="seo-crumbs" aria-label="Ścieżka nawigacji"><ol>${list}</ol></nav>`;
}

export function renderAnswerBox(text: string, updatedLabel?: string, mdHref?: string): string {
  const metaParts: string[] = [];
  if (updatedLabel) metaParts.push(`<span>${esc(updatedLabel)}</span>`);
  if (mdHref) {
    metaParts.push(`<a class="seo-md-link" href="${esc(canonicalPath(mdHref))}">Wersja Markdown (.md)</a>`);
  }
  const metaHtml = metaParts.length > 0 ? `<div class="seo-answer-meta">${metaParts.join(' · ')}</div>` : '';
  return `<div class="seo-answer"><p>${esc(text)}</p>${metaHtml}</div>`;
}

function renderStatItem(stat: SeoStat): string {
  const hint = stat.hint ? `<span class="seo-stat-hint">${esc(stat.hint)}</span>` : '';
  return `<div class="seo-stat"><span class="seo-stat-value">${esc(stat.value)}</span><span class="seo-stat-label">${esc(stat.label)}</span>${hint}</div>`;
}

export function renderStatsStrip(stats: SeoStat[]): string {
  if (stats.length === 0) return '';
  return `<section class="seo-stats" aria-label="Najważniejsze dane">${stats.map(renderStatItem).join('')}</section>`;
}

function normalizeColumn(col: string | SeoTableColumn): SeoTableColumn {
  return typeof col === 'string' ? { label: col, align: 'left' } : { label: col.label, align: col.align ?? 'left' };
}

function alignClass(align: 'left' | 'right' | 'center' | undefined): string {
  if (align === 'right') return ' class="is-right"';
  if (align === 'center') return ' class="is-center"';
  return '';
}

function renderCellContent(cell: SeoTableCell): string {
  if (typeof cell === 'string') return esc(cell);
  const textHtml = cell.href ? `<a href="${esc(cell.href)}">${esc(cell.text)}</a>` : esc(cell.text);
  const badgeHtml = cell.badge ? ` <span class="seo-pill">${esc(cell.badge)}</span>` : '';
  return cell.muted ? `<span class="muted">${textHtml}</span>${badgeHtml}` : `${textHtml}${badgeHtml}`;
}

function renderTableRow(row: SeoTableCell[], columns: SeoTableColumn[]): string {
  const cells = row
    .map((cell, idx) => `<td${alignClass(columns[idx]?.align)}>${renderCellContent(cell)}</td>`)
    .join('');
  return `<tr>${cells}</tr>`;
}

export function renderSeoTable(table: SeoTable): string {
  if (table.rows.length === 0) return '';
  const columns = table.columns.map(normalizeColumn);
  const caption = table.caption ? `<caption>${esc(table.caption)}</caption>` : '';
  const head = columns.map((col) => `<th scope="col"${alignClass(col.align)}>${esc(col.label)}</th>`).join('');
  const body = table.rows.map((row) => renderTableRow(row, columns)).join('');
  return `<div class="seo-table-wrap"><table class="seo-table">${caption}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderLinkCard(card: SeoLinkCard): string {
  const badge = card.badge ? `<span class="seo-card-badge">${esc(card.badge)}</span>` : '';
  const meta = card.meta ? `<span class="seo-card-meta">${esc(card.meta)}</span>` : '';
  const desc = card.description ? `<p class="seo-card-desc">${esc(card.description)}</p>` : '';
  return `<a class="seo-card" href="${esc(canonicalPath(card.href))}"><div class="seo-card-top"><h3>${esc(card.title)}</h3>${badge}</div>${meta}${desc}</a>`;
}

export function renderLinkCardGrid(cards: SeoLinkCard[], heading?: string, lead?: string): string {
  if (cards.length === 0) return '';
  const headingHtml = heading ? `<h2>${esc(heading)}</h2>` : '';
  const leadHtml = lead ? `<p class="seo-section-lead">${esc(lead)}</p>` : '';
  return `<section class="seo-section">${headingHtml}${leadHtml}<div class="seo-cards">${cards.map(renderLinkCard).join('')}</div></section>`;
}

function renderFaqItem(item: SeoFaqItem): string {
  return `<details><summary>${esc(item.q)}</summary><div class="a-body">${esc(item.a)}</div></details>`;
}

export function renderFaqSection(items: SeoFaqItem[], heading = 'Najczęstsze pytania'): string {
  if (items.length === 0) return '';
  return `<section class="seo-section seo-faq" id="faq"><h2>${esc(heading)}</h2>${items.map(renderFaqItem).join('')}</section>`;
}

export function renderAppCtaCard(cta: SeoCtaConfig): string {
  const storeHref = appStoreCampaignUrl(cta.campaign);
  const buttonLabel = cta.buttonLabel ?? 'Pobierz Pan Peryskop w App Store';
  const qrLabel = cta.qrLabel ?? 'Zeskanuj iPhone’em, aby otworzyć w App Store';
  const qrSvg = renderQrSvg(storeHref, {
    ecLevel: 'L',
    quietZone: 2,
    sizePx: 136,
    label: qrLabel,
    className: 'seo-cta-qr-svg',
  });
  return `<aside class="seo-cta" aria-label="Pobierz aplikację Pan Peryskop">
    <div class="seo-cta-copy">
      <span class="seo-kicker">Aplikacja iOS · darmowa, bez reklam</span>
      <h2>${esc(cta.heading)}</h2>
      <p>${esc(cta.body)}</p>
      <div class="seo-cta-actions">
        <a class="btn btn-primary" href="${esc(storeHref)}" rel="noopener">${esc(buttonLabel)}</a>
        <a class="seo-store-badge" href="${esc(storeHref)}" rel="noopener"><img src="${STORE_BADGE_SRC}" alt="${esc(buttonLabel)}" width="132" height="44" loading="lazy" decoding="async" /></a>
      </div>
    </div>
    <div class="seo-cta-qr">
      <div class="seo-cta-qr-frame">${qrSvg}</div>
      <span class="seo-cta-qr-caption">${esc(qrLabel)}</span>
    </div>
  </aside>`;
}

function schemaTypeOf(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const typeValue = (node as Record<string, unknown>)['@type'];
  return typeof typeValue === 'string' ? typeValue : '';
}

function collectJsonLdScripts(opts: SeoPageOptions): string {
  const custom = opts.jsonLd ?? [];
  const customTypes = new Set(custom.map(schemaTypeOf));
  const nodes: unknown[] = [];
  if (!customTypes.has('Organization')) nodes.push(organizationSchema());
  if (opts.breadcrumbs.length > 0 && !customTypes.has('BreadcrumbList')) {
    nodes.push(breadcrumbSchema(opts.breadcrumbs));
  }
  if (opts.faq && opts.faq.length > 0 && !customTypes.has('FAQPage')) {
    nodes.push(faqSchema(opts.faq));
  }
  nodes.push(...custom);
  return nodes.map(jsonLdScript).join('\n');
}

function renderTablesBlock(tables: SeoTable[] | undefined): string {
  if (!tables || tables.length === 0) return '';
  return tables.map(renderSeoTable).join('\n');
}

function renderCardSectionsBlock(sections: SeoCardSection[] | undefined): string {
  if (!sections || sections.length === 0) return '';
  return sections.map((sec) => renderLinkCardGrid(sec.cards, sec.heading, sec.lead)).join('\n');
}

function renderSeoHead(opts: SeoPageOptions, lang: SiteLang): string {
  const locale = lang === 'en' ? 'en_US' : 'pl_PL';
  const url = canonicalUrl(opts.path);
  const ogImage = opts.ogImage ?? DEFAULT_OG_IMAGE;
  const ogType = opts.ogType ?? 'website';
  const robotsMeta = opts.noindex ? '<meta name="robots" content="noindex, follow" />\n' : '';
  const mdLink = opts.mdHref
    ? `<link rel="alternate" type="text/markdown" href="${esc(canonicalUrl(opts.mdHref))}" />\n`
    : '';
  return `<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${SMART_APP_BANNER}
${robotsMeta}<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}" />
<link rel="canonical" href="${esc(url)}" />
${mdLink}<link rel="alternate" type="application/atom+xml" title="Pan Peryskop" href="${PUBLIC_BASE}/feed.xml" />
<link rel="icon" type="image/png" href="/icon.png" />
<meta name="theme-color" content="#ffffff" />
<meta property="og:type" content="${esc(ogType)}" />
<meta property="og:site_name" content="Pan Peryskop" />
<meta property="og:locale" content="${locale}" />
<meta property="og:title" content="${esc(opts.title)}" />
<meta property="og:description" content="${esc(opts.description)}" />
<meta property="og:url" content="${esc(url)}" />
<meta property="og:image" content="${esc(ogImage)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(opts.title)}" />
<meta name="twitter:description" content="${esc(opts.description)}" />
<meta name="twitter:image" content="${esc(ogImage)}" />
${collectJsonLdScripts(opts)}
<link rel="preload" href="/css/app.css" as="style" />
<link rel="preload" href="/css/seo.css" as="style" />
<link rel="preload" href="/assets/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />
<link rel="preload" href="/assets/fonts/instrument-serif.woff2" as="font" type="font/woff2" crossorigin />
${stylesheetLinks()}
<link rel="stylesheet" href="/css/seo.css" />
</head>`;
}

function renderSeoMain(opts: SeoPageOptions): string {
  const kickerHtml = opts.kicker ? `<p class="seo-kicker">${esc(opts.kicker)}</p>` : '';
  const statsHtml = opts.stats ? renderStatsStrip(opts.stats) : '';
  const bodyHtml = opts.bodyHtml ? `<section class="seo-section seo-prose">${opts.bodyHtml}</section>` : '';
  const faqHtml = opts.faq ? renderFaqSection(opts.faq) : '';
  return `<main class="seo-main" id="main">
    <div class="seo-shell">
      ${renderBreadcrumbs(opts.breadcrumbs)}
      <header class="seo-hero">
        ${kickerHtml}
        <h1>${esc(opts.h1)}</h1>
        ${renderAnswerBox(opts.answerBox, opts.updatedLabel, opts.mdHref)}
      </header>
      ${statsHtml}
      ${bodyHtml}
      ${renderTablesBlock(opts.tables)}
      ${renderCardSectionsBlock(opts.cardSections)}
      ${renderAppCtaCard(opts.cta)}
      ${faqHtml}
    </div>
  </main>`;
}

export function renderSeoPage(opts: SeoPageOptions): string {
  const lang = opts.lang ?? 'pl';
  return `<!doctype html>
<html lang="${esc(lang)}">
${renderSeoHead(opts, lang)}
<body>
<a class="sr-only" href="#main">${esc(opts.h1)}</a>
<div class="frame">
  ${siteOfficial(lang)}
  <div class="seo-top">
    ${siteNav(lang)}
  </div>
  ${renderSeoMain(opts)}
  ${siteFooter(lang)}
</div>
${renderMenuSheet(lang)}
<script defer src="/js/ui.js"></script>
</body>
</html>`;
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function renderMarkdownTable(table: { headers: string[]; rows: string[][] }): string {
  if (table.headers.length === 0 || table.rows.length === 0) return '';
  const head = `| ${table.headers.map(escapeMdCell).join(' | ')} |`;
  const sep = `| ${table.headers.map(() => '---').join(' | ')} |`;
  const body = table.rows.map((row) => `| ${row.map(escapeMdCell).join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}`;
}

function renderMarkdownSection(section: MarkdownSection): string {
  const blocks: string[] = [`## ${section.heading}`];
  if (section.body) blocks.push(section.body.trim());
  if (section.bullets && section.bullets.length > 0) {
    blocks.push(section.bullets.map((line) => `- ${line}`).join('\n'));
  }
  const renderedTable = section.table ? renderMarkdownTable(section.table) : '';
  if (renderedTable) blocks.push(renderedTable);
  return blocks.join('\n\n');
}

export function renderMarkdownDoc(opts: MarkdownDocOptions): string {
  const url = canonicalUrl(opts.canonicalPath);
  const storeUrl = appStoreCampaignUrl(opts.campaign);
  const parts = [
    `# ${opts.title}`,
    `> ${opts.summary.trim()}`,
    `Źródło: ${url}\nAktualizacja: ${opts.updatedAt}\nAplikacja iOS (darmowa, bez reklam): ${storeUrl}`,
    ...opts.sections.map(renderMarkdownSection),
  ];
  return `${parts.join('\n\n')}\n`;
}
