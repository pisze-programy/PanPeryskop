import { captureException, captureMessage, isInitialized } from '@sentry/cloudflare';
import { CONFIG } from '../config/index';

const REFERRAL_KINDS = new Set(['banner', 'partner']);

export interface CheckoutReport {
  eventId: string;
  kind: string;
  contentId: string;
  label: string;
  anonId: string;
  trackingEnabled: number;
  extinfo: string[];
  madid?: string;
}

function buildUserData(report: CheckoutReport, ip: string, userAgent: string): Record<string, string> {
  const userData: Record<string, string> = {
    anon_id: report.anonId,
    client_ip_address: ip,
    client_user_agent: userAgent,
  };
  if (report.trackingEnabled === 1 && report.madid) userData.madid = report.madid;
  return userData;
}

export function buildCheckoutEvent(
  report: CheckoutReport,
  ip: string,
  userAgent: string,
  now: number
): Record<string, unknown> {
  const isReferral = REFERRAL_KINDS.has(report.kind);
  return {
    event_name: isReferral ? 'PartnerReferral' : 'InitiateCheckout',
    event_time: Math.floor(now / 1000),
    event_id: report.eventId,
    action_source: 'app',
    user_data: buildUserData(report, ip, userAgent),
    app_data: {
      advertiser_tracking_enabled: report.trackingEnabled,
      application_tracking_enabled: 1,
      extinfo: report.extinfo,
    },
    custom_data: {
      content_type: report.kind,
      content_ids: [report.contentId],
      content_name: report.label,
      content_category: isReferral ? 'referral' : 'booking',
    },
  };
}

function reportMetaMessage(message: string): void {
  console.error(message);
  if (isInitialized()) captureMessage(message, { level: 'error', tags: { area: 'analytics/meta' } });
}

export async function sendCheckout(
  env: Env,
  report: CheckoutReport,
  ip: string,
  userAgent: string
): Promise<void> {
  const dataset = env.META_DATASET_ID;
  const token = env.META_CAPI_TOKEN;
  if (!dataset || !token) {
    reportMetaMessage('meta send skipped: missing META_DATASET_ID or META_CAPI_TOKEN');
    return;
  }
  const { version, timeoutMs } = CONFIG.analytics.meta;
  const url = `https://graph.facebook.com/${version}/${dataset}/events`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ data: [buildCheckoutEvent(report, ip, userAgent, Date.now())] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) reportMetaMessage(`meta send rejected: ${res.status} ${(await res.text()).slice(0, 300)}`);
  } catch (e) {
    console.error(`meta send failed: ${(e as Error).message}`);
    if (isInitialized()) captureException(e, { tags: { area: 'analytics/meta' } });
  }
}
