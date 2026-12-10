import { APP_STORE_ID, APP_STORE_URL, CONTACT_EMAIL, FLIGHT_AIRPORT_LINKS, type FlightAirportLink } from '../config/seo';
import { PUBLIC_BASE } from './webpage';
import texts from './data/site-texts.json';

export type SiteLang = 'pl' | 'en';
export type { FlightAirportLink };
export { FLIGHT_AIRPORT_LINKS };

export const SITE_LANGS: SiteLang[] = ['pl', 'en'];

interface FaqItem {
  q: string;
  a: string;
}

interface FootLink {
  label: string;
  href: string;
}

export interface SiteText {
  lang: string;
  locale: string;
  path: string;
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
  schemaDescription: string;
  appFeatures: string[];
  official: string;
  download: string;
  menu: string;
  close: string;
  languageLabel: string;
  navLabel: string;
  heroTitle: string;
  heroLead: string;
  heroAlt: string;
  faqTitle: string;
  faq: FaqItem[];
  statement: string;
  statementMarkLogo: string;
  statementMarkBall: string;
  statementMarkRun: string;
  plansCta: string;
  mosaicMap: string;
  mosaicEvents: string;
  mosaicFlight: string;
  mosaicStay: string;
  mosaicPriceLabel: string;
  mosaicCta: string;
  aboutLabel: string;
  aboutMark: string;
  howTitle: string;
  upcomingLabel: string;
  upcomingTitle: string;
  examples: string[];
  cardCity: string;
  cardConcert: string;
  cardMatch: string;
  cardRace: string;
  plans: { year: string; body: string; done?: boolean }[];
  slides: { label: string; author: string; photoUrl: string }[];
  prev: string;
  next: string;
  pause: string;
  play: string;
  footApp: string;
  footStore: string;
  footLinks: FootLink[];
  guideLinks: FootLink[];
  legalLinks: FootLink[];
  footGuidesLabel: string;
  footAirportsLabel: string;
  footRights: string;
  footAi: string;
  footSitemap: string;
}

const TEXTS = texts as Record<SiteLang, SiteText>;
const DEFAULT_CAMPAIGN = 'web_site';
export const SMART_APP_BANNER = `<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}" />`;
const STORE_BADGE = '/assets/app-store-badge.svg';
const APP_SCREENSHOTS = [
  '/assets/app-events-map.webp',
  '/assets/app-europe-map.webp',
  '/assets/app-city.webp',
  '/assets/app-match.webp',
  '/assets/app-race.webp',
] as const;

// Lazy so this module can be imported by webpage without a top-level cycle.
function ogImage(): string {
  return `${PUBLIC_BASE}/assets/og-image.png`;
}

const APPLE_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/></svg>';

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}

export function siteText(lang: SiteLang): SiteText {
  return TEXTS[lang];
}

export const SITE_MODULES = ['app'];

export function stylesheetLinks(): string {
  return SITE_MODULES.map((name) => `<link rel="stylesheet" href="/css/${name}.css" />`).join('\n');
}

function isAttributionKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('utm_') || lower === 'fbclid';
}

function appendAttributionParam(params: URLSearchParams, key: string, value: string | undefined): void {
  if (!value || !isAttributionKey(key)) return;
  params.set(key, value.slice(0, 128));
}

export function extractAttributionQuery(query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    appendAttributionParam(params, key, value);
  }
  return params.toString();
}

function campaignToken(attributionQuery: string): string {
  if (!attributionQuery) return DEFAULT_CAMPAIGN;
  const raw = new URLSearchParams(attributionQuery).get('utm_campaign') ?? '';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  return cleaned || DEFAULT_CAMPAIGN;
}

export function appStoreHref(attributionQuery = ''): string {
  const params = new URLSearchParams({ ct: campaignToken(attributionQuery), mt: '8' });
  return `${APP_STORE_URL}?${params.toString()}`;
}

function withQuery(path: string, query: string): string {
  return query ? `${path}?${query}` : path;
}

function langSwitch(lang: SiteLang, attributionQuery = ''): string {
  return SITE_LANGS
    .map((code) => `<a href="${escapeHtml(withQuery(siteText(code).path, attributionQuery))}" data-lang="${code}"${code === lang ? ' aria-current="page"' : ''}>${code.toUpperCase()}</a>`)
    .join('<span> / </span>');
}

function renderAnchorList(links: readonly FootLink[], separator = '\n        '): string {
  return links.map((link) => `<a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`).join(separator);
}

function renderAirportLinks(): string {
  return FLIGHT_AIRPORT_LINKS
    .map((airport) => `<a href="/${escapeHtml(airport.slug)}">${escapeHtml(airport.name)}</a>`)
    .join('\n      ');
}

