import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installNetMonitor } from './netmon';
import { loadFirebaseConfig } from './firebase';
import './styles.css';

// Before Firebase makes any request, so every one is measured.
installNetMonitor();

// Resolve the Firebase web config (build-time, or Firebase Hosting's) before rendering.
void loadFirebaseConfig().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
