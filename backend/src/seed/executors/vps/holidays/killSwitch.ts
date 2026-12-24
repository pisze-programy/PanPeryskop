import { HOLIDAY_DISABLED_MESSAGE_DEFAULT } from '../../../../config/holidays';
import { logHolidays } from './log';
import type { HolidaysJobOptions, WorkerKillSwitchStatus } from './types';

const WORKER_TIMEOUT_MS = 30_000;
const META_ORIGIN_CODE = 'META';

export interface WorkerStateOriginRow {
  origin_code?: string;
  offer_count?: number;
  enabled?: number;
  disabled_message?: string | null;
}

export interface WorkerStateResponse {
  enabledEnv?: boolean;
  enabled?: boolean;
  disabledMessage?: string | null;
  origins?: WorkerStateOriginRow[];
}

function normalizeDisabledMessage(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : HOLIDAY_DISABLED_MESSAGE_DEFAULT;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseWorkerStateForKillSwitch(
  body: WorkerStateResponse,
): WorkerKillSwitchStatus {
  if (body.enabledEnv === false) {
    return { enabled: false, disabledMessage: HOLIDAY_DISABLED_MESSAGE_DEFAULT };
  }
  if (body.enabled === false) {
    return { enabled: false, disabledMessage: normalizeDisabledMessage(body.disabledMessage) };
  }
  const rows = Array.isArray(body.origins) ? body.origins : [];
  const metaRow = rows.find((row) => row.origin_code === META_ORIGIN_CODE);
  if (metaRow && Number(metaRow.enabled) === 0) {
    return {
      enabled: false,
      disabledMessage: normalizeDisabledMessage(metaRow.disabled_message),
    };
  }
  return { enabled: true, disabledMessage: null };
}

export function parsePublicManifestForKillSwitch(body: unknown): WorkerKillSwitchStatus | null {
  if (!isObjectRecord(body)) return null;
  if (typeof body.enabled !== 'boolean') return null;
  if (!body.enabled) {
    const rawMsg = typeof body.disabledMessage === 'string' ? body.disabledMessage : null;
    return { enabled: false, disabledMessage: normalizeDisabledMessage(rawMsg) };
  }
  return { enabled: true, disabledMessage: null };
}

async function readOkJsonResponse(res: Response, label: string): Promise<unknown | null> {
  if (!res.ok) {
    logHolidays(`WARN: ${label} returned HTTP ${res.status}`);
    return null;
  }
  return (await res.json()) as unknown;
}

async function fetchJsonSafely(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  label: string,
): Promise<unknown | null> {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
    });
    return await readOkJsonResponse(res, label);
  } catch (err) {
    logHolidays(`WARN: ${label} failed (${(err as Error).message})`);
    return null;
  }
}

async function tryFetchAdminStateKillSwitch(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<WorkerKillSwitchStatus | null> {
  if (!token) return null;
  const payload = await fetchJsonSafely(
    `${baseUrl}/admin/holidays/state`,
    { Authorization: `Bearer ${token}` },
    fetchImpl,
    'worker kill-switch admin state',
  );
  if (!isObjectRecord(payload)) return null;
  return parseWorkerStateForKillSwitch(payload as WorkerStateResponse);
}

async function tryFetchPublicManifestKillSwitch(
  baseUrl: string,
  fetchImpl: typeof fetch,
): Promise<WorkerKillSwitchStatus | null> {
  const payload = await fetchJsonSafely(
    `${baseUrl}/holidays/manifest`,
    { Accept: 'application/json' },
    fetchImpl,
    'worker kill-switch public manifest',
  );
  return parsePublicManifestForKillSwitch(payload);
}

function resolveFallbackKillSwitch(
  fallback?: Partial<WorkerKillSwitchStatus> | null,
): WorkerKillSwitchStatus {
  if (fallback && fallback.enabled === false) {
    return {
      enabled: false,
      disabledMessage: normalizeDisabledMessage(fallback.disabledMessage),
    };
  }
  return { enabled: true, disabledMessage: null };
}

export async function fetchWorkerKillSwitchStatus(
  opts: Pick<HolidaysJobOptions, 'baseUrl' | 'token' | 'dryRun' | 'fetchImpl'>,
  fallback?: Partial<WorkerKillSwitchStatus> | null,
  cachedAdminState?: WorkerStateResponse | null,
): Promise<WorkerKillSwitchStatus> {
  if (cachedAdminState) {
    return parseWorkerStateForKillSwitch(cachedAdminState);
  }
  const baseUrl = opts.baseUrl.trim().replace(/\/+$/, '');
  if (opts.dryRun || !baseUrl) {
    return resolveFallbackKillSwitch(fallback);
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const fromAdmin = await tryFetchAdminStateKillSwitch(baseUrl, opts.token.trim(), fetchImpl);
  if (fromAdmin) return fromAdmin;
  const fromPublic = await tryFetchPublicManifestKillSwitch(baseUrl, fetchImpl);
  if (fromPublic) return fromPublic;
  return resolveFallbackKillSwitch(fallback);
}
