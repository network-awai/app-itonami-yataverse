import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KinyuHojinMapApp } from './KinyuHojinMapApp.js';
import './styles.css';

const rootEl = document.getElementById('yataverse-kinyu-hojin-map-root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <KinyuHojinMapApp />
    </StrictMode>,
  );
}
