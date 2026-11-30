import { CONFIG, type TravelRunType } from '../config/index';
import { GeoStore } from '../seed/core/geo';
import { todayWarsaw, addDaysWarsaw } from '../seed/core/dates';
import { TravelManifest, TravelEvent } from './store';

export interface TravelSource {
  id: string;
  fetchDay(day: string, opts: { store?: GeoStore }): Promise<TravelEvent[]>;
}

export interface TravelRunOptions {
  runType: TravelRunType;
  store?: GeoStore;
  coveredDays?: Set<string>;
}

/**
 * Days to fetch. Backfill: today..today+89. Replenish: refresh today..today+6 PLUS
 * any still-uncovered days beyond the window (up to +89), so the rolling frontier
 * keeps advancing each week instead of the far days going stale.
 */
function travelDays(runType: TravelRunType, coveredDays?: Set<string>): string[] {
  const today = todayWarsaw();
  const refresh = runType === 'replenish' ? CONFIG.travel.replenishDays - 1 : CONFIG.travel.backfillDays - 1;
  const out: string[] = [];
  for (let i = 0; i <= refresh; i++) out.push(addDaysWarsaw(today, i));
  if (runType === 'replenish' && coveredDays) {
    for (let i = CONFIG.travel.replenishDays; i < CONFIG.travel.backfillDays; i++) {
      const day = addDaysWarsaw(today, i);
      if (!coveredDays.has(day)) out.push(day);
    }
  }
  return out;
}

export async function runTravelProvider(source: TravelSource, opts: TravelRunOptions): Promise<TravelManifest> {
  const { runType, store, coveredDays } = opts;
  const days = travelDays(runType, coveredDays);
  const refresh = runType === 'replenish' ? refreshWindow() : null;
  const events: TravelEvent[] = [];
  const seen = new Set<string>();
  for (const day of days) {
    if (coveredDays?.has(day) && !refresh?.has(day)) continue;
    for (const e of await source.fetchDay(day, { store })) {
      if (seen.has(e.externalId)) continue;
      seen.add(e.externalId);
      events.push(e);
    }
  }
  return { provider: source.id, runType, days, events };
}

/** The near window a replenish run always refetches, covered or not. */
function refreshWindow(): Set<string> {
  const today = todayWarsaw();
  const out = new Set<string>();
  for (let i = 0; i < CONFIG.travel.replenishDays; i++) out.add(addDaysWarsaw(today, i));
  return out;
}