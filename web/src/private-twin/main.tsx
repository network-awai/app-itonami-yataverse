import { createRoot } from 'react-dom/client';
import { PrivateTwinApp } from './PrivateTwinApp.tsx';
import './styles.css';

const rootEl = document.getElementById('yataverse-private-twin-root');
if (rootEl) {
  createRoot(rootEl).render(<PrivateTwinApp />);
}
