/** Минимальная обёртка над Telegram Mini Apps API. Вне Telegram все функции безопасно ничего не делают. */

interface TgWebApp {
  initData: string;
  initDataUnsafe?: { start_param?: string; user?: { first_name?: string } };
  platform: string;
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  disableVerticalSwipes?(): void;
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
  openLink?(url: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export function tg(): TgWebApp | null {
  const w = window.Telegram?.WebApp;
  return w && w.initData !== undefined && w.platform !== 'unknown' ? w : null;
}

/** Подгружает SDK Telegram только для мини-приложения; при отсутствии сети не блокирует запуск дольше 3 с. */
export function loadTelegramSdk(): Promise<void> {
  return new Promise((resolve) => {
    if (window.Telegram?.WebApp) return resolve();
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-web-app.js';
    s.async = true;
    const done = () => resolve();
    s.onload = done;
    s.onerror = done;
    setTimeout(done, 3000);
    document.head.appendChild(s);
  });
}

export function initTelegram(bg = '#070b14') {
  const w = tg();
  if (!w) return;
  try {
    w.ready();
    w.expand();
    w.setHeaderColor?.(bg);
    w.setBackgroundColor?.(bg);
    w.disableVerticalSwipes?.();
  } catch {
    /* старые версии Telegram */
  }
}

export const haptic = {
  tap: () => { try { tg()?.HapticFeedback?.selectionChanged(); } catch { /* нет */ } },
  impact: () => { try { tg()?.HapticFeedback?.impactOccurred('medium'); } catch { /* нет */ } },
  notify: (t: 'error' | 'success' | 'warning') => { try { tg()?.HapticFeedback?.notificationOccurred(t); } catch { /* нет */ } },
};

/** Параметры запуска: ?symbol=BTCUSDT&interval=1h или start_param вида BTCUSDT_1h */
export function startParams(): { symbol?: string; interval?: string } {
  const q = new URLSearchParams(window.location.search);
  const out: { symbol?: string; interval?: string } = {};
  if (q.get('symbol')) out.symbol = q.get('symbol')!.toUpperCase();
  if (q.get('interval')) out.interval = q.get('interval')!;
  const sp = tg()?.initDataUnsafe?.start_param;
  if (sp && /^[A-Z0-9]+_(1m|5m|15m|1h|4h|1d)$/i.test(sp)) {
    const [s, i] = sp.split('_');
    out.symbol = s.toUpperCase();
    out.interval = i;
  }
  return out;
}
