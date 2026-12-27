import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KeishichoTwinApp } from './KeishichoTwinApp.js';
import './styles.css';

const rootEl = document.getElementById('yataverse-keishicho-root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <KeishichoTwinApp />
    </StrictMode>,
  );
}