function renderLegalMetaLinks(t: SiteText): string {
  const legal = t.legalLinks
    .map((link) => `<a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`)
    .join(' · ');
  return `<a href="/sitemap.xml">${escapeHtml(t.footSitemap)}</a> · <a href="/llms.txt">${escapeHtml(t.footAi)}</a> · ${legal}`;
}

function renderStrong(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function renderLeadLines(text: string): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean)
    .map((line) => `<span class="lead-line">${renderStrong(line)}</span>`)
    .join(' ');
}

function renderStatementWord(word: string, index: number, t: SiteText): string {
  const html = escapeHtml(word)
    .replace('{mark}', `<span class="mark mark--logo"><img src="${escapeHtml(t.statementMarkLogo)}" alt="" /></span>`)
    .replace('{ball}', `<span class="mark mark--ball"><img src="${escapeHtml(t.statementMarkBall)}" alt="" /></span>`)
    .replace('{run}', `<span class="mark mark--run"><img src="${escapeHtml(t.statementMarkRun)}" alt="" /></span>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return `<span class="word" style="--i:${index}">${html}</span>`;
}

function renderStatement(t: SiteText): string {
  return t.statement
    .split(' ')
    .filter(Boolean)
    .map((word, index) => renderStatementWord(word, index, t))
    .join(' ');
}

function renderPlanBody(item: { body: string; done?: boolean }): string {
  return item.done ? `<s>${renderStrong(item.body)}</s>` : renderStrong(item.body);
}

function renderPlansList(t: SiteText): string {
  return t.plans
    .map((item, index) => `          <li class="reveal" style="--i:${index}">
            <span class="plans-year">${escapeHtml(item.year)}</span>
            <p>${renderPlanBody(item)}</p>
          </li>`)
    .join('\n');
}

function renderFaqList(t: SiteText): string {
  return t.faq
    .map((item) => `        <details>
          <summary>${escapeHtml(item.q)}</summary>
          <div class="a-body">${escapeHtml(item.a)}</div>
        </details>`)
    .join('\n');
}

function renderSlideCredit(slide: { author: string; photoUrl: string }): string {
  if (!slide.author) return '';
  return `<a class="slide-credit" href="${escapeHtml(slide.photoUrl)}" target="_blank" rel="noopener nofollow">Photo by ${escapeHtml(slide.author)} via Unsplash</a>`;
}

function organizationNode(orgId: string): Record<string, unknown> {
  return {
    '@type': 'Organization',
    '@id': orgId,
    name: 'Pan Peryskop',
    url: `${PUBLIC_BASE}/`,
    logo: { '@type': 'ImageObject', url: `${PUBLIC_BASE}/assets/logo.png` },
    email: CONTACT_EMAIL,
    sameAs: [APP_STORE_URL],
  };
}

function mobileAppNode(t: SiteText, url: string, orgId: string): Record<string, unknown> {
  return {
    '@type': 'MobileApplication',
    '@id': `${url}#app`,
    name: 'Pan Peryskop',
    applicationCategory: 'TravelApplication',
    operatingSystem: 'iOS 18.0+',
    inLanguage: t.lang,
    url: APP_STORE_URL,
    downloadUrl: APP_STORE_URL,
    publisher: { '@id': orgId },
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'PLN' },
    featureList: t.appFeatures,
    screenshot: APP_SCREENSHOTS.map((path) => `${PUBLIC_BASE}${path}`),
    description: t.schemaDescription,
  };
}

function faqSchemaNode(t: SiteText): Record<string, unknown> {
  return {
    '@type': 'FAQPage',
    mainEntity: t.faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}

function buildSiteSchema(t: SiteText, url: string): string {
  const orgId = `${PUBLIC_BASE}/#organization`;
  const webSite = {
    '@type': 'WebSite',
    '@id': `${url}#website`,
    url,
    name: 'Pan Peryskop',
    inLanguage: t.lang,
    publisher: { '@id': orgId },
  };
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [organizationNode(orgId), webSite, mobileAppNode(t, url, orgId), faqSchemaNode(t)],
  };
  return JSON.stringify(graph, null, 2).replace(/</g, '\\u003c');
}

function renderHreflangLinks(): string {
  const alternates = SITE_LANGS.map(
    (code) => `<link rel="alternate" hreflang="${escapeHtml(code)}" href="${escapeHtml(`${PUBLIC_BASE}${siteText(code).path}`)}" />`,
  );
  alternates.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(`${PUBLIC_BASE}/`)}" />`);
  return alternates.join('\n');
}

