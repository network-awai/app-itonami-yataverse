// AWAI-4649 + AWAI-4700: Unified SPA shell with single 42px Sumi & Washi top bar,
// synchronized Paper / Night Ink toggle, and portal target for route-specific controls.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { OsdkThemeProvider } from '@osdk/react-components/experimental/theme';
import { EarthMapView } from '../earth-map/EarthMapView.js';
import { ViewerApp } from '../viewer/ViewerApp.js';
import { PositionMapViewerApp } from '../position-map/PositionMapViewer.js';
import { YataverseWorkbenchApp } from '../components/YataverseWorkbenchApp.js';
import { DriveView } from './DriveView.js';
import { detectPlatformAdapter, type YataversePlatformAdapter } from './platform-adapter.mjs';
import { SPA_ROUTES, parseSpaRoute, routeForTab, type YataverseSpaRouteId } from './router.mjs';
import { SpaShellContext } from './shell-context.js';
import { readStoredTheme, writeStoredTheme, type YataverseTheme } from '../atg/theme.mjs';

export interface YataverseSpaAppProps {
  readonly adapter?: YataversePlatformAdapter;
}

function currentUrl(): string {
  if (typeof window === 'undefined') return '/ontology/map';
  return window.location.pathname + window.location.search + window.location.hash;
}

export function YataverseSpaApp(props: YataverseSpaAppProps) {
  const adapter = useMemo(() => props.adapter ?? detectPlatformAdapter(), [props.adapter]);
  const [routeId, setRouteId] = useState<YataverseSpaRouteId>(() => parseSpaRoute(currentUrl(), adapter.routingMode, adapter.kind !== 'web').id);
  const [theme, setTheme] = useState<YataverseTheme>(() => readStoredTheme());
  const [headerRightTarget, setHeaderRightTarget] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    writeStoredTheme(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'paper' ? 'night' : 'paper'));
  }, []);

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

  const shellContextValue = useMemo(
    () => ({ inSpaShell: true, theme, toggleTheme, headerRightTarget }),
    [theme, toggleTheme, headerRightTarget],
  );

  return (
    <SpaShellContext.Provider value={shellContextValue}>
      <OsdkThemeProvider theme={theme === 'night' ? 'dark' : 'light'}>
        <div className="yv-spa-shell" data-platform={adapter.kind} data-theme={theme}>
          <header className="yv-spa-nav" aria-label="Unified navigation">
            <div className="yv-spa-nav-left">
              <a className="yv-spa-brand" href="/">Yataverse</a>
              <nav className="yv-spa-tabs" aria-label="Primary">
                {SPA_ROUTES.filter((r) => r.id === 'earth-map' || r.id === 'observatory' || r.id === 'position-map').map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    aria-current={routeId === route.id ? 'page' : undefined}
                    className={routeId === route.id ? 'yv-spa-tab yv-spa-tab-active' : 'yv-spa-tab'}
                    onClick={() => navigate(route.id)}
                  >
                    {route.label}
                  </button>
                ))}
                <a className="yv-spa-tab" href="/wiki">Wiki</a>
                <a className="yv-spa-tab" href="/ontology/kinyu-hojin-map">World Map</a>
                {SPA_ROUTES.filter((r) => r.id === 'workbench' || r.id === 'drive').map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    aria-current={routeId === route.id ? 'page' : undefined}
                    className={routeId === route.id ? 'yv-spa-tab yv-spa-tab-active' : 'yv-spa-tab'}
                    onClick={() => navigate(route.id)}
                  >
                    {route.label === 'Drive & Private' ? 'Drive' : route.label}
                  </button>
                ))}
              </nav>
            </div>
            <div className="yv-spa-nav-right">
              <div className="yv-spa-right-slot" ref={setHeaderRightTarget} />
              {adapter.kind !== 'web' ? <span className="yv-spa-badge">{adapter.label}</span> : null}
              <button
                type="button"
                className="yv-spa-theme-btn"
                data-testid="theme-toggle"
                aria-label="Toggle Paper and Night Ink theme"
                aria-pressed={theme === 'night'}
                onClick={toggleTheme}
              >
                {theme === 'paper' ? 'Paper' : 'Night'}
              </button>
            </div>
          </header>
          <div className="yv-spa-body">
            {routeId === 'earth-map' ? <EarthMapView adapter={adapter} onNavigateSpa={navigate} /> : null}
            {routeId === 'observatory' ? <ViewerApp /> : null}
            {routeId === 'position-map' ? <PositionMapViewerApp /> : null}
            {routeId === 'workbench' ? <YataverseWorkbenchApp runtimeMode="remote-yataverse" /> : null}
            {routeId === 'drive' ? <DriveView adapter={adapter} /> : null}
          </div>
        </div>
      </OsdkThemeProvider>
    </SpaShellContext.Provider>
  );
}
