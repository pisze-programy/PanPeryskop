import { CONFIG } from '../src/config/index';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupe, buildDescription, todayWarsaw, tomorrowWarsaw, warsawMidnightMs, toWarsawIso } from '../src/seed';
import { ProviderId } from '../src/seed/core/types';

function cand(over: Partial<{ source: ProviderId; externalId: string; title: string; startMs: number; venue: string; address: string; city: string; link: string; lat: number; lng: number; tags: string[] }>) {
  const externalId = over.externalId ?? 'x-1';
  return {
    source: over.source ?? ProviderId.GOING,
    externalId,
    title: over.title ?? 'Event',
    startMs: over.startMs ?? 1_782_765_000_000, // 2026-08-14T18:30:00Z
    lat: over.lat ?? 52.2, lng: over.lng ?? 21.0,
    city: over.city ?? 'Warszawa',
    venue: over.venue ?? 'Venue',
    address: over.address ?? 'ul. Testowa 1, 00-001',
    link: over.link ?? `https://example.com/${externalId}`,
    mediaUrl: 'https://example.com/media.webp',
    thumbUrl: 'https://example.com/media_m.webp',
    ...(over.tags !== undefined ? { tags: over.tags } : {}),
  };
}

test('dedupe: same hour+venue -> going wins over kupbilecik', () => {
  const kup = cand({ source: ProviderId.KUPBILECIK, externalId: 'kup-1', title: 'Koncert' });
  const going = cand({ source: ProviderId.GOING, externalId: 'going-1', title: 'Koncert' });
  const out = dedupe([kup, going]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'going-1');
});

test('dedupe: canonical source wins regardless of input order', () => {
  const mk = (source: ProviderId, ext: string) => cand({ source, externalId: ext, title: 'Koncert', startMs: 1_782_765_000_000, venue: 'Venue' });
  // Priority: going > kupbilecik > maratonypolskie/getyourguide.
  const out1 = dedupe([mk(ProviderId.KUPBILECIK, 'k'), mk(ProviderId.GETYOURGUIDE, 'd'), mk(ProviderId.GOING, 'g')]);
  assert.equal(out1.length, 1);
  assert.equal(out1[0].externalId, 'g');
  // Same result when going comes last in input.
  const out2 = dedupe([mk(ProviderId.KUPBILECIK, 'k'), mk(ProviderId.GOING, 'g'), mk(ProviderId.GETYOURGUIDE, 'd')]);
  assert.equal(out2[0].externalId, 'g');
  // kupbilecik beats getyourguide when going is absent.
  const out3 = dedupe([mk(ProviderId.KUPBILECIK, 'k'), mk(ProviderId.GETYOURGUIDE, 'd')]);
  assert.equal(out3[0].externalId, 'k');
  // kupbilecik beats maratonypolskie.
  const out4 = dedupe([mk(ProviderId.KUPBILECIK, 'k'), mk(ProviderId.MARATONYPOLSKIE, 'e')]);
  assert.equal(out4[0].externalId, 'k');
});

test('dedupe: unknown source keeps the already-seen candidate', () => {
  const mk = (source: ProviderId, ext: string) => cand({ source, externalId: ext, title: 'Koncert', startMs: 1_782_765_000_000, venue: 'Venue' });
  const out = dedupe([mk('future-provider' as ProviderId, 'f'), mk(ProviderId.GOING, 'g')]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'g', 'known source must win over unknown');
});

test('dedupe: same day, same title+venue, different hours -> merged (earliest wins)', () => {
  const a = cand({ externalId: 'a', startMs: 1_782_765_000_000 });
  const b = cand({ externalId: 'b', startMs: 1_782_765_000_000 + CONFIG.time.hourMs });
  const out = dedupe([a, b]);
  assert.equal(out.length, 1, 'same event at a different hour in the same day must merge');
  assert.equal(out[0].externalId, 'a', 'earlier hour must become canonical');
});

