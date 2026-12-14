import type { MiddlewareHandler } from 'hono';
import { classifyRequest } from './classify';
import { anonymousClientId, sendGa4Events, type UsageEvent } from './ga4';
import {
  classifyClientSurface,
  extractTrafficHeaders,
  type ClientSurface,
  type HumanClientSurface,
} from './traffic';

export function shouldRecordUsage(status: number, path: string, surface: ClientSurface): boolean {
  if (surface === 'bot') return false;
  if (status >= 400 || status === 304) return false;
  if (path.startsWith('/admin') || path.startsWith('/media')) return false;
  if (path === '/health' || path.startsWith('/client')) return false;
  if (path.startsWith('/r/')) return false;
  return true;
}

export function attachSurfaceParams(event: UsageEvent, surface: HumanClientSurface): UsageEvent {
  return {
    name: event.name,
    params: {
      ...(event.params ?? {}),
      client_surface: surface,
      source: 'server',
    },
  };
}

export function usageObserver(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;
    const query = c.req.query();
    const userAgent = c.req.header('user-agent');
    const trafficHeaders = extractTrafficHeaders(c.req);
    await next();
    const surface = classifyClientSurface(userAgent, trafficHeaders);
    if (surface === 'bot') return;
    if (!shouldRecordUsage(c.res.status, path, surface)) return;
    const event = classifyRequest(method, path, query);
    if (!event) return;
    const enriched = attachSurfaceParams(event, surface);
    const clientId = await anonymousClientId(c.env);
    c.executionCtx.waitUntil(sendGa4Events(c.env, [enriched], clientId));
  };
}
