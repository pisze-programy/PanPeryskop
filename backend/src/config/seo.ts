export const API_HOSTNAME = 'api.panperyskop.app';
export const CONTACT_EMAIL = 'kontakt@panperyskop.app';
export const APP_STORE_ID = '6803138750';
export const APP_STORE_URL = `https://apps.apple.com/pl/app/pan-peryskop/id${APP_STORE_ID}`;

export const ROBOTS_DISALLOW = ['/r/', '/admin/', '/auth/', '/media/', '/plan/json/'] as const;

export const ROBOTS_AGENTS = [
  '*',
  'Googlebot',
  'Google-Extended',
  'Bingbot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Applebot',
  'Applebot-Extended',
] as const;

export interface FlightAirportLink {
  id: string;
  iata: string;
  name: string;
  genitive: string;
  slug: string;
}

export const FLIGHT_AIRPORT_LINKS: readonly FlightAirportLink[] = [
  { id: 'warszawa', iata: 'WAW', name: 'Warszawa', genitive: 'Warszawy', slug: 'tanie-loty-z-warszawy' },
  { id: 'modlin', iata: 'WMI', name: 'Modlin', genitive: 'Modlina', slug: 'tanie-loty-z-modlina' },
  { id: 'krakow', iata: 'KRK', name: 'Kraków', genitive: 'Krakowa', slug: 'tanie-loty-z-krakowa' },
  { id: 'katowice', iata: 'KTW', name: 'Katowice', genitive: 'Katowic', slug: 'tanie-loty-z-katowic' },
  { id: 'gdansk', iata: 'GDN', name: 'Gdańsk', genitive: 'Gdańska', slug: 'tanie-loty-z-gdanska' },
  { id: 'wroclaw', iata: 'WRO', name: 'Wrocław', genitive: 'Wrocławia', slug: 'tanie-loty-z-wroclawia' },
  { id: 'poznan', iata: 'POZ', name: 'Poznań', genitive: 'Poznania', slug: 'tanie-loty-z-poznania' },
  { id: 'rzeszow', iata: 'RZE', name: 'Rzeszów', genitive: 'Rzeszowa', slug: 'tanie-loty-z-rzeszowa' },
  { id: 'szczecin', iata: 'SZZ', name: 'Szczecin', genitive: 'Szczecina', slug: 'tanie-loty-z-szczecina' },
  { id: 'lodz', iata: 'LCJ', name: 'Łódź', genitive: 'Łodzi', slug: 'tanie-loty-z-lodzi' },
  { id: 'lublin', iata: 'LUZ', name: 'Lublin', genitive: 'Lublina', slug: 'tanie-loty-z-lublina' },
  { id: 'bydgoszcz', iata: 'BZG', name: 'Bydgoszcz', genitive: 'Bydgoszczy', slug: 'tanie-loty-z-bydgoszczy' },
  { id: 'radom', iata: 'RDO', name: 'Radom', genitive: 'Radomia', slug: 'tanie-loty-z-radomia' },
  { id: 'olsztyn', iata: 'SZY', name: 'Olsztyn', genitive: 'Olsztyna', slug: 'tanie-loty-z-olsztyna' },
];

export function requestHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function isApiHostname(url: string): boolean {
  return requestHostname(url) === API_HOSTNAME;
}

function renderRobotsAgentBlock(agent: string): string {
  const disallows = ROBOTS_DISALLOW.map((path) => `Disallow: ${path}`).join('\n');
  return `User-agent: ${agent}\n${disallows}\nAllow: /`;
}

export function renderApiRobotsTxt(): string {
  return 'User-agent: *\nDisallow: /\n';
}

export function renderPublicRobotsTxt(publicBase: string): string {
  const blocks = ROBOTS_AGENTS.map(renderRobotsAgentBlock).join('\n\n');
  return `${blocks}\n\nSitemap: ${publicBase}/sitemap.xml\n`;
}

export function fromAirportPhrase(airport: FlightAirportLink): string {
  return airport.iata === 'SZZ' ? `ze ${airport.genitive}` : `z ${airport.genitive}`;
}

export function holidayPathForAirport(airport: FlightAirportLink): string {
  return `/wakacje/${airport.slug.replace(/^tanie-loty-/, '')}`;
}
