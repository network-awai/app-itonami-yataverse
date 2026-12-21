import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ObjectWikiApp } from './ObjectWikiApp.js';

const mountNode = document.getElementById('yataverse-wiki-root');
if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <ObjectWikiApp />
    </StrictMode>,
  );
}
