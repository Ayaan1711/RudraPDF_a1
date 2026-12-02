import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';
import './themes.css';
import { applyTheme, loadTheme } from './lib/themes';

// Apply the remembered theme before the first paint, so a light theme does not
// flash the default dark chrome.
applyTheme(loadTheme());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary
      label="RudraPDF"
      fullscreen
      note="The editor hit an unexpected error. Reloading starts a fresh session; anything unsaved in this one is gone."
      actions={
        <button className="btn" onClick={() => window.location.reload()}>
          Reload
        </button>
      }
    >
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

// Production builds ship the service worker that keeps the editor on disk, so
// the installed app opens with no network. The dev server keeps its own module
// graph and is left alone.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Offline support is a bonus: the editor runs either way.
    });
  });
}
