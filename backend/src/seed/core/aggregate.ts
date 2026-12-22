import { SeedCandidate, ShowtimeBooking } from './types';
import { diacriticFold, venueBase } from './match';
import { toWarsawIso, warsawDateOf } from './dates';

function hhmmOf(ms: number): string {
  return toWarsawIso(ms).slice(11, 16);
}

function candidateGroupKey(c: SeedCandidate): string {
  const day = warsawDateOf(c.startMs);
  return `${day}\u0000${diacriticFold(c.title)}\u0000${diacriticFold(venueBase(c.venue))}\u0000${diacriticFold(c.city)}`;
}

function addCandidateToGroup(groups: Map<string, SeedCandidate[]>, cand: SeedCandidate): void {
  const key = candidateGroupKey(cand);
  const arr = groups.get(key);
  if (arr) {
    arr.push(cand);
    return;
  }
  groups.set(key, [cand]);
}

function addMemberTimes(times: Set<string>, member: SeedCandidate): void {
  const list = member.times && member.times.length > 0 ? member.times : [hhmmOf(member.startMs)];
  for (const t of list) times.add(t);
}

function addOneBooking(bookings: Map<string, ShowtimeBooking>, times: Set<string>, booking: ShowtimeBooking): void {
  if (!bookings.has(booking.time)) bookings.set(booking.time, booking);
  times.add(booking.time);
}

function addMemberBookings(bookings: Map<string, ShowtimeBooking>, times: Set<string>, member: SeedCandidate): void {
  for (const b of member.showtimeBooking || []) addOneBooking(bookings, times, b);
}

function minKnownPrice(current: number | null, candidate: number | null | undefined): number | null {
  if (typeof candidate !== 'number') return current;
  if (current === null || candidate < current) return candidate;
  return current;
}

function maxRawScore(current: number | undefined, candidate: number | undefined): number | undefined {
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return current;
  if (current === undefined || candidate > current) return candidate;
  return current;
}

function orSignalFlags(current: number | undefined, candidate: number | undefined): number | undefined {
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return current;
  const clean = candidate > 0 ? Math.trunc(candidate) : 0;
  return current === undefined ? clean : current | clean;
}

function minFirstSeenMs(current: number | null | undefined, candidate: number | null | undefined): number | null | undefined {
  if (typeof candidate !== 'number' || !Number.isFinite(candidate) || candidate <= 0) return current;
  if (typeof current !== 'number' || candidate < current) return candidate;
  return current;
}

function compareBookingTime(a: ShowtimeBooking, b: ShowtimeBooking): number {
  if (a.time < b.time) return -1;
  return a.time > b.time ? 1 : 0;
}

interface MergedGroupFields {
  times: string[];
  showtimeBooking: ShowtimeBooking[] | undefined;
  price: number | null;
  rawRankScore: number | undefined;
  rawSignalFlags: number | undefined;
  providerFirstSeenMs: number | null | undefined;
}

function mergeGroupFields(activeMembers: SeedCandidate[], allMembers: SeedCandidate[]): MergedGroupFields {
  const times = new Set<string>();
  const bookings = new Map<string, ShowtimeBooking>();
  let price: number | null = null;
  for (const m of activeMembers) {
    addMemberTimes(times, m);
    addMemberBookings(bookings, times, m);
    price = minKnownPrice(price, m.price);
  }
  let rawRankScore: number | undefined;
  let rawSignalFlags: number | undefined;
  let providerFirstSeenMs: number | null | undefined;
  for (const m of allMembers) {
    rawRankScore = maxRawScore(rawRankScore, m.rawRankScore);
    rawSignalFlags = orSignalFlags(rawSignalFlags, m.rawSignalFlags);
    providerFirstSeenMs = minFirstSeenMs(providerFirstSeenMs, m.providerFirstSeenMs);
  }
  const sortedBookings = [...bookings.values()].sort(compareBookingTime);
  return {
    times: [...times].sort(),
    showtimeBooking: sortedBookings.length > 0 ? sortedBookings : undefined,
    price,
    rawRankScore,
    rawSignalFlags,
    providerFirstSeenMs,
  };
}

function mergeCandidateGroup(arr: SeedCandidate[]): SeedCandidate {
  if (arr.length === 1) return arr[0];
  arr.sort((a, b) => a.startMs - b.startMs);
  const winner = arr[0];
  const available = arr.filter((m) => m.isSoldOut !== true);
  const activeMembers = available.length > 0 ? available : arr;
  const primaryActive = activeMembers[0];
  const merged = mergeGroupFields(activeMembers, arr);
  // Keep arr[0].externalId stable so selling out an early showtime never duplicates the D1 post.
  const result: SeedCandidate = {
    ...winner,
    startMs: primaryActive.startMs,
    link: primaryActive.link,
    affiliateLink: primaryActive.affiliateLink,
    times: merged.times,
    showtimeBooking: merged.showtimeBooking,
    price: merged.price,
    isSoldOut: available.length === 0,
  };
  if (merged.rawRankScore !== undefined) result.rawRankScore = merged.rawRankScore;
  if (merged.rawSignalFlags !== undefined) result.rawSignalFlags = merged.rawSignalFlags;
  if (merged.providerFirstSeenMs !== undefined) result.providerFirstSeenMs = merged.providerFirstSeenMs;
  return result;
}

export function aggregateDayCandidates(cands: SeedCandidate[]): SeedCandidate[] {
  if (cands.length < 2) return cands;
  const groups = new Map<string, SeedCandidate[]>();
  for (const c of cands) addCandidateToGroup(groups, c);
  return [...groups.values()].map(mergeCandidateGroup);
}
