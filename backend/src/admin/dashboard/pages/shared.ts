import type { Context, Next } from 'hono';
import { page, PageAssets } from '../../ui';
import { requireSession } from '../common';

function dashboardSubPath(path: string): string {
  if (path === '/admin' || path === '/admin/') return '/';
  if (path.startsWith('/admin/')) return path.slice('/admin'.length);
  return path;
}

function isPublicDashboardPath(path: string): boolean {
  const sub = dashboardSubPath(path);
  if (sub === '/login' || sub === '/logout') return true;
  if (sub === '/api' || sub.startsWith('/api/')) return true;
  return sub.startsWith('/static/');
}

// Reject unauthenticated SSR requests before handlers execute full-table D1 queries.
export async function requireDashboardAuth(c: Context<{ Bindings: Env }>, next: Next) {
  if (isPublicDashboardPath(c.req.path)) return next();
  const session = await requireSession(c);
  if (!session) return c.redirect('/admin/login');
  return next();
}

async function renderPage(c: any, title: string, active: string, html: string, assets: PageAssets = {}) {
  const session = await requireSession(c);
  if (!session) return c.redirect('/admin/login');
  return page(title, active, html, assets);
}

export { renderPage };
