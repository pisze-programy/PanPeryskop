import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import {
  FLIGHT_AIRPORT_LINKS,
  SITE_LANGS,
  extractAttributionQuery,
  renderSite,
  siteFooter,
  siteNav,
  siteText,
  type SiteLang,
} from '../src/travel/sitePage';
import { ORIGIN_AIRPORTS } from '../src/travel/catalogue';
import { ORIGIN_PAGES } from '../src/travel/webpage';

const SEO_HUB_PATHS = [
  '/wakacje',
  '/tanie-loty',
  '/city-break',
  '/wydarzenia',
  '/biegi-w-europie',
  '/mecze-wyjazdowe',
  '/restauracje-michelin',
];

function extractJsonLdGraph(html: string): Array<Record<string, unknown>> {
  const match = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(match, 'JSON-LD script tag is missing');
  const parsed = JSON.parse(match[1].replace(/\\u003c/g, '<')) as { '@graph': Array<Record<string, unknown>> };
  return parsed['@graph'];
}

interface FakeLink {
  href: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

function makeFakeLink(initialHref: string): FakeLink {
  const link: FakeLink = {
    href: initialHref,
    getAttribute: (name: string) => (name === 'href' ? link.href : null),
    setAttribute: (name: string, value: string) => {
      if (name === 'href') link.href = value;
    },
  };
  return link;
}

function runUiAttribution(search: string, langLinks: FakeLink[], storeLinks: FakeLink[]): void {
  const uiPath = join(import.meta.dirname, '..', '..', 'site', 'js', 'ui.js');
  const source = readFileSync(uiPath, 'utf8');
  const listeners: Record<string, Array<() => void>> = {};
  const documentMock = {
    readyState: 'loading',
    hidden: false,
    documentElement: { classList: { add: () => {} } },
    body: { style: {} },
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll: (selector: string) => {
      if (selector === 'a[data-lang]') return langLinks;
      if (selector === 'a[href*="apps.apple.com"]') return storeLinks;
      return [];
    },
    addEventListener: (event: string, fn: () => void) => {
      listeners[event] = listeners[event] ?? [];
      listeners[event].push(fn);
    },
  };
  const windowMock = {
    location: { origin: 'https://panperyskop.app', search },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: () => {},
    setTimeout: () => 0,
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
    scrollY: 0,
    innerHeight: 900,
  };
  const sandbox = {
    window: windowMock,
    document: documentMock,
    URL,
    URLSearchParams,
  };
  vm.runInNewContext(source, sandbox);
  for (const fn of listeners['DOMContentLoaded'] ?? []) fn();
}

test('both languages come from one texts file', () => {
  const keys = (lang: SiteLang) => Object.keys(siteText(lang)).sort();
  assert.deepEqual(keys('pl'), keys('en'), 'a key missing in one language renders as undefined');
});

test('a rendered page carries no undefined', () => {
  for (const lang of SITE_LANGS) {
    const html = renderSite(lang);
    assert.doesNotMatch(html, /undefined/, `${lang} leaks a value the texts file does not have`);
    assert.ok(html.includes(`<html lang="${lang}">`));
    assert.ok(html.includes('rel="canonical"'));
    assert.ok(html.includes('hreflang="pl"'));
    assert.ok(html.includes('hreflang="en"'));
    assert.ok(html.includes('hreflang="x-default" href="https://panperyskop.app/"'));
    assert.ok(html.includes('name="twitter:title"'));
    assert.ok(html.includes('name="twitter:description"'));
    assert.ok(html.includes('name="twitter:image"'));
    assert.doesNotMatch(html, /plus\.unsplash\.com/);
  }
});

test('the language switcher marks the page it is on', () => {
  assert.match(renderSite('pl'), /href="\/" data-lang="pl" aria-current="page"/);
  assert.match(renderSite('en'), /href="\/en" data-lang="en" aria-current="page"/);
});

test('Smart App Banner and App Store campaign attribution params are rendered', () => {
  const html = renderSite('pl');
  assert.ok(html.includes('<meta name="apple-itunes-app" content="app-id=6803138750" />'));
  assert.ok(html.includes('https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=web_site&amp;mt=8'));
});

test('utm and fbclid query parameters survive language switching and set campaign token', () => {
  const query = extractAttributionQuery({ utm_source: 'meta', utm_campaign: 'spring-2026', fbclid: 'abc123', noise: 'drop' });
  assert.equal(query, 'utm_source=meta&utm_campaign=spring-2026&fbclid=abc123');
  const html = renderSite('pl', query);
  assert.ok(html.includes('href="/en?utm_source=meta&amp;utm_campaign=spring-2026&amp;fbclid=abc123" data-lang="en"'));
  assert.ok(html.includes('https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=spring-2026&amp;mt=8'));
});

function assertOriginInHtml(html: string, origin: { slug: string; name: string }, langLabel: string): void {
  assert.ok(html.includes(`href="/${origin.slug}"`), `${origin.slug} is missing in ${langLabel}`);
  assert.ok(html.includes(`>${origin.name}</a>`), `${origin.name} label is missing in ${langLabel}`);
}

function assertHubLinksPresent(lang: SiteLang): void {
  const nav = siteNav(lang);
  const footer = siteFooter(lang);
  for (const hub of SEO_HUB_PATHS) {
    assert.ok(nav.includes(`href="${hub}"`), `${hub} missing from ${lang} nav`);
    assert.ok(footer.includes(`href="${hub}"`), `${hub} missing from ${lang} footer`);
  }
}

function assertLegalPageSeo(siteDir: string, file: string): void {
  const html = readFileSync(join(siteDir, file), 'utf8');
  assert.ok(html.includes('<meta name="apple-itunes-app" content="app-id=6803138750" />'), `${file}: banner missing`);
  assert.ok(html.includes('?ct=web_site&amp;mt=8'), `${file}: App Store ct param missing`);
  assert.ok(html.includes('property="og:image" content="https://panperyskop.app/assets/og-image.png"'), `${file}: og:image missing`);
  assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), `${file}: twitter:card missing`);
  assert.ok(html.includes('rel="canonical"'), `${file}: canonical missing`);
  assert.ok(html.includes('<script defer src="/js/ui.js"></script>'), `${file}: ui.js missing`);
  for (const hub of ['/wakacje', '/tanie-loty', '/city-break', '/wydarzenia']) {
    assert.ok(html.includes(`href="${hub}"`), `${file}: hub link ${hub} missing`);
  }
  const graph = extractJsonLdGraph(html);
  assert.ok(graph.some((node) => node['@type'] === 'WebPage'), `${file}: WebPage schema missing`);
  assert.ok(graph.some((node) => node['@type'] === 'BreadcrumbList'), `${file}: BreadcrumbList schema missing`);
}