test('dedupe: identical link is a duplicate even with different venue/geo (TBA venue)', () => {
  const going = cand({
    source: ProviderId.GOING, externalId: 'going-1', title: 'INTERNET IRL: KEJTER',
    venue: 'Poznań - różne lokalizacje', link: 'https://goingapp.pl/wydarzenie/internet-irl/poznan',
  });
  const dzis = cand({
    source: ProviderId.GETYOURGUIDE, externalId: 'dzis-1', title: 'Internet Irl: Kejter',
    venue: '3ecia Strona Baru', link: 'https://goingapp.pl/wydarzenie/internet-irl/poznan',
  });
  const out = dedupe([going, dzis]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'going-1');
});

test('dedupe: identical link but distinct known venues -> NOT merged (cinema-city per-film link)', () => {
  const a = cand({
    source: ProviderId.CINEMACITY, externalId: 'a', title: 'Psi patrol i dinozaury',
    venue: 'Cinema City Bytom, pl. T. Kościuszki 1', link: 'https://www.cinema-city.pl/filmy/psi-patrol-i-dinozaury/8093d2r',
  });
  const b = cand({
    source: ProviderId.CINEMACITY, externalId: 'b', title: 'Psi patrol i dinozaury',
    venue: 'Cinema City Elbląg, ul. Teatralna 5', link: 'https://www.cinema-city.pl/filmy/psi-patrol-i-dinozaury/8093d2r',
  });
  const out = dedupe([a, b]);
  assert.equal(out.length, 2, 'same film at different cinemas stays separate');
});

test('dedupe: PL/UA versions of the same film are BOTH kept (cinema shows everything)', () => {
  const t = Date.parse('2026-08-22T18:30:00+02:00');
  const pl = cand({
    source: ProviderId.MULTIKINO, externalId: 'pl', title: 'Spider-Man: Całkiem nowy dzień',
    startMs: t, venue: 'Multikino Katowice, ul. 3 Maja 30',
    link: 'https://www.multikino.pl/repertuar/katowice/filmy/spider-man-calkiem-nowy-dzien',
  });
  const ua = cand({
    source: ProviderId.MULTIKINO, externalId: 'ua', title: 'ЛЮДИНА-ПАВУК: АБСОЛЮТНО НОВИЙ ДЕНЬ',
    startMs: t - CONFIG.time.hourMs, venue: 'Multikino Katowice, ul. 3 Maja 30',
    link: 'https://www.multikino.pl/repertuar/katowice/filmy/spider-man-calkiem-nowy-dzien-ukrainian-dubbing',
  });
  assert.equal(dedupe([pl, ua]).length, 2, 'language versions of a cinema film both stay');
});

test('dedupe: same film slug at different cinemas -> NOT merged', () => {
  const a = cand({
    source: ProviderId.MULTIKINO, externalId: 'a', title: 'Odyseja',
    venue: 'Multikino Katowice, ul. 3 Maja 30',
    link: 'https://www.multikino.pl/repertuar/katowice/filmy/odyseja',
  });
  const b = cand({
    source: ProviderId.MULTIKINO, externalId: 'b', title: 'Odyseja',
    venue: 'Multikino Wrocław Pasaż Grunwaldzki, pl. Grunwaldzki 22',
    link: 'https://www.multikino.pl/repertuar/wroclaw-pasaz-grunwaldzki/filmy/odyseja',
  });
  assert.equal(dedupe([a, b]).length, 2);
});

test('dedupe: Ukrainian-dubbing variant stays separate (cinema shows everything)', () => {
  const a = cand({ source: ProviderId.CINEMACITY, externalId: 'a', title: 'Koniec ulicy Dębowej', venue: 'Cinema City Kraków - Bonarka' });
  const b = cand({ source: ProviderId.CINEMACITY, externalId: 'b', title: 'Koniec ulicy Dębowej ukraiński dubbing', venue: 'Cinema City Kraków - Bonarka' });
  assert.equal(dedupe([a, b]).length, 2);
});

