import type { GeneratedPage, LiveSiteData } from '../../domain/types';
import { renderOriginConnectionsPage } from './connectionsPage';
import { buildLotySnapshot } from './data';
import { renderLotyHubPage, renderOriginHubPage } from './hubPages';
import { renderLotyMarkdown } from './markdown';

export function generateLotyPages(data: LiveSiteData): GeneratedPage[] {
  const snapshot = buildLotySnapshot(data);
  const hub = renderLotyHubPage(snapshot);
  const originPages = snapshot.originsCanonical.map((origin) => renderOriginHubPage(origin, snapshot));
  const connectionPages = snapshot.originsCanonical.map((origin) => renderOriginConnectionsPage(origin, snapshot));
  const markdownDoc = renderLotyMarkdown(snapshot);
  return [hub, ...originPages, ...connectionPages, markdownDoc];
}
