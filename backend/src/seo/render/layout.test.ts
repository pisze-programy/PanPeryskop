import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdownDoc, renderSeoPage } from './layout';
import { collectionPageSchema } from './schema';

test('renderSeoPage produces semantic GEO structure, CTA with QR, and escaped output', () => {
  const html = renderSeoPage({
    path: '/wakacje/egipt',
    title: 'Wakacje w Egipcie all inclusive — Pan Peryskop',
    description: 'Aktualne ceny wycieczek do Egiptu z 17 lotnisk.',
    kicker: 'Wakacje all inclusive',
    h1: 'Wakacje w Egipcie "2026" <top>',
    answerBox: 'Najtańsze tygodniowe wakacje all inclusive w Egipcie zaczynają się od 1 499 zł za osobę z wylotem z Polski.',
    updatedLabel: 'Aktualizacja: 10 grudnia 2026',
    mdHref: '/wakacje.md',
    breadcrumbs: [
      { label: 'Strona główna', href: '/' },
      { label: 'Wakacje', href: '/wakacje' },
      { label: 'Egipt' },
    ],
    stats: [
      { label: 'Najniższa cena', value: '1\u00a0499 zł', hint: '7 nocy AI' },
      { label: 'Lotniska wylotu', value: '17' },
    ],
    tables: [
      {
        caption: 'Najtańsze wyloty do Egiptu',
        columns: ['Lotnisko', { label: 'Cena od', align: 'right' }],
        rows: [
          [{ text: 'Warszawa', href: '/wakacje/z-warszawy' }, { text: '1\u00a0499 zł', badge: 'All Inclusive' }],
        ],
      },
    ],
    cardSections: [
      {
        heading: 'Inne kierunki',
        cards: [{ title: 'Turcja', href: '/wakacje/turcja', meta: 'od 1 690 zł', badge: 'Top' }],
      },
    ],
    faq: [{ q: 'Kiedy najtaniej do Egiptu?', a: 'Najniższe ceny wypadają poza feriami i szczytem wakacji.' }],
    cta: {
      campaign: 'seo_wakacje',
      heading: 'Porównaj oferty Egiptu w Pan Peryskop',
      body: 'Sprawdź ceny z wybranego lotniska i alerty spadków cen w darmowej aplikacji iOS.',
    },
    jsonLd: [
      collectionPageSchema({
        path: '/wakacje/egipt',
        name: 'Wakacje w Egipcie',
        description: 'Aktualne oferty wakacyjne.',
      }),
    ],
  });

  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('<link rel="canonical" href="https://panperyskop.app/wakacje/egipt" />'));
  assert.ok(html.includes('<link rel="stylesheet" href="/css/seo.css" />'));
  assert.ok(html.includes('<meta name="apple-itunes-app" content="app-id=6803138750" />'));
  assert.ok(html.includes('<link rel="alternate" type="text/markdown" href="https://panperyskop.app/wakacje.md" />'));
  assert.ok(html.includes('&quot;2026&quot; &lt;top&gt;'));
  assert.ok(html.includes('class="seo-answer"'));
  assert.ok(html.includes('class="seo-stats"'));
  assert.ok(html.includes('class="seo-table"'));
  assert.ok(html.includes('class="seo-cards"'));
  assert.ok(html.includes('class="seo-cta-qr-svg"'));
  assert.ok(html.includes('https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&amp;mt=8'));
  assert.ok(html.includes('"@type":"Organization"'));
  assert.ok(html.includes('"@type":"BreadcrumbList"'));
  assert.ok(html.includes('"@type":"FAQPage"'));
  assert.ok(html.includes('"@type":"CollectionPage"'));
  assert.ok(html.includes('id="menu-sheet"'));
  assert.ok(!html.includes('noindex'));
});

test('renderSeoPage emits noindex meta when requested and renders Markdown companion docs cleanly', () => {
  const noindexHtml = renderSeoPage({
    path: '/wakacje/filtr',
    title: 'Filtr',
    description: 'Opis',
    h1: 'Filtr',
    answerBox: 'Krótka odpowiedź.',
    breadcrumbs: [{ label: 'Start', href: '/' }, { label: 'Filtr' }],
    cta: { campaign: 'seo_test', heading: 'Pobierz', body: 'Opis' },
    noindex: true,
  });
  assert.ok(noindexHtml.includes('<meta name="robots" content="noindex, follow" />'));

  const md = renderMarkdownDoc({
    title: 'Wakacje all inclusive — Pan Peryskop',
    canonicalPath: '/wakacje',
    updatedAt: '2026-12-10',
    summary: 'Zestawienie aktualnych ofert wakacyjnych z 17 lotnisk.',
    campaign: 'seo_wakacje_md',
    sections: [
      {
        heading: 'Najpopularniejsze kierunki',
        bullets: ['Egipt od 1 499 zł', 'Turcja od 1 690 zł'],
        table: {
          headers: ['Kraj', 'Cena od'],
          rows: [['Egipt', '1 499 zł']],
        },
      },
    ],
  });
  assert.ok(md.startsWith('# Wakacje all inclusive — Pan Peryskop'));
  assert.ok(md.includes('Źródło: https://panperyskop.app/wakacje'));
  assert.ok(md.includes('| Kraj | Cena od |'));
  assert.ok(md.includes('ct=seo_wakacje_md&mt=8'));
});