test('dedupe: two cinemas with similar short venue names never merge (Kielce vs Katowice)', () => {
  const a = cand({
    source: ProviderId.MULTIKINO, externalId: 'a', title: 'Odyseja',
    venue: 'Multikino Kielce', link: 'https://www.multikino.pl/repertuar/kielce/filmy/odyseja',
  });
  const b = cand({
    source: ProviderId.MULTIKINO, externalId: 'b', title: 'Odyseja',
    venue: 'Multikino Katowice', link: 'https://www.multikino.pl/repertuar/katowice/filmy/odyseja',
  });
  assert.equal(dedupe([a, b]).length, 2, '0.82 venue ratio must not collapse two cinemas');
});

test('dedupe: Obsesja and Odyseja are different films -> stay separate', () => {
  const a = cand({ source: ProviderId.MULTIKINO, externalId: 'a', title: 'Obsesja', venue: 'Multikino Katowice' });
  const b = cand({ source: ProviderId.MULTIKINO, externalId: 'b', title: 'Odyseja', venue: 'Multikino Katowice' });
  assert.equal(dedupe([a, b]).length, 2);
});

test('dedupe: same special event at different cinemas -> NOT merged (per-cinema)', () => {
  const mk = (ext: string, venue: string) => cand({
    source: ProviderId.GETYOURGUIDE, externalId: ext,
    title: 'André Rieu. Niech żyje Maastricht! – Retransmisja letniego koncertu z Maastricht',
    venue,
  });
  const apollo = mk('a', 'Kinoteatr Apollo, ul. Głogowska 14');
  const multikino = mk('b', 'Multikino Poznań Stary Browar, ul. Półwiejska 42');
  assert.equal(dedupe([apollo, multikino]).length, 2);
});

test('dedupe: same title+venue on a DIFFERENT day -> NOT merged', () => {
  const a = cand({ externalId: 'a', title: 'Koncert X', startMs: Date.parse('2026-08-21T18:30:00+02:00'), venue: 'Sala A' });
  const b = cand({ externalId: 'b', title: 'Koncert X', startMs: Date.parse('2026-08-22T18:30:00+02:00'), venue: 'Sala A' });
  assert.equal(dedupe([a, b]).length, 2, 'each day is its own event');
});

test('dedupe: festival prefix + different film slug -> NOT merged (NMF guard)', () => {
  const a = cand({
    source: ProviderId.MULTIKINO, externalId: 'a', title: 'NMF: Noc Władcy Pierścieni (wersje rozszerzone)',
    venue: 'Multikino Katowice', link: 'https://www.multikino.pl/repertuar/katowice/filmy/noc-wladcy-pierscieni-wersje-rozszerzone',
  });
  const b = cand({
    source: ProviderId.MULTIKINO, externalId: 'b', title: 'Noc Władcy Pierścieni',
    venue: 'Multikino Katowice', link: 'https://www.multikino.pl/repertuar/katowice/filmy/noc-wladcy-pierscieni',
  });
  assert.equal(dedupe([a, b]).length, 2, 'containment alone must not merge two different films');
});

test('dedupe: fuzzy venue (>=0.8) merges cross-provider theater spellings', () => {
  const going = cand({
    source: ProviderId.GOING, externalId: 'g', title: 'Boeing Boeing',
    venue: 'Teatr Capitol, ul. Marszałkowska 115', lat: 52.230, lng: 21.012,
  });
  const evl = cand({
    source: ProviderId.GETYOURGUIDE, externalId: 'e', title: 'Boeing Boeing - Teatr Capitol',
    venue: 'Teatr Capitol w Warszawie, Marszałkowska 115', lat: 52.230, lng: 21.012,
  });
  const out = dedupe([going, evl]);
  assert.equal(out.length, 1, 'same theater under two spellings is one event');
  assert.equal(out[0].externalId, 'g');
});

test('dedupe: geo fallback merges when one venue is TBA and geo is close', () => {
  const a = cand({ externalId: 'a', title: 'Event', venue: 'Poznań - różne lokalizacje', lat: 52.408, lng: 16.938 });
  const b = cand({ externalId: 'b', title: 'Event', venue: '3ecia Strona Baru', lat: 52.4081, lng: 16.9378 });
  assert.equal(dedupe([a, b]).length, 1, 'TBA venue + <1.5km geo = same event');
});

