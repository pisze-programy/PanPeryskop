import type { HolidayRawOffer, HolidaySourceHost } from './types';

export interface HolidayProviderContext {
  todayIso: string;
  fetchImpl?: typeof fetch;
  onOfferBatch: (offers: HolidayRawOffer[]) => void;
  onWafBlock?: (host: HolidaySourceHost, status: number, xIsBot: string | null) => void;
  sleepMs?: (ms: number) => Promise<void>;
}

export interface HolidayProviderResult {
  host: HolidaySourceHost;
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  completedOrigins?: string[];
}

export interface HolidayProvider {
  readonly host: HolidaySourceHost;
  fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult>;
}
