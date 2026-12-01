// Curated Michelin Guide restaurants for the map "Restauracje" tag.
//
// WHY a static list: guide.michelin.com blocks automated reads (AWS WAF bot
// challenge) and its robots.txt forbids the geo/search endpoints, so there is no
// legal way to scrape it at runtime. This file stores FACTS only (name, city, street
// address, coordinates, award, cuisine, website) that were verified by hand for the 49
// Polish stars + Bib Gourmand entries. No editorial text, no Michelin branding,
// no reservation links (the Guide does not publish them as data).
//
// WHY exactly these: stars (11) and Bib Gourmand (38) are the actual distinctions.
// "Selected Restaurants" is a plain recommendation and is deliberately excluded.
//
// This is a manual import, not a daily seed: re-run POST /admin/seed/restaurants
// after editing the list. Posts are idempotent by external_id (restaurant-<id>).
//
// Media: every restaurant shares ONE placeholder image (backend/assets/restaurant,
// uploaded once to R2 as the keys below). To replace it:
//   npx wrangler r2 object put panperyskop-media/seed/restaurant/media.jpg \
//     --file=assets/restaurant/media.jpg --content-type=image/jpeg --remote
import { nanoid } from 'nanoid';
import { CATEGORY_FOOD, geoTileId, gridCellId, POST_TYPE_PHOTO, STATUS_APPROVED, STATUS_REJECTED } from '../../core/models';
import { getOrCreateSeedUser } from '../pipeline/queue/state';

export interface RestaurantEntry {
  /** Stable slug — becomes external_id `restaurant-<id>`. */
  id: string;
  name: string;
  city: string;
  /** Street + city, e.g. "ul. Krysiewicza 5, Poznań". */
  address: string;
  /** '1*' | '2*' | '3*' | 'bib' — display label is built on the client. */
  award: string;
  cuisine: string;
  lat: number;
  lng: number;
  website: string;
}

/** Shared placeholder served for every restaurant (R2 keys, see header). */
const MEDIA_KEY = 'seed/restaurant/media.jpg';
const THUMB_KEY = 'seed/restaurant/thumb.jpg';

