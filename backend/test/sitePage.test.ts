import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_LANGS, extractAttributionQuery, renderSite, siteText, type SiteLang } from '../src/travel/sitePage';
import { ORIGIN_PAGES } from '../src/travel/webpage';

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
    assert.ok(html.includes('"@type": "FAQPage"'));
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

test('the airport links come from the origin data', () => {
  const pl = renderSite('pl');
  const en = renderSite('en');
  for (const origin of ORIGIN_PAGES) {
    assert.ok(pl.includes(`href="/${origin.slug}"`), `${origin.slug} is missing`);
    assert.ok(pl.includes(`>${origin.name}</a>`), `the Polish label is missing for ${origin.slug}`);
    assert.ok(en.includes(`>${origin.name}</a>`), `the English label is missing for ${origin.slug}`);
  }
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
