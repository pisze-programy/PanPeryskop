export type BoardGroup = 'all_inclusive' | 'fb' | 'hb' | 'bb' | 'ro' | 'prog';

export type HolidaySourceHost = 'wakacje.pl' | 'tui.pl';

export type HolidayDiscountSource = 'op' | 'hist';

export type HolidayCornerBadge = 'drop' | 'hot' | 'all_inclusive';

export interface HolidayOfferWire {
  id: string;
  h: string;
  c: string;
  r: string;
  o: string;
  s: number;
  rt?: number;
  rc?: number;
  or: string;
  d: string;
  n: number;
  b: BoardGroup;
  bd: string;
  z: number;
  im: string;
  u: string;
  sh: HolidaySourceHost;
  sc: number;
  fl?: number;
  tg?: number;
  dp?: number;
  pp?: number;
  ds?: HolidayDiscountSource;
  bg?: HolidayCornerBadge;
  oc?: number;
  mp?: number;
}

export interface HolidayRawOffer {
  sourceHost: HolidaySourceHost;
  sourceOfferId: string;
  hotelKey: string;
  hotelName: string;
  country: string;
  region: string;
  city: string | null;
  tourOperator: string;
  operatorCode: string;
  stars: number;
  rating5: number | null;
  reviewsCount: number | null;
  originIata: string;
  departureDate: string;
  nights: number;
  boardGroup: BoardGroup;
  boardDesc: string;
  pricePln: number;
  operatorRefPln: number | null;
  imageUrl: string;
  offerUrl: string;
  tagsMask: number;
  flagsMask: number;
  giataCode: string | null;
  regionCluster: string;
}

export interface HolidayScoredOffer extends HolidayRawOffer {
  offerKey: string;
  routeMonthKey: string;
  firstSeenAt: number;
  discountPercent: number | null;
  previousPricePln: number | null;
  discountSource: HolidayDiscountSource | null;
  cornerBadge: HolidayCornerBadge | null;
  operatorCount: number;
  maxOperatorPricePln: number | null;
  score: number;
}

export interface HolidayOriginManifestItem {
  code: string;
  city: string;
  name: string;
  country: string;
  tier: number;
  gen: string;
  etag: string;
  offerCount: number;
  updatedAt: number;
}

export interface HolidayManifestResponse {
  v: number;
  enabled: boolean;
  disabledMessage: string | null;
  updatedAt: number;
  origins: HolidayOriginManifestItem[];
}

export interface HolidaySnapshotMetaRow {
  origin_code: string;
  active_generation: string;
  previous_generation: string | null;
  etag: string;
  schema_version: number;
  offer_count: number;
  chunk_count: number;
  raw_bytes: number;
  source_updated_at: number;
  updated_at: number;
  enabled: number;
  disabled_message: string | null;
  commits_today: number;
  commits_utc_day: string;
}

export interface HolidaySnapshotChunkRow {
  origin_code: string;
  generation: string;
  chunk_idx: number;
  offer_count: number;
  raw_bytes: number;
  payload: string;
  created_at: number;
}

export const BOARD_GROUPS: ReadonlySet<BoardGroup> = new Set([
  'all_inclusive',
  'fb',
  'hb',
  'bb',
  'ro',
  'prog',
]);

export const HOLIDAY_SOURCE_HOSTS: ReadonlySet<HolidaySourceHost> = new Set([
  'wakacje.pl',
  'tui.pl',
]);

export const HOLIDAY_CORNER_BADGES: ReadonlySet<HolidayCornerBadge> = new Set([
  'drop',
  'hot',
  'all_inclusive',
]);

export const HOLIDAY_DISCOUNT_SOURCES: ReadonlySet<HolidayDiscountSource> = new Set([
  'op',
  'hist',
]);

export const HOLIDAY_DISABLED_MESSAGE_DEFAULT = 'Moduł Wycieczki jest chwilowo niedostępny.';
