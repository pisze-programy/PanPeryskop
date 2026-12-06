import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  venueBase,
  venuesMatch,
  venuesClose,
  titleTokens,
  crossProviderTitleTokens,
  containment,
  stemContainment,
} from '../src/seed/core/match';
import { aggregateDayCandidates } from '../src/seed/core/aggregate';

const v = (venue: string) => ({ venue, lat: null, lng: null });

test('venueBase: strips the bracketed hall or stage', () => {
  assert.equal(venueBase('Sinfonia Varsovia (Namiot)'), 'Sinfonia Varsovia');
  assert.equal(venueBase('Sinfonia Varsovia (Aula)'), 'Sinfonia Varsovia');
  assert.equal(venueBase('Sinfonia Varsovia (Pawilon Muzyczny)'), 'Sinfonia Varsovia');
  assert.equal(venueBase('Hala Arena (Sala A)'), 'Hala Arena');
});

test('venueBase: brackets in every style and position', () => {
  assert.equal(venueBase('Klub [Sala Główna]'), 'Klub');
  assert.equal(venueBase('Teatr {Scena Kameralna}'), 'Teatr');
  assert.equal(venueBase('Filharmonia (Sala) im. X'), 'Filharmonia im. X');
});

test('venueBase: a name without brackets is unchanged', () => {
  assert.equal(venueBase('Klub Proxima'), 'Klub Proxima');
  assert.equal(venueBase('  Sala Koncertowa Fryderyk  '), 'Sala Koncertowa Fryderyk');
});

test('venueBase: a name that is only a bracket is left whole', () => {
  assert.equal(venueBase('(Namiot)'), '(Namiot)');
  assert.equal(venueBase('[]'), '[]');
});

test('venuesMatch: the stages of one building match', () => {
  // Real case: Eventim lists one Sinfonia Varsovia festival day per room, so the
  // raw venue differed and dedupe kept six posts where one belongs.
  assert.equal(venuesMatch(v('Sinfonia Varsovia (Namiot)'), v('Sinfonia Varsovia (Aula)')), true);
  assert.equal(venuesMatch(v('Sinfonia Varsovia (Namiot)'), v('Sinfonia Varsovia (Do!)')), true);
  assert.equal(venuesMatch(v('Sinfonia Varsovia (Aula)'), v('Sinfonia Varsovia (Pawilon Muzyczny)')), true);
  assert.equal(venuesMatch(v('Sinfonia Varsovia'), v('Sinfonia Varsovia (Namiot)')), true);
});

test('venuesMatch: different buildings still do not match', () => {
  assert.equal(venuesMatch(v('Klub Proxima'), v('Sala Koncertowa Fryderyk')), false);
  assert.equal(venuesMatch(v('Klub Proxima'), v('Klub Hybrydy')), false);
  assert.equal(venuesMatch(v('Hala Arena (Sala A)'), v('Hala Expo (Sala A)')), false);
});

test('venuesClose: the same rule applies to the rescue filter', () => {
  assert.equal(venuesClose('Sinfonia Varsovia (Namiot)', 'Sinfonia Varsovia (Aula)'), true);
  assert.equal(venuesClose('Klub Proxima', 'Klub Hybrydy'), false);
});

// ---- aggregation follows the same venue rule --------------------------------

const festivalDay = (rooms: string[]) => rooms.map((room, i) => ({
  source: 'eventim',
  externalId: `eventim-${i}`,
  title: 'Nowe Otwarcie',
  startMs: Date.parse('2026-09-26T08:00:00Z') + i * 3_600_000,
  lat: 52.2467, lng: 21.0708,
  city: 'WARSZAWA',
  venue: `Sinfonia Varsovia (${room})`,
  link: 'https://example.com/e',
  mediaUrl: '',
  thumbUrl: null,
  times: [`${10 + i}:00`],
}));

