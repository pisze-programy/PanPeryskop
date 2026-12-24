import type {
  HolidayManifestResponse,
  HolidayOfferWire,
  HolidayV2SeoSummary,
} from '../../config/holidays';
import type { CityView } from '../../travel/cities';
import type { TravelEventRow } from '../../travel/reachability';

export type SitemapGroup = 'core' | 'wakacje' | 'loty' | 'citybreak' | 'wydarzenia';

export type ChangeFreq = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';

export interface SeoBreadcrumb {
  label: string;
  href?: string;
}

export interface SeoFaqItem {
  q: string;
  a: string;
}

export interface SeoTableColumn {
  label: string;
  align?: 'left' | 'right' | 'center';
}

export interface SeoTableCellObject {
  text: string;
  href?: string;
  muted?: boolean;
  badge?: string;
}

export type SeoTableCell = string | SeoTableCellObject;

export interface SeoTable {
  caption?: string;
  columns: Array<string | SeoTableColumn>;
  rows: SeoTableCell[][];
}

export interface SeoStat {
  label: string;
  value: string;
  hint?: string;
}

export interface SeoLinkCard {
  title: string;
  href: string;
  meta?: string;
  description?: string;
  badge?: string;
}

export interface SeoCtaConfig {
  campaign: string;
  heading: string;
  body: string;
  buttonLabel?: string;
  qrLabel?: string;
  deepLinkPath?: string;
}

export interface FeedItem {
  title: string;
  path: string;
  summary: string;
  updated: string;
  category?: string;
}

export interface GeneratedPage {
  path: string;
  filePath?: string;
  html?: string;
  text?: string;
  sitemapGroup: SitemapGroup;
  lastmod: string;
  changefreq: ChangeFreq;
  priority: number;
  title: string;
  summary: string;
  section: string;
  feedItem?: FeedItem;
  noindex?: boolean;
}

export interface HolidayOriginSnapshot {
  v: number;
  origin: string;
  gen: string;
  updatedAt: number;
  offers: HolidayOfferWire[];
}

export interface LocalStoryHighlight {
  id: string;
  description: string;
  category: string | null;
  event_date?: string | null;
  created_at: number;
  lat: number;
  lng: number;
  link_url: string | null;
  is_sold_out: boolean;
  showtimes: string[] | null;
  tags: string[] | null;
  source: string | null;
  meta: string | null;
  distinction: string | null;
  media_url?: string | null;
  thumb_url?: string | null;
}

export interface LocalHighlightsSnapshot {
  city: string;
  featured: LocalStoryHighlight[];
  newest: LocalStoryHighlight[];
  generatedAt: number;
}

export interface LocalSearchItem {
  id: string;
  ds: string;
  d: string | null;
  tm: string[];
  tg: string[];
  s: string | null;
  th: string | null;
  so: number;
  rk: number;
  fl: number;
  sc: number;
  fs: number | null;
  lu: string | null;
  ar: string | null;
}

export interface LocalSearchSnapshot {
  city: string;
  v: number;
  generatedAt: number;
  count: number;
  items: LocalSearchItem[];
}

export interface LiveSiteData {
  generatedAt: string;
  mode: 'live' | 'offline';
  holidaysManifest: HolidayManifestResponse | null;
  holidaysByOrigin: Record<string, HolidayOriginSnapshot>;
  holidaySummary?: HolidayV2SeoSummary | null;
  holidaysDisabled?: boolean;
  holidaysDisabledMessage?: string | null;
  travelCities: CityView[];
  travelEvents: TravelEventRow[];
  localHighlightsByCity: Record<string, LocalHighlightsSnapshot>;
  localSearchByCity: Record<string, LocalSearchSnapshot>;
  fetchWarnings: string[];
}

export type VerticalGenerator = (data: LiveSiteData) => GeneratedPage[];

export interface SeoManifestEntry {
  hash: string;
  lastmod: string;
}

export interface SeoManifest {
  version: 1;
  generatedAt: string;
  entries: Record<string, SeoManifestEntry>;
}

export interface BuildOptions {
  outDir: string;
  siteDir?: string;
  apiBase?: string;
  holidaysCdnBase?: string;
  offline?: boolean;
  prevManifestPath?: string;
  generators?: VerticalGenerator[];
  data?: LiveSiteData;
}

export interface BuildReport {
  outDir: string;
  mode: 'live' | 'offline';
  generatedAt: string;
  totalFiles: number;
  totalBytes: number;
  pagesByGroup: Record<SitemapGroup, number>;
  pagesBySection: Record<string, number>;
  warnings: string[];
  manifestPath: string;
}
