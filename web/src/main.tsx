import '@osdk/react-components/styles.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { YataverseWorkbenchApp, type WorkbenchTab } from './components/YataverseWorkbenchApp.js';
import type { YataverseRuntimeMode } from './osdk/yataverse-ontology-sql.js';

function resolveLaunchConfig() {
  const params = new URLSearchParams(window.location.search);
  const requestedMode = params.get('mode');
  const requestedBaseUrl = params.get('baseUrl') ?? undefined;
  const requestedTab = params.get('tab');
  const validTab: WorkbenchTab | undefined =
    requestedTab === 'daicho' || requestedTab === 'sql' || requestedTab === 'actions' || requestedTab === 'metadata'
      ? requestedTab
      : undefined;

  const runtimeMode: YataverseRuntimeMode =
    requestedMode === 'loopback-explicit' ? 'loopback-explicit' : 'remote-yataverse';

  return {
    runtimeMode,
    baseUrl: runtimeMode === 'loopback-explicit' ? requestedBaseUrl : undefined,
    initialTab: validTab ?? (runtimeMode === 'loopback-explicit' ? 'daicho' : 'sql'),
  };
}

const mountNode = document.getElementById('yataverse-root');
if (mountNode) {
  const launch = resolveLaunchConfig();
  createRoot(mountNode).render(
    <StrictMode>
      <YataverseWorkbenchApp
        baseUrl={launch.baseUrl}
        runtimeMode={launch.runtimeMode}
        initialTab={launch.initialTab}
      />
    </StrictMode>,
  );
}
