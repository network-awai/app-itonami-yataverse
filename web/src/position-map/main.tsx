import './styles.css';
import '../atg/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PositionMapViewerApp } from './PositionMapViewer.js';

const mountNode = document.getElementById('yataverse-position-map-root');
if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <PositionMapViewerApp />
    </StrictMode>,
  );
}
