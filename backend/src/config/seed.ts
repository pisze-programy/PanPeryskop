const daysAhead = 5;
const intervalDays = 3;

export const seed = {
  deviceId: 'panperyskop-seed',
  window: {
    daysAhead,
    intervalDays,
    refillAhead: daysAhead + intervalDays - 1,
  },
  catalogHorizonDays: 365,
  defaultMaxPush: 8000,
  // Reserve 20,000 D1 rows_written/day under the 80,000 cap for other jobs and co-tenant DBs.
  defaultMaxWriteUnits: 60_000,
  // Cellular and residential proxy routes drop valid responses under tight 10-20s timeouts.
  fetchTimeoutMs: 60_000,
} as const;
