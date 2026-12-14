import { CONFIG } from '../config/index';

export interface UsageEvent {
  name: string;
  params?: Record<string, string | number>;
}

export function buildGa4Payload(events: UsageEvent[], clientId: string): Record<string, unknown> {
  return {
    client_id: clientId,
    events: events.map((e) => ({
      name: e.name,
      params: { ...(e.params ?? {}) },
    })),
  };
}

export async function sendGa4Events(env: Env, events: UsageEvent[], clientId: string): Promise<void> {
  if (events.length === 0) return;
  const secret = env.GA4_API_SECRET;
  if (!secret) return;
  const cfg = CONFIG.analytics.ga4;
  const url = `${cfg.endpoint}?measurement_id=${cfg.measurementId}&api_secret=${secret}`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildGa4Payload(events, clientId)),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (e) {
    console.error(`ga4 send failed: ${(e as Error).message}`);
  }
}

let cachedDay = '';
let cachedSalt = '';
let cachedClientId = '';

async function deriveDailyClientId(salt: string, day: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(day));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const a = BigInt(`0x${hex.slice(0, 16)}`);
  const b = BigInt(`0x${hex.slice(16, 32)}`);
  return `${a}.${b}`;
}

// GA4 requires client_id; a daily HMAC counts anonymous totals without tracking devices.
export async function anonymousClientId(env: Env, now = Date.now()): Promise<string> {
  const salt = env.ANALYTICS_SALT ?? 'panperyskop';
  const day = new Date(now).toISOString().slice(0, 10);
  if (day === cachedDay && salt === cachedSalt) return cachedClientId;
  cachedClientId = await deriveDailyClientId(salt, day);
  cachedDay = day;
  cachedSalt = salt;
  return cachedClientId;
}
