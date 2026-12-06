import { SeedCandidate, ProviderId } from './types';
import { toWarsawIso } from './dates';
import { priorityOf } from '../providers/registry';
import {
  titleTokens,
  crossProviderTitleTokens,
  linkKey,
  isUkrainian,
  venuesMatch,
  containment,
  stemContainment,
  isTba,
  isCinemaSource,
} from './match';
import { mergeTags } from './tags';

function candidatesTitleMatch(
  a: SeedCandidate,
  b: SeedCandidate,
  tokensA: Set<string>,
  tokensB: Set<string>,
  crossA: Set<string>,
  crossB: Set<string>,
): boolean {
  if (a.source === b.source) return containment(tokensA, tokensB, 1.0);
  return stemContainment(crossA, crossB, 0.8);
}

// Canonical-link preference: when several sources carry the same event, the one
// with the LOWEST rank wins — its link/geo becomes canonical. Lower is better.
// Rank lives in the provider registry (single source of truth).
const sourceRank = (s: ProviderId): number => priorityOf(s);

// Dedupe scope is the DAY (not the hour): "godzina może być różna" — providers
// list the same event at slightly different hours.
const dayKey = (startMs: number): string => toWarsawIso(startMs).slice(0, 10);

export function dedupe(events: SeedCandidate[]): SeedCandidate[] {
  // Cinema chains (multikino/cinemacity/helios) are NEVER deduped — show every
  // film the API returns (morning/evening showings, PL/UA, dubbing variants).
  // Their short venue names would also false-positive on the fuzzy venue ratio
  // and collapse distinct cinemas. Only non-cinema sources are deduped.
  const cinema: SeedCandidate[] = [];
  const rest: SeedCandidate[] = [];
  for (const e of events) (isCinemaSource(e.source) ? cinema : rest).push(e);

  const byDay = new Map<string, SeedCandidate[]>();
  for (const e of rest) {
    const k = dayKey(e.startMs);
    const arr = byDay.get(k);
    if (arr) arr.push(e);
    else byDay.set(k, [e]);
  }

  const out: SeedCandidate[] = [...cinema];
  for (const arr of byDay.values()) {
    const n = arr.length;
    const tokensOf = arr.map((e) => titleTokens(e.title, e.venue));
    const crossTokensOf = arr.map((e) => crossProviderTitleTokens(e.title, e.venue));

    const parent = arr.map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    // R1 — same event page (identical link) between non-cinema sources.
    const byLink = new Map<string, number[]>();
    arr.forEach((e, i) => {
      const k = linkKey(e.link);
      if (k) { const l = byLink.get(k) ?? []; l.push(i); byLink.set(k, l); }
    });
    for (const idx of byLink.values()) {
      for (let a = 0; a < idx.length; a++) for (let b = a + 1; b < idx.length; b++) {
        const x = arr[idx[a]], y = arr[idx[b]];
        const bothKnown = !!x.venue.trim() && !!y.venue.trim() && !isTba(x.venue) && !isTba(y.venue);
        if (!bothKnown || venuesMatch(x, y)) union(idx[a], idx[b]);
      }
    }

    // R3 — title containment + venue match. Same-source pairs need IDENTICAL
    // tokens (1.0) — two real concerts of the "przy świecach" series share 0.8
    // and must stay separate.
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
      if (find(a) === find(b)) continue;
      if (
        candidatesTitleMatch(arr[a], arr[b], tokensOf[a], tokensOf[b], crossTokensOf[a], crossTokensOf[b]) &&
        venuesMatch(arr[a], arr[b])
      ) union(a, b);
    }

    // Pick the canonical per group: lowest priority, then the non-UA version,
    // then the earliest start. Winner's hour = earliest in the group.
    const groups = new Map<number, number[]>();
    arr.forEach((_, i) => { const r = find(i); const l = groups.get(r) ?? []; l.push(i); groups.set(r, l); });
    for (const idx of groups.values()) {
      if (idx.length < 2) { out.push(arr[idx[0]]); continue; }
      const members = idx.map((i) => arr[i]).sort((x, y) =>
        sourceRank(x.source) - sourceRank(y.source) ||
        (isUkrainian(x.title) ? 1 : 0) - (isUkrainian(y.title) ? 1 : 0) ||
        x.startMs - y.startMs
      );
      const winner = members[0];
      winner.startMs = Math.min(...members.map((m) => m.startMs));
      // Price survives the merge: the group keeps the cheapest known price. Most
      // sources (going/kupbilecik) carry none, so this is what lets an ebilet
      // price reach the post even when ebilet loses dedupe to a higher-rank source.
      const prices = members.map((m) => m.price).filter((p): p is number => typeof p === 'number');
      if (prices.length > 0) winner.price = Math.min(...prices);
      const mergedTags = mergeTags(members);
      if (mergedTags !== null) winner.tags = mergedTags;
      out.push(winner);
    }
  }
  return out;
}