export function siteOfficial(lang: SiteLang): string {
  return `<p class="official">${escapeHtml(siteText(lang).official)}</p>`;
}

export function siteNav(lang: SiteLang): string {
  const t = siteText(lang);
  const navLinks = renderAnchorList([...t.footLinks, ...t.guideLinks], '\n        ');
  return `<header class="nav" id="nav">
      <a class="brand" href="/">
        <img src="/icon.png" alt="" width="26" height="26" />
        <span>Pan Peryskop</span>
      </a>
      <nav class="nav-links" aria-label="${escapeHtml(t.navLabel)}">
        ${navLinks}
      </nav>
      <button class="btn btn-primary menu-trigger" id="menu-open" aria-haspopup="dialog" aria-expanded="false">${escapeHtml(t.menu)}</button>
    </header>`;
}

export function siteFooter(lang: SiteLang, attributionQuery = ''): string {
  const t = siteText(lang);
  const storeHref = appStoreHref(attributionQuery);
  return `<footer class="foot">
    <nav class="foot-links">
        ${renderAnchorList(t.footLinks)}
    </nav>
    <p class="label" style="margin-top:48px;text-align:center">${escapeHtml(t.footGuidesLabel)}</p>
    <nav class="foot-airports" aria-label="${escapeHtml(t.footGuidesLabel)}">
      ${renderAnchorList(t.guideLinks, '\n      ')}
    </nav>
    <p class="label" style="margin-top:32px;text-align:center">${escapeHtml(t.footAirportsLabel)}</p>
    <div class="foot-airports">
      ${renderAirportLinks()}
    </div>
    <p class="foot-wordmark">Pan Peryskop</p>
    <div class="marks-pair">
      <span class="laurel is-mirror" aria-hidden="true"></span>
      <p>${escapeHtml(t.aboutMark)}</p>
      <span class="laurel" aria-hidden="true"></span>
    </div>
    <div class="foot-marks">
      <span><img src="/icon.png" alt="" width="26" height="26" /> ${escapeHtml(t.footApp)}</span>
      <a href="${escapeHtml(storeHref)}" rel="noopener">${APPLE_ICON} ${escapeHtml(t.footStore)}</a>
    </div>
    <div class="foot-meta">
      <span>${escapeHtml(t.footRights)}</span>
      <span>${renderLegalMetaLinks(t)}</span>
      <span class="lang" aria-label="${escapeHtml(t.languageLabel)}">${langSwitch(lang, attributionQuery)}</span>
    </div>
  </footer>`;
}

const HERO_SLIDE_ASSETS = [
  { src: '/assets/slide-city.webp', lazy: false },
  { src: '/assets/slide-concert.webp', lazy: true },
  { src: '/assets/slide-match.webp', lazy: true },
  { src: '/assets/slide-race.webp', lazy: true },
] as const;

function renderSiteHead(t: SiteText, url: string): string {
  const ogImg = ogImage();
  return `<head>
<meta charset="utf-8" />
<meta name="msvalidate.01" content="B960379F0FB764066126C93E7C5D4086" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${SMART_APP_BANNER}
<title>${escapeHtml(t.title)}</title>
<meta name="description" content="${escapeHtml(t.description)}" />
<link rel="canonical" href="${escapeHtml(url)}" />
${renderHreflangLinks()}
<link rel="icon" type="image/png" href="/icon.png" />
<meta name="theme-color" content="#ffffff" />
<meta property="og:type" content="website" />
<meta property="og:locale" content="${escapeHtml(t.locale)}" />
<meta property="og:title" content="${escapeHtml(t.ogTitle)}" />
<meta property="og:description" content="${escapeHtml(t.ogDescription)}" />
<meta property="og:url" content="${escapeHtml(url)}" />
<meta property="og:image" content="${escapeHtml(ogImg)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(t.ogTitle)}" />
<meta name="twitter:description" content="${escapeHtml(t.ogDescription)}" />
<meta name="twitter:image" content="${escapeHtml(ogImg)}" />
<script type="application/ld+json">
${buildSiteSchema(t, url)}
</script>
<link rel="preload" href="/css/app.css" as="style" />
<link rel="preload" href="/assets/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />
<link rel="preload" href="/assets/fonts/instrument-serif.woff2" as="font" type="font/woff2" crossorigin />
${stylesheetLinks()}
</head>`;
}

