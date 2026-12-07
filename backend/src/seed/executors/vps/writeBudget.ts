import type { DatabaseSync } from 'node:sqlite';
import { getLocalMeta, getReconcilePushedOnUtcDay, setLocalMeta, type LocalDbHandle } from './localDb';

export const D1_WRITE_WEIGHT = {
  insert: 7,
  update: 11,
  reject: 5,
  signal: 1,
} as const;

export type UpsertWriteWeight = typeof D1_WRITE_WEIGHT.insert | typeof D1_WRITE_WEIGHT.update;

export const META_RECONCILE_WRITE_UNITS_UTC_DAY = 'reconcile_write_units_utc_day';
export const META_RECONCILE_WRITE_UNITS_TODAY = 'reconcile_write_units_today';

export interface UpsertRowProvenance {
  post_id?: string | null;
  pushed_hash?: string | null;
  pushed_at?: number | null;
}

export interface WriteBudget {
  readonly limitUnits: number;
  readonly usedUnits: number;
  readonly remainingUnits: number;
  canConsume(units: number): boolean;
  remainingFor(weight: number): number;
  consume(weight: number, count?: number): boolean;
  consumeInsert(count?: number): boolean;
  consumeUpdate(count?: number): boolean;
  consumeReject(count?: number): boolean;
  consumeSignal(count?: number): boolean;
  recordActual(units: number): void;
  sliceFor<T>(items: readonly T[], weight: number): { allowed: T[]; deferred: T[] };
}

function normalizeUnits(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function isKnownExisting(row: UpsertRowProvenance): boolean {
  return (
    (row.post_id !== undefined && row.post_id !== null) ||
    (row.pushed_hash !== undefined && row.pushed_hash !== null) ||
    (row.pushed_at !== undefined && row.pushed_at !== null)
  );
}

function isKnownNeverPushed(row: UpsertRowProvenance): boolean {
  return row.post_id === null && row.pushed_hash === null && row.pushed_at === null;
}

export function upsertWriteWeight(row?: UpsertRowProvenance | null): UpsertWriteWeight {
  if (!row || isKnownExisting(row)) return D1_WRITE_WEIGHT.update;
  return isKnownNeverPushed(row) ? D1_WRITE_WEIGHT.insert : D1_WRITE_WEIGHT.update;
}

export function upsertChunkWriteUnits(
  plannedWeights: readonly number[],
  res: { inserted?: number; updated?: number },
): number {
  if (typeof res.inserted === 'number' && typeof res.updated === 'number') {
    return (
      normalizeUnits(res.inserted) * D1_WRITE_WEIGHT.insert +
      normalizeUnits(res.updated) * D1_WRITE_WEIGHT.update
    );
  }
  return plannedWeights.reduce((sum, weight) => sum + normalizeUnits(weight), 0);
}

export function rejectChunkWriteUnits(chunkLength: number, res: { rejected?: number }): number {
  const count = typeof res.rejected === 'number' ? normalizeUnits(res.rejected) : normalizeUnits(chunkLength);
  return count * D1_WRITE_WEIGHT.reject;
}

export function signalChunkWriteUnits(
  chunkLength: number,
  res: { updated?: number; rowsWritten?: number },
): number {
  const byUpdated = typeof res.updated === 'number' ? normalizeUnits(res.updated) * D1_WRITE_WEIGHT.signal : null;
  const byRowsWritten = typeof res.rowsWritten === 'number' ? normalizeUnits(res.rowsWritten) : null;
  if (byUpdated !== null && byRowsWritten !== null) return Math.max(byUpdated, byRowsWritten);
  if (byUpdated !== null) return byUpdated;
  if (byRowsWritten !== null) return byRowsWritten;
  return normalizeUnits(chunkLength) * D1_WRITE_WEIGHT.signal;
}

export function createWriteBudget(limitUnits: number, initialUsedUnits = 0): WriteBudget {
  const limit = normalizeUnits(limitUnits);
  let used = normalizeUnits(initialUsedUnits);

  const remaining = (): number => Math.max(0, limit - used);

  const canConsume = (units: number): boolean => {
    if (!Number.isFinite(units) || units < 0) return false;
    if (units === 0) return true;
    return used + units <= limit;
  };

  const remainingFor = (weight: number): number => {
    if (!Number.isFinite(weight) || weight <= 0) return 0;
    return Math.floor(remaining() / weight);
  };

  const consume = (weight: number, count = 1): boolean => {
    if (!Number.isInteger(count) || count < 0) return false;
    if (!Number.isFinite(weight) || weight <= 0) return false;
    if (count === 0) return true;
    const cost = weight * count;
    if (used + cost > limit) return false;
    used += cost;
    return true;
  };

  const recordActual = (units: number): void => {
    used += normalizeUnits(units);
  };

  const sliceFor = <T>(items: readonly T[], weight: number): { allowed: T[]; deferred: T[] } => {
    const maxItems = remainingFor(weight);
    return { allowed: items.slice(0, maxItems), deferred: items.slice(maxItems) };
  };

  return {
    get limitUnits() {
      return limit;
    },
    get usedUnits() {
      return used;
    },
    get remainingUnits() {
      return remaining();
    },
    canConsume,
    remainingFor,
    consume,
    consumeInsert: (count = 1) => consume(D1_WRITE_WEIGHT.insert, count),
    consumeUpdate: (count = 1) => consume(D1_WRITE_WEIGHT.update, count),
    consumeReject: (count = 1) => consume(D1_WRITE_WEIGHT.reject, count),
    consumeSignal: (count = 1) => consume(D1_WRITE_WEIGHT.signal, count),
    recordActual,
    sliceFor,
  };
}

function unwrapSqlite(target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync): DatabaseSync {
  return 'sqlite' in target ? target.sqlite : target;
}

function runMetaTransaction(sqlite: DatabaseSync, fn: () => void): void {
  sqlite.exec('BEGIN');
  try {
    fn();
    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

export function getReconcileWriteUnitsOnUtcDay(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  utcDay: string,
): number {
  const sqlite = unwrapSqlite(target);
  const storedDay = getLocalMeta(sqlite, META_RECONCILE_WRITE_UNITS_UTC_DAY);
  if (storedDay === utcDay) {
    return normalizeUnits(Number(getLocalMeta(sqlite, META_RECONCILE_WRITE_UNITS_TODAY) ?? '0'));
  }
  // Fall back to worst-case update weight for pushes written before unit tracking existed.
  return getReconcilePushedOnUtcDay(sqlite, utcDay) * D1_WRITE_WEIGHT.update;
}

export function recordReconcileWriteUnits(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  utcDay: string,
  addedUnits: number,
  nowMs = Date.now(),
): number {
  const sqlite = unwrapSqlite(target);
  const storedDay = getLocalMeta(sqlite, META_RECONCILE_WRITE_UNITS_UTC_DAY);
  const current = getReconcileWriteUnitsOnUtcDay(sqlite, utcDay);
  const added = normalizeUnits(addedUnits);
  if (added === 0 && storedDay === utcDay) return current;
  const nextTotal = current + added;
  runMetaTransaction(sqlite, () => {
    setLocalMeta(sqlite, META_RECONCILE_WRITE_UNITS_UTC_DAY, utcDay, nowMs);
    setLocalMeta(sqlite, META_RECONCILE_WRITE_UNITS_TODAY, String(nextTotal), nowMs);
  });
  return nextTotal;
}
