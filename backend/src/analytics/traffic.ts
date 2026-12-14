export type ClientSurface = 'ios_app' | 'web' | 'bot';
export type HumanClientSurface = Exclude<ClientSurface, 'bot'>;

export interface TrafficHeaders {
  purpose?: string;
  secPurpose?: string;
  xPurpose?: string;
}

const PREFETCH_PURPOSE_RE = /\b(prefetch|prerender|preview)\b/i;

const BOT_CRAWLER_RE =
  /bot|crawler|spider|slurp|scraper|headless|phantomjs|playwright|puppeteer|selenium|webdriver|cypress|lighthouse|pagespeed|gtmetrix|pingdom|censys|expanse|palo\s*alto|shodan|zgrab|masscan|nikto|nuclei|sqlmap|wpscan|netcraft|internetmeasurement|leakix|onyphe|binaryedge|ahrefs|semrush|yandex|baidu|sogou|exabot|ia_archiver|dataforseo|barkrowler|anthropic-ai|meta-externalagent|monitoring|uptime|healthcheck/i;

const PREVIEW_CLIENT_RE =
  /facebookexternalhit|facebot|whatsapp|telegram|slack-imgproxy|embedly|vkshare|skypeuripreview|preview|pinterest|viber|kakaotalk/i;

const HTTP_LIBRARY_RE =
  /curl|wget|python|pycurl|aiohttp|urllib|go-http-client|apache-httpclient|okhttp|axios|node-fetch|undici|libwww-perl|lwp-|guzzle|scrapy|httpie|insomnia|postman|dalvik|^(?:node|java|ruby|php|requests|got|httpx|nmap)(?:\/|\s|$)/i;

// iPhone OS 13_2_3 is the default Chrome DevTools / Puppeteer mobile emulation UA used by scrapers.
const SPOOFED_AGENT_RE =
  /iPhone OS 13_2_3\b|^Mozilla\/[45]\.0$|https?:\/\/|Chrome\/[1-7]\d\.|MSIE [5-8]\.|^PanPeryskop-seed\/|^PanPeryskop\/.*(?:seed|contact:)/i;

const IOS_APP_AGENT_RE = /^PanPeryskop\/\S+/i;

export function extractTrafficHeaders(req: { header(name: string): string | undefined }): TrafficHeaders {
  return {
    purpose: req.header('purpose'),
    secPurpose: req.header('sec-purpose'),
    xPurpose: req.header('x-purpose'),
  };
}

function isPrefetchOrPreview(headers: TrafficHeaders | undefined): boolean {
  if (!headers) return false;
  const values = [headers.purpose, headers.secPurpose, headers.xPurpose];
  return values.some((value) => typeof value === 'string' && PREFETCH_PURPOSE_RE.test(value));
}

function isKnownBotAgent(ua: string): boolean {
  return BOT_CRAWLER_RE.test(ua) || PREVIEW_CLIENT_RE.test(ua) || HTTP_LIBRARY_RE.test(ua);
}

function isSpoofedOrScriptAgent(ua: string): boolean {
  return SPOOFED_AGENT_RE.test(ua);
}

export function classifyClientSurface(
  userAgent: string | undefined,
  headers?: TrafficHeaders,
): ClientSurface {
  if (isPrefetchOrPreview(headers)) return 'bot';
  const trimmed = userAgent?.trim() ?? '';
  if (!trimmed) return 'bot';
  if (isKnownBotAgent(trimmed) || isSpoofedOrScriptAgent(trimmed)) return 'bot';
  if (IOS_APP_AGENT_RE.test(trimmed)) return 'ios_app';
  return 'web';
}

export function isBotTraffic(
  userAgent: string | undefined,
  headers?: TrafficHeaders,
): boolean {
  return classifyClientSurface(userAgent, headers) === 'bot';
}
