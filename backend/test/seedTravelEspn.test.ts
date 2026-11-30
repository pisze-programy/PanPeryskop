import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/index';
import worker from '../src/index';
import { parseEspnEvent, validTeamId } from '../src/travel/espn';
import { crestCombinerUrl, isEuropeanLeagueSlug, isValidWebp } from '../src/travel/gen-crests';
import { resolveZone, localParts } from '../src/travel/localTime';

const row = (over: Record<string, unknown> = {}) => ({
  id: '401',
  date: '2026-09-20T18:30:00Z',
  links: [],
  competitions: [
    {
      venue: { fullName: 'Emirates Stadium', address: { city: 'London', country: 'England' } },
      competitors: [{ team: { displayName: 'Arsenal' } }, { team: { displayName: 'Chelsea' } }],
    },
  ],
  ...over,
});

test('parseEspnEvent: stores the venue local date and hour', () => {
  const e = parseEspnEvent(row());
  assert.ok(e);
  const meta = JSON.parse(e!.meta!);
  // 18:30 UTC in London (BST, UTC+1) is 19:30 local.
  assert.equal(meta.time, '19:30');
  assert.equal(meta.date, '2026-09-20');
});

test('parseEspnEvent: no ticket link falls back to a Polish Google AI Mode search', () => {
  const e = parseEspnEvent(row({ links: [] }));
  assert.ok(e);
  const url = new URL(e!.link!);
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.searchParams.get('udm'), '50');
  assert.match(url.searchParams.get('q')!, /Arsenal vs Chelsea London 2026 gdzie zakupić bilety na mecz/);
});

test('resolveZone: country zone, city override, unknown', () => {
  assert.equal(resolveZone('Germany', 'Berlin'), 'Europe/Berlin');
  assert.equal(resolveZone('England', 'London'), 'Europe/London');
  assert.equal(resolveZone('Spain', 'Las Palmas'), 'Atlantic/Canary');
  assert.equal(resolveZone('Portugal', 'Funchal'), 'Atlantic/Madeira');
  assert.equal(resolveZone('Nowhere', 'X'), null);
});

test('localParts: converts an instant to the venue wall clock', () => {
  const ms = Date.parse('2026-09-20T18:30:00Z');
  assert.deepEqual(localParts(ms, 'Europe/Lisbon'), { date: '2026-09-20', time: '19:30' });
  assert.deepEqual(localParts(ms, 'Europe/Athens'), { date: '2026-09-20', time: '21:30' });
});

test('parseEspnEvent: stores homeId and awayId only when id and logo exist', () => {
  const e = parseEspnEvent(
    row({
      competitions: [
        {
          venue: { fullName: 'Emirates Stadium', address: { city: 'London', country: 'England' } },
          competitors: [
            { team: { id: '359', displayName: 'Arsenal', logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png' } },
            { team: { id: '363', displayName: 'Chelsea' } },
          ],
        },
      ],
    }),
  );
  assert.ok(e);
  const meta = JSON.parse(e!.meta!);
  assert.equal(meta.homeId, '359');
  assert.equal(meta.awayId, null);
});

test('gen-crests: teamId validation, 128x128 combiner URL, WebP check, and European slugs', () => {
  assert.equal(validTeamId('359'), '359');
  assert.equal(validTeamId('../bad'), null);
  assert.equal(validTeamId(''), null);
  assert.equal(
    crestCombinerUrl('https://a.espncdn.com/i/teamlogos/soccer/500/359.png'),
    'https://a.espncdn.com/combiner/i?img=%2Fi%2Fteamlogos%2Fsoccer%2F500%2F359.png&w=128&h=128',
  );
  assert.equal(isValidWebp(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ')), true);
  assert.equal(isValidWebp(Buffer.from('GIF89a\x00\x00\x00\x00\x00\x00')), false);
  assert.equal(isEuropeanLeagueSlug('eng.1'), true);
  assert.equal(isEuropeanLeagueSlug('fifa.world'), true);
  assert.equal(isEuropeanLeagueSlug('pol.1'), false);
  assert.equal(isEuropeanLeagueSlug('usa.1'), false);
  assert.equal(CONFIG.travel.espn.crests.europeanLeagueSlugs.includes('pol.1' as never), false);
});

test('Worker GET /media/crests/* returns cached 404 without calling R2 MEDIA.get', async () => {
  let mediaGetCalls = 0;
  const env = {
    MEDIA: {
      async get() {
        mediaGetCalls += 1;
        throw new Error('R2 MEDIA.get must not be called for retired crests');
      },
    },
  } as unknown as Env;
  const ctx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const res = await worker.fetch!(
    new Request('https://api.panperyskop.app/media/crests/espn/359.png'),
    env,
    ctx,
  );
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=86400');
  assert.equal(mediaGetCalls, 0);
});
