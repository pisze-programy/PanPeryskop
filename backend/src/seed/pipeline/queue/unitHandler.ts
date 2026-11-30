import { CONFIG } from '../../../config/index';
import { enabledProviders } from '../../providers';
import { ProviderId, SeedContext, SeedCandidate } from '../../core/types';
import { warsawMidnightMs, warsawDateOf, eventCreatedAtMs, eventDayEndMs } from '../../core/dates';
import { ClaimedUnit, claimUnit, completeUnit, countOpenUnitsForDay, failUnit, unitWindowDays } from './units';
import { writeRawRows } from './raw';
import { VenueSession } from '../../venues/venueStore';
import { parseCandidate } from '../../core/candidate';

// Cap work per invocation so one wake cannot exceed Worker execution budgets.
const MAX_UNITS_PER_INVOCATION = 25;

async function runUnitSafely(env: Env, unit: ClaimedUnit): Promise<void> {
  try {
    await runUnit(env, unit);
  } catch (e) {
    await failUnit(env.DB, unit.id, unit.token, (e as Error).message);
    console.error(`unit ${unit.provider}/${unit.slice} (${unit.day}) failed: ${(e as Error).message}`);
  }
}

async function wakePendingWorkers(env: Env): Promise<void> {
  if (!env.SEED_FETCH_QUEUE) return;
  const pending = await env.DB
    .prepare(`SELECT COUNT(*) AS n FROM seed_units WHERE executor='worker' AND status='pending'`)
    .first<{ n: number }>();
  if ((pending?.n ?? 0) > 0) await env.SEED_FETCH_QUEUE.send({ type: 'unit' });
}

async function claimAndRunOne(env: Env): Promise<boolean> {
  const unit = await claimUnit(env.DB, 'worker');
  if (!unit) return false;
  await runUnitSafely(env, unit);
  return true;
}

export async function handleUnitWake(env: Env): Promise<void> {
  let processed = 0;
  let ran = true;
  while (ran && processed < MAX_UNITS_PER_INVOCATION) {
    ran = await claimAndRunOne(env);
    processed += ran ? 1 : 0;
  }
  if (processed >= MAX_UNITS_PER_INVOCATION) await wakePendingWorkers(env);
}

interface GroupedCandidates {
  byDay: Map<string, SeedCandidate[]>;
  rejected: number;
  outOfWindow: number;
}

function appendCandidate(byDay: Map<string, SeedCandidate[]>, day: string, cand: SeedCandidate): void {
  const existing = byDay.get(day);
  if (existing) {
    existing.push(cand);
    return;
  }
  byDay.set(day, [cand]);
}

function classifyCandidate(
  raw: unknown,
  index: number,
  providerId: ProviderId,
  needsImage: boolean,
  unitDay: string,
  allowed: Set<string>,
  acc: GroupedCandidates,
): void {
  const parsed = parseCandidate(raw, providerId, index, needsImage);
  if (!parsed.ok) {
    acc.rejected += 1;
    return;
  }
  const eventDay = parsed.cand.startMs > 0 ? warsawDateOf(parsed.cand.startMs) : unitDay;
  if (!allowed.has(eventDay)) {
    acc.outOfWindow += 1;
    return;
  }
  appendCandidate(acc.byDay, eventDay, parsed.cand);
}

function groupCandidatesByDay(
  candidates: unknown[],
  unit: ClaimedUnit,
  providerId: ProviderId,
  needsImage: boolean,
): GroupedCandidates {
  const allowed = new Set(unitWindowDays(unit));
  const acc: GroupedCandidates = { byDay: new Map(), rejected: 0, outOfWindow: 0 };
  for (let i = 0; i < candidates.length; i++) {
    classifyCandidate(candidates[i], i, providerId, needsImage, unit.day, allowed, acc);
  }
  return acc;
}

async function wakeFinalizeForDay(env: Env, eventDay: string, batchId: string): Promise<void> {
  if (!env.SEED_FETCH_QUEUE) return;
  const open = await countOpenUnitsForDay(env.DB, eventDay);
  if (open === 0) await env.SEED_FETCH_QUEUE.send({ type: 'finalize', day: eventDay, batchId });
}

async function wakeFinalizeDays(env: Env, unit: ClaimedUnit): Promise<void> {
  for (const eventDay of unitWindowDays(unit)) {
    await wakeFinalizeForDay(env, eventDay, unit.batch_id);
  }
}

async function tryWakeFinalizeDays(env: Env, unit: ClaimedUnit): Promise<void> {
  try {
    await wakeFinalizeDays(env, unit);
  } catch (e) {
    console.error(`finalize wake failed for unit ${unit.id}: ${(e as Error).message}`);
  }
}

async function runUnit(env: Env, unit: ClaimedUnit): Promise<void> {
  const provider = enabledProviders().find((p) => p.id === unit.provider);
  if (!provider) throw new Error(`unknown provider ${unit.provider}`);
  if (!provider.scopes.includes(unit.slice)) throw new Error(`unknown scope ${unit.slice} for ${unit.provider}`);

  const day = unit.day;
  const ctx: SeedContext = {
    env,
    day,
    dayStart: warsawMidnightMs(day),
    dayEnd: eventDayEndMs(day),
    createdAt: eventCreatedAtMs(day),
    recordBrowserMs: () => {},
  };

  const candidates = await provider.fetchScope(ctx, unit.slice);
  const { byDay, rejected, outOfWindow } = groupCandidatesByDay(
    candidates,
    unit,
    provider.id,
    provider.needsImage !== false,
  );
  if (rejected || outOfWindow) {
    console.log(`unit ${unit.provider}/${unit.slice}: rejected=${rejected} outOfWindow=${outOfWindow}`);
  }

  const venueSession = new VenueSession(env.DB);
  let rowsWritten = 0;
  for (const [eventDay, cands] of byDay) {
    rowsWritten += await writeRawRows(
      env.DB,
      { day: eventDay, batchId: unit.batch_id, unitId: unit.id, provider: unit.provider, candidates: cands },
      CONFIG.queue.d1BatchCap,
      venueSession,
    );
  }

  const ok = await completeUnit(env.DB, unit.id, unit.token, rowsWritten);
  if (!ok) throw new Error('completeUnit failed (lost lease?)');

  await tryWakeFinalizeDays(env, unit);
}
