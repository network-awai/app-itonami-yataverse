import '@osdk/react-components/styles.css';
import '../styles.css';
import '../atg/styles.css';
import '../earth-map/styles.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { YataverseSpaApp } from './YataverseSpaApp.js';

const mountNode = document.getElementById('yataverse-spa-root')
  ?? document.getElementById('yataverse-viewer-root')
  ?? document.getElementById('yataverse-position-map-root')
  ?? document.getElementById('yataverse-root');
if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <YataverseSpaApp />
    </StrictMode>,
  );
}
