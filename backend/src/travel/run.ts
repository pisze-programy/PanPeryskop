import { CONFIG, type TravelRunType } from '../config/index';
import { addDaysWarsaw, todayWarsaw } from '../seed/core/dates';
import { GeoStore } from '../seed/core/geo';
import { TravelEvent, TravelManifest } from './store';

export interface TravelSource {
  id: string;
  fetchDay(day: string, opts: { store?: GeoStore }): Promise<TravelEvent[]>;
  fetchRange?(fromDay: string, toDay: string, opts: { store?: GeoStore }): Promise<TravelEvent[]>;
}

export interface TravelRunOptions {
  runType: TravelRunType;
  store?: GeoStore;
  coveredDays?: Set<string>;
  horizonDays?: number;
}

function buildDaySpan(today: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDaysWarsaw(today, i));
}

function uncoveredFrontierDays(today: string, coveredDays: Set<string>): string[] {
  const count = Math.max(0, CONFIG.travel.backfillDays - CONFIG.travel.replenishDays);
  return Array.from({ length: count }, (_, idx) => addDaysWarsaw(today, CONFIG.travel.replenishDays + idx)).filter(
    (day) => !coveredDays.has(day),
  );
}

function travelDays(runType: TravelRunType, coveredDays?: Set<string>): string[] {
  const today = todayWarsaw();
  const baseCount = runType === 'replenish' ? CONFIG.travel.replenishDays : CONFIG.travel.backfillDays;
  const base = buildDaySpan(today, baseCount);
  if (runType !== 'replenish' || !coveredDays) return base;
  return [...base, ...uncoveredFrontierDays(today, coveredDays)];
}

function addUniqueTravelEvent(event: TravelEvent, seen: Set<string>, out: TravelEvent[]): void {
  if (seen.has(event.externalId)) return;
  seen.add(event.externalId);
  out.push(event);
}

function dedupeTravelEvents(events: TravelEvent[]): TravelEvent[] {
  const seen = new Set<string>();
  const out: TravelEvent[] = [];
  for (const event of events) {
    addUniqueTravelEvent(event, seen, out);
  }
  return out;
}

function refreshWindow(): Set<string> {
  return new Set(buildDaySpan(todayWarsaw(), CONFIG.travel.replenishDays));
}

async function runRangeProvider(source: TravelSource, opts: TravelRunOptions): Promise<TravelManifest> {
  const totalDays = opts.horizonDays ?? CONFIG.travel.backfillDays;
  const days = buildDaySpan(todayWarsaw(), totalDays);
  const raw = await source.fetchRange!(days[0], days[days.length - 1], { store: opts.store });
  return { provider: source.id, runType: opts.runType, days, events: dedupeTravelEvents(raw) };
}

function shouldFetchDay(day: string, coveredDays: Set<string> | undefined, refresh: Set<string> | null): boolean {
  if (!coveredDays?.has(day)) return true;
  return refresh?.has(day) ?? false;
}

export async function runTravelProvider(source: TravelSource, opts: TravelRunOptions): Promise<TravelManifest> {
  if (source.fetchRange) return runRangeProvider(source, opts);
  const { runType, store, coveredDays } = opts;
  const days = travelDays(runType, coveredDays);
  const refresh = runType === 'replenish' ? refreshWindow() : null;
  const pendingDays = days.filter((day) => shouldFetchDay(day, coveredDays, refresh));
  const raw: TravelEvent[] = [];
  for (const day of pendingDays) {
    const dayEvents = await source.fetchDay(day, { store });
    raw.push(...dayEvents);
  }
  return { provider: source.id, runType, days, events: dedupeTravelEvents(raw) };
}
