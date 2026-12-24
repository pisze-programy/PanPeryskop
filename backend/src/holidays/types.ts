import type { HolidaySourceHost } from '../config/holidayProviders';
import type { BoardGroup, HolidayCornerBadge, HolidayDiscountSource } from '../config/holidays';

export {
  HOLIDAY_SOURCE_HOSTS,
  type HolidaySourceHost,
  type HolidaySourceIndex,
} from '../config/holidayProviders';

export {
  BOARD_GROUPS,
  HOLIDAY_CORNER_BADGES,
  HOLIDAY_DISABLED_MESSAGE_DEFAULT,
  HOLIDAY_DISCOUNT_SOURCES,
  type BoardGroup,
  type HolidayCornerBadge,
  type HolidayDiscountSource,
  type HolidayManifestResponse,
  type HolidayOfferWire,
  type HolidayOriginManifestItem,
} from '../config/holidays';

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
  merlinxId?: string | null;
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
  operatorCodes?: readonly string[];
  score: number;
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
