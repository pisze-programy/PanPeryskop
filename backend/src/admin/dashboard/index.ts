import { Hono } from 'hono';
import { apiRoutes } from './api';
import { pageRoutes } from './pages';
import { requireDashboardAuth } from './pages/shared';
import { serveStatic } from '../ui/static';

export const dashboardRoutes = new Hono<{ Bindings: Env }>();

dashboardRoutes.get('/static/*', (c) => {
  const path = c.req.path.replace(/^\/(?:admin\/)?static\//, '');
  const res = serveStatic(path);
  return res ?? c.notFound();
});

dashboardRoutes.route('/api', apiRoutes);
dashboardRoutes.use('*', requireDashboardAuth);
dashboardRoutes.route('/', pageRoutes);
