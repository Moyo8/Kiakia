import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installNetMonitor } from './netmon';
import './styles.css';

// Before Firebase makes any request, so every one is measured.
installNetMonitor();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
