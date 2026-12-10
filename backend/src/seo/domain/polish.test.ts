import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256Short } from '../infra/hash';
import { esc, escXml } from '../render/escape';
import { appStoreCampaignUrl, canonicalPath, canonicalUrl } from './paths';
import {
  formatPlDate,
  formatPlDateShort,
  formatPlMonth,
  formatPlMonthLocative,
  formatPln,
  formatPlNumber,
  slugifyPl,
} from './polish';

test('esc and escXml escape reserved characters cleanly', () => {
  assert.equal(esc('<a href="x">&\'y\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;y&#39;&lt;/a&gt;');
  assert.equal(escXml("<x>'&\"</x>"), '&lt;x&gt;&apos;&amp;&quot;&lt;/x&gt;');
});

test('canonicalPath and canonicalUrl enforce trailing-slash-free non-root paths', () => {
  assert.equal(canonicalPath('/'), '/');
  assert.equal(canonicalPath(''), '/');
  assert.equal(canonicalPath('wakacje/'), '/wakacje');
  assert.equal(canonicalPath('/wakacje/egipt///'), '/wakacje/egipt');
  assert.equal(canonicalUrl('/'), 'https://panperyskop.app/');
  assert.equal(canonicalUrl('/wakacje/egipt/'), 'https://panperyskop.app/wakacje/egipt');
});

test('Polish number, currency, date, and month formatters are deterministic', () => {
  assert.equal(formatPlNumber(1234567), '1\u00a0234\u00a0567');
  assert.equal(formatPln(2499.4), '2\u00a0499\u00a0zł');
  assert.equal(formatPlDate('2026-12-05'), '5 grudnia 2026');
  assert.equal(formatPlDate(Date.UTC(2026, 4, 1)), '1 maja 2026');
  assert.equal(formatPlDateShort('2026-10-18'), '18 paź 2026');
  assert.equal(formatPlMonth('2026-06'), 'czerwiec 2026');
  assert.equal(formatPlMonth(11), 'listopad');
  assert.equal(formatPlMonthLocative(6), 'czerwcu');
});

test('slugifyPl transliterates Polish diacritics cleanly', () => {
  assert.equal(slugifyPl('Łódź — Żółta Gęślą Jaźń 2026!'), 'lodz-zolta-gesla-jazn-2026');
  assert.equal(slugifyPl('Gdańsk / Świnoujście'), 'gdansk-swinoujscie');
});

test('sha256Short and appStoreCampaignUrl produce stable deterministic output', () => {
  assert.equal(sha256Short('panperyskop'), sha256Short('panperyskop'));
  assert.equal(sha256Short('panperyskop', 12).length, 12);
  assert.equal(
    appStoreCampaignUrl('seo_wakacje'),
    'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8',
  );
  assert.equal(
    appStoreCampaignUrl('seo wakacje!'),
    'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje_&mt=8',
  );
});