test('aggregate: one festival day split by stage merges into ONE post', () => {
  // The real case: Eventim listed a Sinfonia Varsovia day once per room, so six
  // posts stood where the app wants one post with showtimes[].
  const out = aggregateDayCandidates(festivalDay(['Namiot', 'Aula', 'Do!', 'Pawilon Muzyczny', 'Sala L', 'X']) as never);
  assert.equal(out.length, 1, 'six rooms, one post');
  assert.deepEqual(out[0].times, ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00']);
});

test('aggregate: distinct buildings stay separate posts', () => {
  const a = festivalDay(['Namiot'])[0];
  const b = { ...a, externalId: 'eventim-x', venue: 'Klub Proxima', link: 'https://example.com/x' };
  const out = aggregateDayCandidates([a, b] as never);
  assert.equal(out.length, 2, 'two venues, two posts');
});

const gv = (venue: string, lat: number | null, lng: number | null) => ({ venue, lat, lng });

test('venuesMatch: prefix, suffix, inflection, acronym, and compacted venue names match', () => {
  assert.equal(venuesMatch(gv('Palladium', 52.231, 21.013), gv('Teatr Palladium - układ teatralny', 52.234, 21.013)), true);
  assert.equal(venuesMatch(gv('Hala URANIA', 53.776, 20.493), gv('Hala Widowiskowo - Sportowa URANIA', 53.776, 20.493)), true);
  assert.equal(venuesMatch(gv('Klub Pod Minogą', 52.405, 16.927), gv('Scena Pod Minogą', 52.405, 16.927)), true);
  assert.equal(venuesMatch(gv('Klub A2', 51.095, 17.018), gv('A2 Centrum Koncertowe', 51.112, 17.039)), true);
  assert.equal(venuesMatch(gv('Stary Klasztor', 51.110, 17.039), gv('Sala Gotycka w Starym Klasztorze', 51.110, 17.039)), true);
  assert.equal(venuesMatch(gv('Filharmonia Warmińsko – Mazurska', 53.774, 20.487), gv('Sala koncertowa Filharmonii Warmińsko-Mazurskiej', 53.774, 20.487)), true);
  assert.equal(venuesMatch(gv('MCK - Sala Audytoryjna', 50.266, 19.026), gv('Międzynarodowe Centrum Kongresowe w Katowicach', 50.266, 19.025)), true);
  assert.equal(venuesMatch(gv('NOSPR Katowice', 50.263, 19.028), gv('Narodowa Orkiestra Symfoniczna Polskiego Radia', 50.263, 19.028)), true);
  assert.equal(venuesMatch(gv('CKK Jordanki', 53.012, 18.600), gv('Centrum Kulturalno-Kongresowe Jordanki', 53.012, 18.599)), true);
  assert.equal(venuesMatch(gv('Amber Expo', 54.388, 18.636), gv('Centrum Wystawienniczo-Kongresowe AMBEREXPO', 54.386, 18.636)), true);
  assert.equal(venuesMatch(gv('Dom Technika NOT', 54.355, 18.650), gv('Scena Teatralna NOT', 54.350, 18.660)), true);
});

test('venuesMatch: nearby distinct venues stay separate', () => {
  assert.equal(venuesMatch(gv('Scena Relax', 52.2335, 21.0125), gv('Palladium', 52.2305, 21.0155)), false);
  assert.equal(venuesMatch(gv('Pałac Młodzieży', 50.256, 19.018), gv('Katowice Miasto Ogrodów', 50.256, 19.030)), false);
  assert.equal(venuesMatch(gv('Teatr Polski', 52.239, 21.020), gv('Scena Mała Warszawa', 52.248, 21.025)), false);
  assert.equal(venuesMatch(gv('Teatr Capitol', 52.242, 21.003), gv('Scena Foksal 11', 52.233, 21.021)), false);
  assert.equal(
    venuesMatch(
      gv('Kościół św. Jana i Pawła Męczenników w Katowicach-Dąb', 50.2649, 19.0238),
      gv('Kościół Ewangelicko- Augsburski', 50.258865, 19.026854),
    ),
    false,
  );
  assert.equal(
    venuesMatch(
      gv('Green Caffè Nero in Varso tower', 52.22898, 21.00018),
      gv('Green Caffe Nero - Rondo ONZ', 52.233807, 20.998795),
    ),
    false,
  );
});

test('titleTokens: strips genre prefix, city noise, and falls back when venue subtraction empties set', () => {
  const a = titleTokens('Spektakl: Przyjazne dusze', 'Teatr Capitol');
  const b = titleTokens('Przyjazne dusze - świetna obsada', 'Teatr Capitol');
  assert.equal(containment(a, b, 0.8), true);

  const c = titleTokens('Daria ze Śląska | Kraków', 'Klub Studio');
  const d = titleTokens('Daria Ze Śląska "Halo. Co jest grane? Tour"', 'Klub Studio');
  assert.equal(containment(c, d, 0.8), true);

  const e = titleTokens('Strefa 57', 'Strefa 57 k/ Krakowa (Przytkowice)');
  const f = titleTokens('Strefa 57', 'Strefa 57');
  assert.equal(e.size > 0, true);
  assert.equal(containment(e, f, 0.8), true);
});

test('titleTokens: generic single-word Spektakl never matches another show', () => {
  const generic = titleTokens('Spektakl', 'Teatr Kamienica');
  const real = titleTokens('Portret Doriana Graya - spektakl taneczny', 'Teatr Kamienica');
  assert.equal(generic.size, 0);
  assert.equal(containment(generic, real, 0.8), false);
});

test('stemContainment: merges Poznan Dziadek do orzechow pair while keeping exact containment unchanged', () => {
  const kupTitle = 'Królewski Balet Klasyczny - Dziadek do orzechów';
  const ebTitle = 'Dziadek do Orzechów w wykonaniu Królewskiego Baletu Klasycznego';
  const venue = 'Collegium Da Vinci - Aula Artis';

  assert.equal(containment(titleTokens(kupTitle, venue), titleTokens(ebTitle, venue), 0.8), false);
  assert.equal(stemContainment(crossProviderTitleTokens(kupTitle, venue), crossProviderTitleTokens(ebTitle, venue), 0.8), true);
  assert.equal(stemContainment(titleTokens(kupTitle, venue), titleTokens(ebTitle, venue), 0.8), true);
});

test('crossProviderTitleTokens: strips Polish filler phrases without changing titleTokens', () => {
  const raw = 'Teatr zaprasza na Bez nazwisk proszę w nowym programie prezentują goście';
  const exact = titleTokens(raw);
  const cross = crossProviderTitleTokens(raw);

  assert.equal(exact.has('zaprasza'), true);
  assert.equal(exact.has('programie'), true);
  assert.equal(exact.has('prezentuja'), true);
  assert.equal(cross.has('zaprasza'), false);
  assert.equal(cross.has('nowym'), false);
  assert.equal(cross.has('programie'), false);
  assert.equal(cross.has('prezentuja'), false);
  assert.equal(cross.has('nazwisk'), true);
  assert.equal(cross.has('prosze'), true);
});

test('stemContainment: enforces 1-word exactness, digit rejection, length diff cap, and one-to-one pairing', () => {
  assert.equal(stemContainment(new Set(['komediowy']), new Set(['komedii']), 0.8), false);
  assert.equal(stemContainment(new Set(['komediowy']), new Set(['herman', 'topa', 'dziuba', 'komedii', 'teatralnej']), 0.8), false);
  assert.equal(stemContainment(new Set(['sylwester']), new Set(['sylwestrowa']), 0.8), false);
  assert.equal(stemContainment(new Set(['odyseja']), new Set(['odyseja', 'koncert']), 0.8), true);

  assert.equal(stemContainment(new Set(['koncert', 'stage1']), new Set(['koncert', 'stage2']), 0.8), false);
  assert.equal(stemContainment(new Set(['koncert', 'voyage']), new Set(['koncert', 'voyage35']), 0.8), false);
  assert.equal(stemContainment(new Set(['koncert', 'balet']), new Set(['koncert', 'baletowego']), 0.8), false);

  assert.equal(
    stemContainment(new Set(['klasyczny', 'klasyczne', 'dziadek']), new Set(['klasycznego', 'dziadek', 'orzechow']), 0.8),
    false,
  );
});
