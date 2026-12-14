import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/tokens.css';
import './styles/global.css';
import './styles/homepage.css';
import './styles/foundation.css';
import './styles/scifi-environments.css';
import './styles/admin-foundation.css';
import { captureAndScrubResetTokenFromUrl } from './lib/resetTokenStore';
import App from './App';

// Capture #token= into memory and scrub URL before React mounts or Turnstile loads
captureAndScrubResetTokenFromUrl();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Fail silently if service worker registration is restricted
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
