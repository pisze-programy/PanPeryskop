import { isCinemaSource } from './match';
import { ProviderId } from './types';

export const SIGNAL_PROMOTED = 1;
export const SIGNAL_POPULAR = 2;
export const SIGNAL_TOUR = 4;
export const SIGNAL_FESTIVAL = 8;
export const SIGNAL_NEW_OVERRIDE = 16;

export type StoryBadge = 'popular' | 'featured' | 'new';

export const NEW_BADGE_WINDOW_MS = 72 * 3600 * 1000;

const NEW_BADGE_FUTURE_SKEW_MS = 60_000;
const MAX_RAW_SCORE = 60;
const MAX_CROSS_PROVIDER_BOOST = 30;
const CROSS_PROVIDER_STEP = 18;
const MAX_SHOWTIME_BOOST = 8;
const SHOWTIME_STEP = 4;
const FEATURED_SCORE_THRESHOLD = 30;

export interface SignalBadgeInput {
  rankScore?: number | null;
  signalFlags?: number | null;
  sourcesCount?: number | null;
  firstSeenAt?: number | null;
  isSoldOut?: number | boolean | null;
  source?: string | null;
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function roundRankScore(value: number): number {
  return Math.round(clampRange(value, 0, 100) * 10) / 10;
}

export function sanitizeSignalFlags(flags: number | null | undefined): number {
  if (typeof flags !== 'number' || !Number.isFinite(flags) || flags <= 0) return 0;
  return Math.trunc(flags);
}

export function sanitizeSourcesCount(sourcesCount: number | null | undefined): number {
  if (typeof sourcesCount !== 'number' || !Number.isFinite(sourcesCount) || sourcesCount < 1) return 1;
  return Math.trunc(sourcesCount);
}

export function mergeSignalFlags(rawFlags: number | null | undefined, sourcesCount: number | null | undefined): number {
  const cleanFlags = sanitizeSignalFlags(rawFlags);
  return sanitizeSourcesCount(sourcesCount) >= 2 ? cleanFlags | SIGNAL_POPULAR : cleanFlags;
}

export function computeCombinedRankScore(
  rawScore: number,
  _flags: number,
  sourcesCount: number,
  showtimesCount: number,
): number {
  const base = clampRange(rawScore, 0, MAX_RAW_SCORE);
  const cleanSources = sanitizeSourcesCount(sourcesCount);
  const crossBoost = cleanSources >= 2 ? Math.min(MAX_CROSS_PROVIDER_BOOST, (cleanSources - 1) * CROSS_PROVIDER_STEP) : 0;
  const cleanShowtimes = Number.isFinite(showtimesCount) ? Math.trunc(showtimesCount) : 1;
  const showtimeBoost = cleanShowtimes >= 2 ? Math.min(MAX_SHOWTIME_BOOST, (cleanShowtimes - 1) * SHOWTIME_STEP) : 0;
  return roundRankScore(base + crossBoost + showtimeBoost);
}

function isNewFirstSeen(firstSeenAt: number | null | undefined, nowMs: number): boolean {
  if (typeof firstSeenAt !== 'number' || !Number.isFinite(firstSeenAt) || firstSeenAt <= 0) return false;
  return nowMs - firstSeenAt <= NEW_BADGE_WINDOW_MS && firstSeenAt <= nowMs + NEW_BADGE_FUTURE_SKEW_MS;
}

export function badgesFromSignals(input: SignalBadgeInput, nowMs = Date.now()): StoryBadge[] {
  if (input.isSoldOut) return [];
  if (input.source && isCinemaSource(input.source as ProviderId)) return [];
  const flags = sanitizeSignalFlags(input.signalFlags);
  if (sanitizeSourcesCount(input.sourcesCount) >= 2 || (flags & SIGNAL_POPULAR) !== 0) return ['popular'];
  const rankScore = typeof input.rankScore === 'number' && Number.isFinite(input.rankScore) ? input.rankScore : 0;
  if ((flags & (SIGNAL_PROMOTED | SIGNAL_FESTIVAL)) !== 0 || rankScore >= FEATURED_SCORE_THRESHOLD) return ['featured'];
  if (isNewFirstSeen(input.firstSeenAt, nowMs)) return ['new'];
  return [];
}
