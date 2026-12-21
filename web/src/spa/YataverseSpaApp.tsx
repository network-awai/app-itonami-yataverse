import { useCallback, useEffect, useMemo, useState } from 'react';
import { OsdkThemeProvider } from '@osdk/react-components/experimental/theme';
import { ViewerApp } from '../viewer/ViewerApp.js';
import { PositionMapViewerApp } from '../position-map/PositionMapViewer.js';
import { YataverseWorkbenchApp } from '../components/YataverseWorkbenchApp.js';
import { DriveView } from './DriveView.js';
import { detectPlatformAdapter, type YataversePlatformAdapter } from './platform-adapter.mjs';
import { SPA_ROUTES, parseSpaRoute, routeForTab, type YataverseSpaRouteId } from './router.mjs';

export interface YataverseSpaAppProps {
  readonly adapter?: YataversePlatformAdapter;
}

function currentUrl(): string {
  if (typeof window === 'undefined') return '/ontology/viewer';
  return window.location.pathname + window.location.search + window.location.hash;
}

export function YataverseSpaApp(props: YataverseSpaAppProps) {
  const adapter = useMemo(() => props.adapter ?? detectPlatformAdapter(), [props.adapter]);
  const [routeId, setRouteId] = useState<YataverseSpaRouteId>(() => parseSpaRoute(currentUrl(), adapter.routingMode, adapter.kind !== 'web').id);
  const navigate = useCallback((id: YataverseSpaRouteId) => {
    setRouteId(id);
    if (typeof window !== 'undefined') {
      const target = routeForTab(id);
      if (adapter.routingMode === 'hash') {
        if (window.location.hash !== '#' + target) window.history.pushState(null, '', '#' + target);
      } else if (window.location.pathname !== target) {
        window.history.pushState(null, '', target);
      }
    }
  }, [adapter.routingMode]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPop = () => setRouteId(parseSpaRoute(currentUrl(), adapter.routingMode, adapter.kind !== 'web').id);
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
  }, [adapter.routingMode, adapter.kind]);
  return (
    <OsdkThemeProvider theme="dark">
      <div className="yv-spa-shell" data-platform={adapter.kind}>
        <header className="yv-spa-nav" aria-label="Unified navigation">
          <span className="yv-spa-brand">Yataverse</span>
          <nav className="yv-spa-tabs" aria-label="Primary">
            {SPA_ROUTES.map((route) => (
              <button key={route.id} type="button" aria-current={routeId === route.id ? 'page' : undefined} className={routeId === route.id ? 'yv-spa-tab yv-spa-tab-active' : 'yv-spa-tab'} onClick={() => navigate(route.id)}>{route.label}</button>
            ))}
          </nav>
          <span className="yv-spa-badge">{adapter.label}</span>
          <span className="yv-spa-links">
            <a href="/">Static home</a>
            <span aria-hidden="true"> · </span>
            <a href="/ontology/graph">Graph JSON</a>
            <span aria-hidden="true"> · </span>
            <a href="/wiki">Object Wiki</a>
          </span>
        </header>
        <div className="yv-spa-body">
          {routeId === 'observatory' ? <ViewerApp /> : null}
          {routeId === 'position-map' ? <PositionMapViewerApp /> : null}
          {routeId === 'workbench' ? <YataverseWorkbenchApp runtimeMode="remote-yataverse" /> : null}
          {routeId === 'drive' ? <DriveView adapter={adapter} /> : null}
        </div>
      </div>
    </OsdkThemeProvider>
  );
}