test('the airport links cover all 14 Polish flight airports and legacy origin data', () => {
  assert.equal(FLIGHT_AIRPORT_LINKS.length, 14);
  assert.deepEqual(
    FLIGHT_AIRPORT_LINKS.map((airport) => airport.iata).sort(),
    [...ORIGIN_AIRPORTS].sort(),
  );
  const pl = renderSite('pl');
  const en = renderSite('en');
  for (const origin of ORIGIN_PAGES) {
    assertOriginInHtml(pl, origin, 'PL');
    assertOriginInHtml(en, origin, 'EN');
  }
  for (const airport of FLIGHT_AIRPORT_LINKS) {
    assertOriginInHtml(pl, airport, 'PL');
    assertOriginInHtml(en, airport, 'EN');
  }
});

test('navigation and footer link to all SEO hubs', () => {
  for (const lang of SITE_LANGS) assertHubLinksPresent(lang);
});

test('homepage JSON-LD includes Organization, MobileApplication, WebSite, and FAQPage', () => {
  for (const lang of SITE_LANGS) {
    const graph = extractJsonLdGraph(renderSite(lang));
    const org = graph.find((node) => node['@type'] === 'Organization');
    const app = graph.find((node) => node['@type'] === 'MobileApplication');
    const site = graph.find((node) => node['@type'] === 'WebSite');
    const faq = graph.find((node) => node['@type'] === 'FAQPage');

    assert.ok(org, `${lang}: Organization missing`);
    assert.equal(org['@id'], 'https://panperyskop.app/#organization');
    assert.equal(org.email, 'kontakt@panperyskop.app');
    assert.deepEqual(org.sameAs, ['https://apps.apple.com/pl/app/pan-peryskop/id6803138750']);

    assert.ok(app, `${lang}: MobileApplication missing`);
    assert.equal(app.applicationCategory, 'TravelApplication');
    assert.equal(app.operatingSystem, 'iOS 18.0+');
    assert.equal(app.downloadUrl, 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750');
    assert.ok(Array.isArray(app.featureList) && app.featureList.length >= 5);
    assert.ok(Array.isArray(app.screenshot) && app.screenshot.length >= 4);

    assert.ok(site, `${lang}: WebSite missing`);
    assert.ok(faq, `${lang}: FAQPage missing`);
  }
});

test('homepage copy reflects current Wakacje, 13 cities, 14 airports, and 322 city-break counts', () => {
  const pl = renderSite('pl');
  assert.ok(pl.includes('13 miastach Polski'));
  assert.ok(pl.includes('14 lotnisk'));
  assert.ok(pl.includes('17 lotnisk'));
  assert.ok(pl.includes('322 miast'));
  assert.ok(pl.includes('49 restauracji'));
  assert.doesNotMatch(pl, /11 miast|12 lotnisk|304 kierunk/);
});

test('the schema repeats every visible question', () => {
  const html = renderSite('pl');
  for (const item of siteText('pl').faq) {
    assert.ok(html.includes(item.q), `${item.q} is in the FAQ but not in the schema`);
  }
});

test('a quote and a bracket in a text value are escaped', () => {
  const text = siteText('pl');
  const originalTitle = text.heroTitle;
  const originalSchema = text.schemaDescription;
  text.heroTitle = 'Cześć "Polsko" <b>';
  text.schemaDescription = 'Koniec </script><script>alert(1)</script>';
  try {
    const html = renderSite('pl');
    assert.ok(html.includes('&quot;Polsko&quot; &lt;b&gt;'), 'the quote and the bracket are escaped');
    assert.ok(!html.includes('<b>'), 'the value cannot open a tag');
    assert.ok(html.includes('\\u003c/script>'), 'the schema escapes the bracket');
    assert.ok(!html.includes('</script><script>alert(1)'), 'the schema cannot close its own script');
  } finally {
    text.heroTitle = originalTitle;
    text.schemaDescription = originalSchema;
  }
});

test('completed roadmap plans render with strikethrough', () => {
  assert.ok(renderSite('pl').includes('<p><s><strong>Wakacje</strong> — wycieczki all inclusive</s></p>'));
  assert.ok(renderSite('en').includes('<p><s><strong>Holidays</strong> — all inclusive trips</s></p>'));
  assert.ok(!renderSite('pl').includes('<s><strong>AI</strong>'));
});

test('ui.js maps utm_campaign and ct query params to App Store links on DOMContentLoaded', () => {
  const langEn = makeFakeLink('/en');
  const storeBadge = makeFakeLink('https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=web_site&mt=8');
  runUiAttribution('?utm_source=meta&utm_campaign=wakacje%202026!&fbclid=fb999&ignored=1', [langEn], [storeBadge]);
  assert.equal(langEn.href, '/en?utm_source=meta&utm_campaign=wakacje+2026%21&fbclid=fb999');
  assert.equal(storeBadge.href, 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=wakacje_2026_&mt=8');

  const seoLink = makeFakeLink('https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8');
  runUiAttribution('', [], [seoLink]);
  assert.equal(seoLink.href, 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8');

  const bareStoreLink = makeFakeLink('https://apps.apple.com/pl/app/pan-peryskop/id6803138750');
  runUiAttribution('?ct=direct_qr', [], [bareStoreLink]);
  assert.equal(bareStoreLink.href, 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=direct_qr&mt=8');
});

test('static legal and support pages include SEO metadata, hub links, JSON-LD, and accurate privacy copy', () => {
  const siteDir = join(import.meta.dirname, '..', '..', 'site');
  for (const file of ['privacy.html', 'terms.html', 'support.html']) {
    assertLegalPageSeo(siteDir, file);
  }

  const privacy = readFileSync(join(siteDir, 'privacy.html'), 'utf8');
  assert.doesNotMatch(privacy, /baza danych D1 i magazyn obiektowy R2/);
  assert.ok(privacy.includes('Gdy magazyn obiektowy R2 jest'));
});
