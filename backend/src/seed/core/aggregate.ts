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

function mergeCandidateGroup(arr: SeedCandidate[]): SeedCandidate {
  if (arr.length === 1) return arr[0];
  arr.sort((a, b) => a.startMs - b.startMs);
  const winner = arr[0];
  const times = new Set<string>();
  const bookings = new Map<string, ShowtimeBooking>();
  let price: number | null = null;
  let rawRankScore: number | undefined;
  let rawSignalFlags: number | undefined;
  let providerFirstSeenMs: number | null | undefined;
  for (const m of arr) {
    addMemberTimes(times, m);
    addMemberBookings(bookings, times, m);
    price = minKnownPrice(price, m.price);
    rawRankScore = maxRawScore(rawRankScore, m.rawRankScore);
    rawSignalFlags = orSignalFlags(rawSignalFlags, m.rawSignalFlags);
    providerFirstSeenMs = minFirstSeenMs(providerFirstSeenMs, m.providerFirstSeenMs);
  }
  const sortedBookings = [...bookings.values()].sort(compareBookingTime);
  winner.times = [...times].sort();
  winner.showtimeBooking = sortedBookings.length > 0 ? sortedBookings : undefined;
  winner.price = price;
  winner.isSoldOut = arr.every((m) => m.isSoldOut);
  if (rawRankScore !== undefined) winner.rawRankScore = rawRankScore;
  if (rawSignalFlags !== undefined) winner.rawSignalFlags = rawSignalFlags;
  if (providerFirstSeenMs !== undefined) winner.providerFirstSeenMs = providerFirstSeenMs;
  return winner;
}

export function aggregateDayCandidates(cands: SeedCandidate[]): SeedCandidate[] {
  if (cands.length < 2) return cands;
  const groups = new Map<string, SeedCandidate[]>();
  for (const c of cands) addCandidateToGroup(groups, c);
  return [...groups.values()].map(mergeCandidateGroup);
}
