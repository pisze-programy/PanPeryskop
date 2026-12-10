import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import { HOLIDAY_AIRPORTS, type HolidayAirportSpec } from '../../../holidays/airports';
import { slugifyPl } from '../../domain/polish';

export interface WakacjeAirportMeta {
  code: string;
  slug: string;
  city: string;
  name: string;
  shortName: string;
  country: string;
  tier: number;
  fromPhrase: string;
  genitive: string;
  wakacjeQueryToken: string;
  flightHref?: string;
}

interface AirportGrammarSeed {
  slug: string;
  shortName: string;
  fromPhrase: string;
  genitive: string;
  wakacjeQueryToken: string;
}

const AIRPORT_GRAMMAR_BY_CODE: Readonly<Record<string, AirportGrammarSeed>> = {
  WAW: { slug: 'z-warszawy', shortName: 'Warszawa', fromPhrase: 'z Warszawy', genitive: 'Warszawy', wakacjeQueryToken: 'z-warszawy-chopin' },
  KTW: { slug: 'z-katowic', shortName: 'Katowice', fromPhrase: 'z Katowic', genitive: 'Katowic', wakacjeQueryToken: 'z-katowic' },
  GDN: { slug: 'z-gdanska', shortName: 'Gdańsk', fromPhrase: 'z Gdańska', genitive: 'Gdańska', wakacjeQueryToken: 'z-gdanska' },
  KRK: { slug: 'z-krakowa', shortName: 'Kraków', fromPhrase: 'z Krakowa', genitive: 'Krakowa', wakacjeQueryToken: 'z-krakowa' },
  WRO: { slug: 'z-wroclawia', shortName: 'Wrocław', fromPhrase: 'z Wrocławia', genitive: 'Wrocławia', wakacjeQueryToken: 'z-wroclawia' },
  POZ: { slug: 'z-poznania', shortName: 'Poznań', fromPhrase: 'z Poznania', genitive: 'Poznania', wakacjeQueryToken: 'z-poznania' },
  BER: { slug: 'z-berlina', shortName: 'Berlin', fromPhrase: 'z Berlina', genitive: 'Berlina', wakacjeQueryToken: 'z-berlina' },
  WMI: { slug: 'z-modlina', shortName: 'Modlin', fromPhrase: 'z Modlina', genitive: 'Modlina', wakacjeQueryToken: 'z-warszawy-modlin' },
  RZE: { slug: 'z-rzeszowa', shortName: 'Rzeszów', fromPhrase: 'z Rzeszowa', genitive: 'Rzeszowa', wakacjeQueryToken: 'z-rzeszowa' },
  LCJ: { slug: 'z-lodzi', shortName: 'Łódź', fromPhrase: 'z Łodzi', genitive: 'Łodzi', wakacjeQueryToken: 'z-lodzi' },
  LUZ: { slug: 'z-lublina', shortName: 'Lublin', fromPhrase: 'z Lublina', genitive: 'Lublina', wakacjeQueryToken: 'z-lublina' },
  RDO: { slug: 'z-radomia', shortName: 'Radom', fromPhrase: 'z Radomia', genitive: 'Radomia', wakacjeQueryToken: 'z-warszawy-radom' },
  BZG: { slug: 'z-bydgoszczy', shortName: 'Bydgoszcz', fromPhrase: 'z Bydgoszczy', genitive: 'Bydgoszczy', wakacjeQueryToken: 'z-bydgoszczy' },
  PRG: { slug: 'z-pragi', shortName: 'Praga', fromPhrase: 'z Pragi', genitive: 'Pragi', wakacjeQueryToken: 'z-pragi' },
  SZZ: { slug: 'z-szczecina', shortName: 'Szczecin', fromPhrase: 'ze Szczecina', genitive: 'Szczecina', wakacjeQueryToken: 'ze-szczecina' },
  IEG: { slug: 'z-zielonej-gory', shortName: 'Zielona Góra', fromPhrase: 'z Zielonej Góry', genitive: 'Zielonej Góry', wakacjeQueryToken: 'z-zielonej-gory' },
  SZY: { slug: 'z-olsztyna', shortName: 'Olsztyn', fromPhrase: 'z Olsztyna', genitive: 'Olsztyna', wakacjeQueryToken: 'z-olsztyna' },
};

const FLIGHT_HREF_BY_IATA: ReadonlyMap<string, string> = new Map(
  FLIGHT_AIRPORT_LINKS.map((item) => [item.iata, `/${item.slug}`]),
);

function buildAirportMeta(spec: HolidayAirportSpec): WakacjeAirportMeta {
  const seed = AIRPORT_GRAMMAR_BY_CODE[spec.code];
  const fallbackSlug = `z-${slugifyPl(spec.city)}`;
  return {
    code: spec.code,
    slug: seed?.slug ?? fallbackSlug,
    city: spec.city,
    name: spec.name,
    shortName: seed?.shortName ?? spec.city,
    country: spec.country,
    tier: spec.tier,
    fromPhrase: seed?.fromPhrase ?? `z lotniska ${spec.name}`,
    genitive: seed?.genitive ?? spec.city,
    wakacjeQueryToken: seed?.wakacjeQueryToken ?? fallbackSlug,
    flightHref: FLIGHT_HREF_BY_IATA.get(spec.code),
  };
}

export const WAKACJE_AIRPORTS: readonly WakacjeAirportMeta[] = HOLIDAY_AIRPORTS.map(buildAirportMeta);

export const WAKACJE_AIRPORT_BY_CODE: ReadonlyMap<string, WakacjeAirportMeta> = new Map(
  WAKACJE_AIRPORTS.map((item) => [item.code, item]),
);

export const WAKACJE_AIRPORT_BY_SLUG: ReadonlyMap<string, WakacjeAirportMeta> = new Map(
  WAKACJE_AIRPORTS.map((item) => [item.slug, item]),
);
