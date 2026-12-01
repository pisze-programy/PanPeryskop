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
  defaultMaxPush: 4000,
  // Cellular and residential proxy routes drop valid responses under tight 10-20s timeouts.
  fetchTimeoutMs: 60_000,
} as const;