test('dedupe: two known venues stay separate even when geo is close (no geo fallback)', () => {
  const a = cand({ externalId: 'a', title: 'Event', venue: 'Kino Rialto', lat: 52.406, lng: 16.925 });
  const b = cand({ externalId: 'b', title: 'Event', venue: 'Multikino Stary Browar', lat: 52.403, lng: 16.931 });
  assert.equal(dedupe([a, b]).length, 2, 'known venues never fall back to geo');
});

test('dedupe: all-day getyourguide collapses into timed going duplicate', () => {
  const mk = (source: ProviderId, ext: string, title: string, startMs: number, venue: string) => ({
    source, externalId: ext, title, startMs, lat: 52.4, lng: 16.9, city: 'Poznań',
    venue, address: '', link: '', mediaUrl: '', thumbUrl: null,
  });
  const midnight = Date.parse('2026-08-22T00:00:00+02:00');
  const evening = Date.parse('2026-08-22T18:30:00+02:00');
  const evl = mk(ProviderId.GETYOURGUIDE, 'evl-1', 'Muzyka z serialu Bridgerton: Koncert przy świecach', midnight, 'Ogród Dendrologiczny Uniwersytetu Przyrodniczego');
  const going = mk(ProviderId.GOING, 'going-1', 'Bridgerton: Koncert przy świecach w plenerze', evening, 'Ogród Dendrologiczny Uniwersytetu Przyrodniczego');
  const out = dedupe([evl, going]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'going-1');
});

test('dedupe: distinct all-day events stay separate', () => {
  const mk = (source: ProviderId, ext: string, title: string, startMs: number, venue: string) => ({
    source, externalId: ext, title, startMs, lat: 52.4, lng: 16.9, city: 'Poznań',
    venue, address: '', link: '', mediaUrl: '', thumbUrl: null,
  });
  const midnight = Date.parse('2026-08-22T00:00:00+02:00');
  const a = mk(ProviderId.GETYOURGUIDE, 'evl-a', 'Wystawa Beksiński', midnight, 'MTP Hala nr 1');
  const b = mk(ProviderId.GETYOURGUIDE, 'evl-b', 'K-Pop Party', midnight, 'Klub HAH');
  const out = dedupe([a, b]);
  assert.equal(out.length, 2);
});

test('dedupe: cinema providers are never deduped — a going listing of the same film stays too', () => {
  const mk = (source: ProviderId, ext: string, title: string, startMs: number, venue: string) => ({
    source, externalId: ext, title, startMs, lat: 52.4, lng: 16.9, city: 'Warszawa',
    venue, address: '', link: '', mediaUrl: '', thumbUrl: null,
  });
  const t = Date.parse('2026-08-22T18:30:00+02:00');
  const mk2 = mk(ProviderId.MULTIKINO, 'mk-1', 'Spider-Man: Całkiem nowy dzień', t, 'Multikino Warszawa Złote Tarasy');
  const going = mk(ProviderId.GOING, 'going-1', 'Spider-Man: Całkiem nowy dzień', t, 'Multikino Warszawa Złote Tarasy');
  const out = dedupe([going, mk2]);
  assert.equal(out.length, 2, 'cinema is exempt from dedupe — both the cinema and the going copy stay');
});

test('dedupe: two distinct films at the same hour in the same cinema stay separate', () => {
  const mk = (source: ProviderId, ext: string, title: string, startMs: number, venue: string) => ({
    source, externalId: ext, title, startMs, lat: 52.4, lng: 16.9, city: 'Warszawa',
    venue, address: '', link: '', mediaUrl: '', thumbUrl: null,
  });
  const t = Date.parse('2026-08-22T18:30:00+02:00');
  const a = mk(ProviderId.MULTIKINO, 'mk-a', 'Spider-Man: Całkiem nowy dzień', t, 'Multikino Warszawa Złote Tarasy');
  const b = mk(ProviderId.MULTIKINO, 'mk-b', 'Superman: Dziedzictwo', t, 'Multikino Warszawa Złote Tarasy');
  const out = dedupe([a, b]);
  assert.equal(out.length, 2);
});

