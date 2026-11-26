import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { loadTelegramSdk } from './telegram';
import './index.css';

// /tg — мини-приложение Telegram, /app — то же мобильное приложение в обычном браузере
const isMobileApp = /^\/(tg|app)(\/|$)/.test(window.location.pathname);
const MobileApp = lazy(() => import('./MobileApp'));

async function boot() {
  if (window.location.pathname.startsWith('/tg')) await loadTelegramSdk();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        {isMobileApp ? (
          <Suspense fallback={<div className="min-h-screen grid place-items-center text-sm text-muted">Загрузка…</div>}>
            <MobileApp />
          </Suspense>
        ) : (
          <App />
        )}
      </ErrorBoundary>
    </StrictMode>,
  );
}
boot();
