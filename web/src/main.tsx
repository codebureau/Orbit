import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
// Lets Orbit open with no connection. Left out while developing, where it would hide changes.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(console.warn);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
