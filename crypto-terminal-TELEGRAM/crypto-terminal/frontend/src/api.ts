import type { Analysis, Health, HistoryItem, Interval, KlinesResponse, ScanResponse, Ticker } from './types';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function getJson<T>(path: string, timeoutMs = 15000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { signal: ctrl.signal });
    if (!res.ok) {
      let msg = `Ошибка сервера (HTTP ${res.status})`;
      try {
        const body = await res.json();
        if (typeof body?.detail === 'string') msg = body.detail;
      } catch {
        /* тело без JSON */
      }
      throw new ApiError(msg, res.status);
    }
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e instanceof DOMException && e.name === 'AbortError') throw new ApiError('Сервер не ответил вовремя', 0);
    throw new ApiError('Нет связи с сервером анализа. Запущен ли backend?', 0);
  } finally {
    clearTimeout(timer);
  }
}

const q = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as [string, string][],
  ).toString();

export const api = {
  health: () => getJson<Health>('/api/health'),
  symbols: () => getJson<{ symbols: string[]; intervals: Interval[] }>('/api/symbols'),
  tickers: () => getJson<Ticker[]>('/api/tickers'),
  klines: (symbol: string, interval: Interval, limit = 500) =>
    getJson<KlinesResponse>(`/api/klines?${q({ symbol, interval, limit })}`),
  analysis: (symbol: string, interval: Interval) => getJson<Analysis>(`/api/analysis?${q({ symbol, interval })}`),
  scan: (interval: Interval) => getJson<ScanResponse>(`/api/scan?${q({ interval })}`, 30000),
  history: (symbol?: string, interval?: Interval, limit = 100) =>
    getJson<HistoryItem[]>(`/api/history?${q({ symbol, interval, limit })}`),
};

export function wsUrl(symbol: string, interval: Interval): string {
  const path = `/ws/market?${q({ symbol, interval })}`;
  if (API_BASE) return API_BASE.replace(/^http/, 'ws') + path;
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${path}`;
}