test('buildDescription: uses venue + city, drops street address', () => {
  const c = cand({ title: 'SKOLIM', startMs: 1_782_765_000_000, venue: 'Klub', city: 'Poznań', address: 'ul. Towarowa 39, 00-123' });
  const d = buildDescription(c);
  assert.ok(d.startsWith('SKOLIM: '));
  assert.ok(d.includes('Klub, Poznań'));
  assert.ok(!d.includes('Towarowa'), 'street address must be dropped');
  assert.ok(d.length <= 130);
});

test('buildDescription: does not duplicate the city when the venue already contains it', () => {
  const c = cand({ venue: 'Multikino Poznań Stary Browar', city: 'Poznań' });
  const d = buildDescription(c);
  assert.ok(d.includes('Multikino Poznań Stary Browar'));
  assert.ok(!d.includes('Browar, Poznań'), 'city not appended twice');
});

test('warsawMidnightMs: returns 00:00 Europe/Warsaw', () => {
  const ms = warsawMidnightMs('2026-08-15');
  const iso = toWarsawIso(ms);
  assert.ok(iso.startsWith('2026-08-15T00:00:00'), iso);
});

test('tomorrowWarsaw: rolls over month end', () => {
  assert.equal(tomorrowWarsaw('2026-08-31'), '2026-09-01');
  assert.equal(tomorrowWarsaw('2026-12-31'), '2027-01-01');
});

test('todayWarsaw: matches a strict YYYY-MM-DD shape', () => {
  assert.match(todayWarsaw(), /^\d{4}-\d{2}-\d{2}$/);
});

test('dedupe: cross-provider Poznan Dziadek do orzechow merges via stem matching and merges tags', () => {
  const t = Date.parse('2026-12-14T16:30:00+01:00');
  const kup = cand({
    source: ProviderId.KUPBILECIK,
    externalId: 'kupbilecik-200267-20261214',
    title: 'Królewski Balet Klasyczny - Dziadek do orzechów',
    startMs: t,
    lat: 52.415808,
    lng: 16.931525,
    city: 'Poznań',
    venue: 'Collegium Da Vinci - Aula Artis',
    tags: ['teatr'],
  });
  const eb = cand({
    source: ProviderId.EBILET,
    externalId: 'ebilet-71721-20261214',
    title: 'Dziadek do Orzechów w wykonaniu Królewskiego Baletu Klasycznego',
    startMs: t,
    lat: 52.415792,
    lng: 16.931607,
    city: 'Poznań',
    venue: 'Collegium Da Vinci - Aula Artis',
    tags: ['inne'],
  });
  const out = dedupe([eb, kup]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'kupbilecik-200267-20261214');
  assert.deepEqual(out[0].tags, ['teatr']);
});

test('dedupe: merges specific tag from lower-priority duplicate and strips cross-provider filler', () => {
  const going = cand({
    source: ProviderId.GOING,
    externalId: 'going-1',
    title: 'Bez nazwisk proszę w programie',
    venue: 'Scena Relax',
    tags: ['inne'],
  });
  const kup = cand({
    source: ProviderId.KUPBILECIK,
    externalId: 'kup-1',
    title: 'Bez nazwisk proszę - komedia',
    venue: 'Scena Relax',
    tags: ['teatr'],
  });
  const out = dedupe([going, kup]);
  assert.equal(out.length, 1);
  assert.equal(out[0].externalId, 'going-1');
  assert.deepEqual(out[0].tags, ['teatr']);
});

test('dedupe: same-source inflected titles stay separate', () => {
  const a = cand({
    source: ProviderId.KUPBILECIK,
    externalId: 'kup-a',
    title: 'Spektakl komediowy',
    venue: 'Teatr Komedia',
  });
  const b = cand({
    source: ProviderId.KUPBILECIK,
    externalId: 'kup-b',
    title: 'Herman, Topa i Dziuba w Komedii Teatralnej',
    venue: 'Teatr Komedia',
  });
  assert.equal(dedupe([a, b]).length, 2);
});
