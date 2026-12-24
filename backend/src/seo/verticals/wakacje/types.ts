import type { HolidaySourceHost } from '../../../config/holidayProviders';
import type { BoardGroup, HolidayOfferWire, HolidayV2SeoSummary } from '../../../config/holidays';
import type { WakacjeAirportMeta, WakacjeThemeId } from './grammar';

export interface BoardPriceSummary {
  group: BoardGroup;
  count: number;
  minPrice: number;
}

export interface MonthPriceSummary {
  yearMonth: string;
  monthNumber: number;
  count: number;
  minPrice: number;
}

export interface ThemeSummary {
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  verifiedDropCount: number;
  months: MonthPriceSummary[];
  boards: BoardPriceSummary[];
  countries: CountrySummary[];
}

export interface RegionSummary {
  name: string;
  slug: string;
  countryName: string;
  countrySlug: string;
  key: string;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number;
  maxPrice: number;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  airports: string[];
  months: MonthPriceSummary[];
  boards: BoardPriceSummary[];
}

export interface CountrySummary {
  name: string;
  slug: string;
  curated: boolean;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  months: MonthPriceSummary[];
  boards: BoardPriceSummary[];
  regions: RegionSummary[];
  airports: AirportRouteSummary[];
}

export interface AirportRouteSummary {
  airport: WakacjeAirportMeta;
  countryName: string;
  countrySlug: string;
  key: string;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number;
  maxPrice: number;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  months: MonthPriceSummary[];
  boards: BoardPriceSummary[];
}

export interface AirportSummary {
  airport: WakacjeAirportMeta;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  months: MonthPriceSummary[];
  boards: BoardPriceSummary[];
  countries: AirportRouteSummary[];
}

export interface WakacjeDataset {
  todayIso: string;
  lastmod: string;
  generatedAt: string;
  updatedAtIso: string;
  isLive: boolean;
  isDisabled: boolean;
  disabledMessage: string | null;
  activeOriginCount: number;
  holidaySummary: HolidayV2SeoSummary | null;
  activeSources: readonly HolidaySourceHost[];
  sourcesLabel: string;
  sourcesCommaLabel: string;
  totalOfferCount: number;
  totalHotelCount: number | null;
  allOffers: HolidayOfferWire[];
  overallTopOffers: HolidayOfferWire[];
  overallMonths: MonthPriceSummary[];
  overallBoards: BoardPriceSummary[];
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  verifiedDropCount: number;
  themeOffers: Record<WakacjeThemeId, HolidayOfferWire[]>;
  themeSummaries: Record<WakacjeThemeId, ThemeSummary>;
  airports: AirportSummary[];
  airportByCode: Map<string, AirportSummary>;
  countries: CountrySummary[];
  countryBySlug: Map<string, CountrySummary>;
  publishedCountries: CountrySummary[];
  publishedCountrySlugs: Set<string>;
  publishedRegions: RegionSummary[];
  publishedRegionKeys: Set<string>;
  publishedAirportCountries: AirportRouteSummary[];
  publishedAirportCountryKeys: Set<string>;
}