export const RESTAURANTS: RestaurantEntry[] = [
  { id: 'kwestia-czasu-nago', name: 'Kwestia Czasu / NAGO', city: 'Białystok', address: 'ul. Wesoła 17, Białystok', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 53.121737, lng: 23.153914, website: 'https://www.instagram.com/restauracjakwestiaczasu/?hl=en' },
  { id: 'sztuka-chleba-i-wina', name: 'Sztuka Chleba i Wina', city: 'Białystok', address: 'Krakowska 4, Białystok', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 53.133211, lng: 23.146281, website: 'https://www.instagram.com/sztukachlebaiwina.winobistro/' },
  { id: 'arco-by-paco-perez', name: 'Arco by Paco Pérez', city: 'Gdańsk', address: '33rd Floor, Olivia Centre, Aleja Grunwaldzka 472c, Gdańsk', award: '1*', cuisine: 'Kuchnia kreatywna', lat: 54.403585, lng: 18.571053, website: 'https://www.oliviastar.pl/restauracje/arco-by-paco-perez/' },
  { id: 'brut-bistro', name: 'Brut Bistro', city: 'Gdańsk', address: 'Toruńska 25, Gdańsk', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 54.340398, lng: 18.65683, website: 'https://brutbistro.com/' },
  { id: 'hewelke', name: 'Hewelke', city: 'Gdańsk', address: 'ul. Jana Kilińskiego 7, Gdańsk', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 54.382935, lng: 18.60815, website: 'https://hewelke.pl/' },
  { id: 'treinta-y-tres', name: 'Treinta y Tres', city: 'Gdańsk', address: 'Olivia Centre, Aleja Grunwaldzka 472c, Gdańsk', award: 'bib', cuisine: 'Kuchnia hiszpańska', lat: 54.403643, lng: 18.570819, website: 'https://www.oliviastar.pl/restauracje/treinta-y-tres/' },
  { id: 'krzywa-sztuka-wina', name: 'KRZYWA Sztuka Wina', city: 'Katowice', address: 'ul. Krzywa 9, Katowice', award: 'bib', cuisine: 'Kuchnia regionalna', lat: 50.25534, lng: 19.015439, website: 'https://krzywa9.pl' },
  { id: 'the-moment', name: 'The Moment', city: 'Kielce', address: 'Solna 4A, Kielce', award: 'bib', cuisine: 'Kuchnia tradycyjna', lat: 50.870053, lng: 20.624069, website: 'https://themoment.pl' },
  { id: 'giewont', name: 'Giewont', city: 'Kościelisko', address: 'ul. Nędzy Kubińca 4, Kościelisko', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 49.290438, lng: 19.921765, website: 'https://restaurantgiewont.com/' },
  { id: 'bottiglieria-1881', name: 'Bottiglieria 1881', city: 'Kraków', address: 'ul. Bocheńska 5, Kraków', award: '2*', cuisine: 'Kuchnia kreatywna', lat: 50.04866, lng: 19.946055, website: 'https://www.1881.com.pl/' },
  { id: 'bufet-krk', name: 'Bufet KRK', city: 'Kraków', address: 'ul. Dajwór 8, Kraków', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 50.051852, lng: 19.949325, website: 'https://bufetkrk.com' },
  { id: 'folga', name: 'Folga', city: 'Kraków', address: 'ul. Estery 12, Kraków', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 50.05182, lng: 19.945462, website: 'https://folgakrakow.pl/en/front-page/' },
  { id: 'molam', name: 'MOLÁM', city: 'Kraków', address: 'ul. Rajska 3/4, Kraków', award: 'bib', cuisine: 'Kuchnia tajska', lat: 50.064839, lng: 19.927618, website: 'https://molam.pl/' },
  { id: 'noah', name: 'NOAH', city: 'Kraków', address: 'ul. Meiselsa 24, Kraków', award: 'bib', cuisine: 'Kuchnia izraelska', lat: 50.05145, lng: 19.944187, website: 'https://noahkrakow.pl' },
  { id: 'nat-bistro', name: 'Nat Bistro', city: 'Kraków', address: 'ul. Krakowska 34, Kraków', award: 'bib', cuisine: 'Kuchnia tradycyjna', lat: 50.049349, lng: 19.94324, website: 'https://natbistro.pl/' },
  { id: '2pier', name: '2PiEr', city: 'Lublin', address: 'ul. Artura Grottgera 2, Lublin', award: 'bib', cuisine: 'Kuchnia tradycyjna', lat: 51.24728, lng: 22.5494, website: 'https://restauracja.2pier.pl/' },
  { id: 'da-andrea', name: 'Da Andrea', city: 'Olsztyn', address: 'Hugona Kołłątaja 15, Olsztyn', award: 'bib', cuisine: 'Kuchnia włoska', lat: 53.775355, lng: 20.474463, website: 'https://www.instagram.com/daandreaolsztyn/?hl=en' },
  { id: 'fromazeria', name: 'Fromażeria', city: 'Poznań', address: 'ul. Ratajczaka 27, Poznań', award: 'bib', cuisine: 'Kuchnia europejska', lat: 52.406247, lng: 16.924968, website: 'https://fromazeria.pl/' },
  { id: 'muga', name: 'Muga', city: 'Poznań', address: 'ul. Krysiewicza 5, Poznań', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 52.40383, lng: 16.928815, website: 'https://www.restauracjamuga.pl/' },
  { id: 'posto', name: 'Posto', city: 'Poznań', address: 'Kościelna 43/10, Poznań', award: 'bib', cuisine: 'Kuchnia europejska', lat: 52.417426, lng: 16.905627, website: 'https://www.postopoznan.pl/' },
  { id: 'spot', name: 'SPOT.', city: 'Poznań', address: 'ul.Dolna Wilda 87, Poznań', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 52.388971, lng: 16.924279, website: 'https://spot.poznan.pl/' },
  { id: 'tu-restaurant', name: 'TU.REStAURANT', city: 'Poznań', address: 'ul. Grunwaldzka 34A, Poznań', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 52.403108, lng: 16.894208, website: 'https://turestaurant.pl/en/' },
  { id: 'steampunk', name: 'Steampunk', city: 'Pszczyna', address: '8th Floor, Wodna Wieża, ul. Jana Kilińskiego 5, Pszczyna', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 49.974237, lng: 18.943773, website: 'https://wodna-wieza.pl/steampunk-restauracja/' },
  { id: 'naama', name: 'Naama', city: 'Rzeszów', address: 'Rynek 9, Rzeszów', award: 'bib', cuisine: 'Kuchnia marokańska', lat: 50.03718, lng: 22.005319, website: 'https://naama.pl/' },
  { id: 'farmer-sons', name: 'Farmer & Sons', city: 'Skórzewo', address: 'ul. Kozierowskiego 6/1, Skórzewo', award: 'bib', cuisine: 'Kuchnia tradycyjna', lat: 52.391558, lng: 16.777032, website: 'https://www.instagram.com/farmer.and.sons?igsh=MTcyNXBtZTJueXA1NQ==' },
  { id: 'vinissimo', name: 'Vinissimo', city: 'Sopot', address: 'ul. Generała Józefa Bema 6, Sopot', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 54.443559, lng: 18.567425, website: 'https://vinissimorestaurant.pl/' },
  { id: 'piernicova', name: 'Piernicova', city: 'Toruń', address: 'ul. Przedzamcze 6B, Toruń', award: 'bib', cuisine: 'Kuchnia regionalna', lat: 53.010176, lng: 18.610704, website: 'https://piernicova.pl/' },
  { id: 'ahaan', name: 'AHAAN', city: 'Warszawa', address: 'ul. Zwycięzców 21, Warszawa', award: 'bib', cuisine: 'Kuchnia tajska', lat: 52.231408, lng: 21.054976, website: 'https://ahaan.pl/' },
  { id: 'alon-omakase', name: 'Alon Omakase', city: 'Warszawa', address: 'ul. Jana Pawła Woronicza 33C/lok.U4, Warszawa', award: '1*', cuisine: 'Sushi', lat: 52.188644, lng: 20.991519, website: 'https://omakase.eu/' },
  { id: 'blisko-bar', name: 'Blisko Bar', city: 'Warszawa', address: 'ul. Stalowa 36, Warszawa', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 52.260959, lng: 21.043302, website: 'https://blisko.bar' },
  { id: 'ceviche-bar', name: 'Ceviche Bar', city: 'Warszawa', address: 'ul. Twarda 2-4, Warszawa', award: 'bib', cuisine: 'Kuchnia południowoamerykańska', lat: 52.235543, lng: 21.001912, website: 'https://new.cevichebar.pl/' },
  { id: 'kieliszki-na-proznej', name: 'Kieliszki na Próżnej', city: 'Warszawa', address: 'ul. Próżna 12, Warszawa', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 52.236455, lng: 21.004674, website: 'https://kieliszkinaproznej.pl/' },
  { id: 'koneser-grill', name: 'Koneser Grill', city: 'Warszawa', address: 'ul. Ząbkowska 29, Warszawa', award: 'bib', cuisine: 'Mięso i grill', lat: 52.255003, lng: 21.044234, website: 'https://konesergrillwarszawa.pl' },
  { id: 'le-braci', name: 'Le Braci', city: 'Warszawa', address: 'ul. Górnośląska 24, Warszawa', award: 'bib', cuisine: 'Kuchnia włoska', lat: 52.22439, lng: 21.028538, website: 'https://lebraci.pl/' },
  { id: 'nuta', name: 'NUTA', city: 'Warszawa', address: 'Plac Trzech Krzyży 10/14, Warszawa', award: '1*', cuisine: 'Kuchnia kreatywna', lat: 52.229025, lng: 21.023509, website: 'https://nuta.com.pl/' },
  { id: 'rozbrat-20', name: 'Rozbrat 20', city: 'Warszawa', address: 'ul. Rozbrat 20, Warszawa', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 52.224219, lng: 21.035092, website: 'https://rozbrat20.com.pl/' },
  { id: 'wandal', name: 'WANDAL', city: 'Warszawa', address: 'ul. Pańska 97, Warszawa', award: 'bib', cuisine: 'Kuchnia współczesna', lat: 52.229844, lng: 20.989473, website: 'https://wandal.pl/' },
  { id: 'win-wine-bar-shop', name: 'WIN wine bar & shop', city: 'Warszawa', address: 'Aleja Solidarności 153, Warszawa', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 52.239364, lng: 20.98661, website: 'https://www.instagram.com/win.winebar?igsh=eTJ3eTdnY3Q2dThq' },
  { id: 'wyraj', name: 'WYRAJ', city: 'Warszawa', address: 'ul. Krochamlna 59 / U2, Warszawa', award: 'bib', cuisine: 'Kuchnia tradycyjna', lat: 52.23588, lng: 20.988602, website: 'https://wyraj.net/' },
  { id: 'hub-praga', name: 'hub.praga', city: 'Warszawa', address: 'Jagiellońska 22/LU1, Warszawa', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 52.2512, lng: 21.035961, website: 'https://hub-praga.pl/' },
  { id: 'kontakt', name: 'kontakt', city: 'Warszawa', address: 'Sandomierska 13, Warszawa', award: 'bib', cuisine: 'Kuchnia śródziemnomorska', lat: 52.207946, lng: 21.019013, website: 'https://kontakt.wine/' },
  { id: 'biblioteka', name: 'Biblioteka', city: 'Wałbrzych', address: 'Zamek Książ, Piastów Śląskich 1, Wałbrzych', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 50.843035, lng: 16.294483, website: 'https://restauracjabiblioteka.pl/' },
  { id: 'baba', name: 'BABA', city: 'Wrocław', address: 'Nożownicza 1D, Wrocław', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 51.112748, lng: 17.031826, website: 'https://baba.wroclaw.pl/' },
  { id: 'ida-kuchnia-i-wino', name: 'IDA kuchnia i wino', city: 'Wrocław', address: 'Hotel Jazz, ul. Łazienna 4, Wrocław', award: 'bib', cuisine: 'Kuchnia regionalna', lat: 51.112499, lng: 17.02906, website: 'https://idakuchniaiwino.pl/' },
  { id: 'most', name: 'Most', city: 'Wrocław', address: 'Księcia Witolda 1, Wrocław', award: '1*', cuisine: 'Kuchnia nowoczesna', lat: 51.114809, lng: 17.031254, website: 'https://miedzy-mostami.pl' },
  { id: 'pijalni', name: 'Pijalni', city: 'Wrocław', address: 'Michała Wrocławczyka 42/1u, Wrocław', award: 'bib', cuisine: 'Kuchnia współczesna', lat: 51.111575, lng: 17.05595, website: 'https://pijalnibistro.pl/' },
  { id: 'tarasowa', name: 'Tarasowa', city: 'Wrocław', address: 'The Centennial Hall Complex Wroclaw Congress Centre ul. Wystawowa 1, Wrocław', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 51.10808, lng: 17.077607, website: 'https://restauracjatarasowa.pl/' },
  { id: 'stary-niedzwiedz', name: 'Stary Niedźwiedź', city: 'Zakopane', address: 'Strążyska 33A, Zakopane', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 49.28053, lng: 19.942458, website: 'https://www.instagram.com/staryniedzwiedz.zakopane/' },
  { id: 'acanti', name: 'Acanti', city: 'Łódź', address: 'Hotel Traugutta 12, Gen. Romualda Traugutta 12, Łódź', award: 'bib', cuisine: 'Kuchnia nowoczesna', lat: 51.769088, lng: 19.459989, website: 'https://www.acanti.com.pl' },
];