function renderHeroSlides(t: SiteText): string {
  return HERO_SLIDE_ASSETS.map((asset, index) => {
    const slide = t.slides[index];
    const lazyAttr = asset.lazy ? ' loading="lazy"' : '';
    return `          <div class="hero-slide">
            <img draggable="false" src="${asset.src}" alt="${escapeHtml(slide.label)}" width="1600" height="400"${lazyAttr} decoding="async" />
            ${renderSlideCredit(slide)}
          </div>`;
  }).join('\n');
}

function renderHeroSection(lang: SiteLang, t: SiteText, storeHref: string): string {
  return `<section class="hero" id="hero">
      ${siteNav(lang)}
      <div class="hero-inner">
        <h1>${escapeHtml(t.heroTitle)}</h1>
        <p class="lead">${renderLeadLines(t.heroLead)}</p>
        <a class="store-badge" href="${escapeHtml(storeHref)}" rel="noopener"><img src="${STORE_BADGE}" alt="${escapeHtml(t.download)}" width="120" height="40" /></a>
      </div>
      <div class="hero-media" id="hero-media" data-examples='${escapeHtml(JSON.stringify(t.examples))}'>
        <form class="hero-control" aria-label="${escapeHtml(t.heroLead)}">
          <span class="example" id="example" aria-live="polite">${escapeHtml(t.examples[0])}</span>
        </form>
        <div class="hero-track" id="hero-track">
${renderHeroSlides(t)}
        </div>
      </div>
      <div class="slider-controls">
        <button type="button" class="ctrl" data-slide-prev aria-label="${escapeHtml(t.prev)}">‹</button>
        <button type="button" class="ctrl" data-slide-pause data-label-play="${escapeHtml(t.play)}" data-label-pause="${escapeHtml(t.pause)}" aria-label="${escapeHtml(t.pause)}">II</button>
        <button type="button" class="ctrl" data-slide-next aria-label="${escapeHtml(t.next)}">›</button>
      </div>
    </section>`;
}

function renderMainSections(lang: SiteLang, t: SiteText, storeHref: string): string {
  return `<main id="main">
    ${renderHeroSection(lang, t, storeHref)}

    <section class="about" id="about">
      <span class="label">${escapeHtml(t.aboutLabel)}</span>
      <p class="statement">${renderStatement(t)}</p>
    </section>

    <section class="upcoming" id="plans" aria-labelledby="plans-heading">
      <div class="upcoming-inner">
        <div class="upcoming-head">
          <p class="label">${escapeHtml(t.upcomingLabel)}</p>
          <h2 id="plans-heading">${escapeHtml(t.upcomingTitle)}</h2>
          <a class="store-badge" href="${escapeHtml(storeHref)}" rel="noopener"><img src="${STORE_BADGE}" alt="${escapeHtml(t.download)}" width="120" height="40" /></a>
        </div>
        <ul class="plans-list">
${renderPlansList(t)}
        </ul>
      </div>
    </section>

    <section class="faq" id="faq">
      <h2>${escapeHtml(t.faqTitle)}</h2>
${renderFaqList(t)}
    </section>
  </main>`;
}

export function renderMenuSheet(lang: SiteLang, attributionQuery = ''): string {
  const t = siteText(lang);
  const sheetLinks = [...t.footLinks, ...t.guideLinks, ...t.legalLinks]
    .map((link) => `<a class="sheet-link" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`)
    .join('\n      ');
  return `<div class="sheet" id="menu-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(t.menu)}" hidden>
  <div class="sheet-top">
    <span class="brand">Pan Peryskop</span>
    <button class="btn btn-quiet" id="menu-close">${escapeHtml(t.close)}</button>
  </div>
  ${sheetLinks}
  <div class="lang" aria-label="${escapeHtml(t.languageLabel)}" style="margin-top:26px">${langSwitch(lang, attributionQuery)}</div>
</div>`;
}

export function renderSite(lang: SiteLang, attributionQuery = ''): string {
  const t = siteText(lang);
  const storeHref = appStoreHref(attributionQuery);
  const url = `${PUBLIC_BASE}${t.path === '/' ? '/' : t.path}`;
  return `<!doctype html>
<html lang="${escapeHtml(t.lang)}">
${renderSiteHead(t, url)}
<body>
<a class="sr-only" href="#main">${escapeHtml(t.heroTitle)}</a>

<div class="splash" aria-hidden="true">
  <img class="splash-logo" src="/icon.png" alt="" width="220" height="220" />
</div>

<div class="frame page">
  ${siteOfficial(lang)}

  ${renderMainSections(lang, t, storeHref)}

  ${siteFooter(lang, attributionQuery)}
</div>

${renderMenuSheet(lang, attributionQuery)}

<script defer src="/js/ui.js"></script>
</body>
</html>`;
}
