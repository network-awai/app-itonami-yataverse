import '../sql-worker/buffer-entry.mjs';
import '../atg/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ViewerApp } from './ViewerApp.js';

const mountNode = document.getElementById('yataverse-viewer-root');
if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <ViewerApp />
    </StrictMode>,
  );
}