export interface RestaurantIngestResult {
  id: string;
  status: 'ok' | 'error';
  postId?: string;
  reason?: string;
}

const RESTAURANT_TAGS_JSON = JSON.stringify(['restauracje']);
const RESTAURANT_LOOKUP_CHUNK = 90;
const RESTAURANT_BATCH_SIZE = 50;

async function loadExistingChunk(
  db: D1Database,
  chunk: string[],
  existing: Map<string, string>,
): Promise<void> {
  const ph = chunk.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT id, external_id FROM posts WHERE external_id IN (${ph})`)
    .bind(...chunk)
    .all<{ id: string; external_id: string }>();
  for (const row of results ?? []) existing.set(row.external_id, row.id);
}

async function findExistingRestaurantIds(
  db: D1Database,
  externalIds: string[],
): Promise<Map<string, string>> {
  const existing = new Map<string, string>();
  for (let i = 0; i < externalIds.length; i += RESTAURANT_LOOKUP_CHUNK) {
    await loadExistingChunk(db, externalIds.slice(i, i + RESTAURANT_LOOKUP_CHUNK), existing);
  }
  return existing;
}

function prepareRestaurantUpsert(
  db: D1Database,
  userId: string,
  r: RestaurantEntry,
  postId: string,
  externalId: string,
  isUpdate: boolean,
  createdAt: number,
): D1PreparedStatement {
  const description = `${r.name} — ${r.cuisine} · ${r.address}`;
  const geoTile = geoTileId(r.lat, r.lng);
  if (isUpdate) {
    return db
      .prepare(
        `UPDATE posts
         SET type = ?,
             lat = CASE WHEN geo_locked = 1 THEN lat ELSE ? END,
             lng = CASE WHEN geo_locked = 1 THEN lng ELSE ? END,
             geo_tile = CASE WHEN geo_locked = 1 THEN geo_tile ELSE ? END,
             description = CASE WHEN geo_locked = 1 OR time_locked = 1 THEN description ELSE ? END,
             media_key = COALESCE(?, media_key),
             thumb_key = COALESCE(?, thumb_key),
             external_media_url = NULL,
             external_thumb_url = NULL,
             is_sponsored = 0,
             category = ?,
             link_url = ?,
             created_at = ?,
             external_id = ?,
             status = CASE WHEN status = '${STATUS_REJECTED}' THEN status ELSE ? END,
             is_sold_out = CASE WHEN sold_out_locked = 1 THEN is_sold_out ELSE 0 END,
             event_date = NULL,
             showtimes = CASE WHEN time_locked = 1 THEN showtimes ELSE NULL END,
             showtime_booking = CASE WHEN time_locked = 1 THEN showtime_booking ELSE NULL END,
             tags = CASE WHEN tags_locked = 1 THEN tags ELSE ? END,
             distinction = ?
         WHERE id = ?`,
      )
      .bind(
        POST_TYPE_PHOTO, r.lat, r.lng, geoTile, description, MEDIA_KEY, THUMB_KEY,
        CATEGORY_FOOD, r.website, createdAt, externalId, STATUS_APPROVED,
        RESTAURANT_TAGS_JSON, r.award, postId,
      );
  }
  return db
    .prepare(
      `INSERT INTO posts (
         id, user_id, type, lat, lng, description, status,
         media_key, thumb_key, external_media_url, external_thumb_url,
         created_at, grid_cell_id, is_sponsored, category, link_url,
         source_url, external_id, is_sold_out, event_date, showtimes,
         showtime_booking, tags, partner_id, partner_name, price_pln,
         meta, distinction, geo_tile
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 0, ?, ?, NULL, ?, 0, NULL, NULL, NULL, ?, NULL, NULL, NULL, NULL, ?, ?)`,
    )
    .bind(
      postId, userId, POST_TYPE_PHOTO, r.lat, r.lng, description, STATUS_APPROVED,
      MEDIA_KEY, THUMB_KEY, createdAt, gridCellId(r.lat, r.lng), CATEGORY_FOOD,
      r.website, externalId, RESTAURANT_TAGS_JSON, r.award, geoTile,
    );
}

export async function ingestRestaurants(env: Env): Promise<RestaurantIngestResult[]> {
  const user = await getOrCreateSeedUser(env.DB);
  const createdAt = Date.now();
  const externalIds = RESTAURANTS.map((r) => `restaurant-${r.id}`);
  const existingByExt = await findExistingRestaurantIds(env.DB, externalIds);

  const planned = RESTAURANTS.map((r) => {
    const externalId = `restaurant-${r.id}`;
    const existingId = existingByExt.get(externalId);
    const postId = existingId ?? nanoid(24);
    const stmt = prepareRestaurantUpsert(env.DB, user.id, r, postId, externalId, Boolean(existingId), createdAt);
    return { id: r.id, postId, stmt };
  });

  const results: RestaurantIngestResult[] = [];
  for (let i = 0; i < planned.length; i += RESTAURANT_BATCH_SIZE) {
    const chunk = planned.slice(i, i + RESTAURANT_BATCH_SIZE);
    await env.DB.batch(chunk.map((item) => item.stmt));
    results.push(...chunk.map((item) => ({ id: item.id, status: 'ok' as const, postId: item.postId })));
  }
  return results;
}
