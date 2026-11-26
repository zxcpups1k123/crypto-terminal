import { useCallback, useEffect, useRef } from 'react';
import { useLocalStorage } from './useLocalStorage';
import type { Candle, DemoAccount, DemoCloseReason, DemoEvent, DemoPosition, DemoTrade, Side } from '../types';

/** Демо-счёт: виртуальные деньги, реальные цены Binance. Всё хранится в этом браузере.
 *  Упрощения: исполнение по текущей цене без проскальзывания, комиссия 0,1% за вход и выход,
 *  ликвидация — когда убыток достигает внесённой маржи. */

export const DEMO_FEE = 0.001;
export const DEMO_DEFAULT_BALANCE = 10_000;
const STORAGE_KEY = 'cst.demo.v1';

const newAccount = (start = DEMO_DEFAULT_BALANCE): DemoAccount => ({
  version: 1,
  startBalance: start,
  balance: start,
  positions: [],
  history: [],
  lastSeen: Date.now(),
  createdAt: Date.now(),
});

export const dir = (side: Side) => (side === 'LONG' ? 1 : -1);

/** Цена ликвидации: убыток равен марже. При плече 1× LONG не ликвидируется. */
export function liquidationPrice(p: Pick<DemoPosition, 'side' | 'entry' | 'leverage'>): number | null {
  if (p.side === 'LONG') return p.leverage > 1 ? p.entry * (1 - 1 / p.leverage) : null;
  return p.entry * (1 + 1 / p.leverage);
}

export function unrealizedPnl(p: DemoPosition, price: number): number {
  return Math.max((price - p.entry) * p.qty * dir(p.side), -p.margin);
}

export function closeInAccount(acc: DemoAccount, id: string, exit: number, reason: DemoCloseReason): [DemoAccount, DemoTrade | null] {
  const p = acc.positions.find((x) => x.id === id);
  if (!p) return [acc, null];
  const gross = reason === 'liquidation' ? -p.margin : unrealizedPnl(p, exit);
  const feeClose = exit * p.qty * DEMO_FEE;
  const trade: DemoTrade = { ...p, exit, feeClose, pnl: gross - p.feeOpen - feeClose, reason, closedAt: Date.now() };
  return [
    {
      ...acc,
      balance: acc.balance + p.margin + gross - feeClose,
      positions: acc.positions.filter((x) => x.id !== id),
      history: [trade, ...acc.history].slice(0, 500),
    },
    trade,
  ];
}

/** Какой уровень сработал при цене low..high (за свечу) или при одной цене (low = high). Сначала — неблагоприятный. */
export function triggered(p: DemoPosition, low: number, high: number): { level: number; reason: DemoCloseReason } | null {
  const liq = liquidationPrice(p);
  if (p.side === 'LONG') {
    const adverse: { level: number; reason: DemoCloseReason }[] = [];
    if (p.stopLoss !== null && low <= p.stopLoss) adverse.push({ level: p.stopLoss, reason: 'sl' });
    if (liq !== null && low <= liq) adverse.push({ level: liq, reason: 'liquidation' });
    if (adverse.length) return adverse.sort((a, b) => b.level - a.level)[0]; // ближайший к входу срабатывает первым
    if (p.takeProfit !== null && high >= p.takeProfit) return { level: p.takeProfit, reason: 'tp' };
  } else {
    const adverse: { level: number; reason: DemoCloseReason }[] = [];
    if (p.stopLoss !== null && high >= p.stopLoss) adverse.push({ level: p.stopLoss, reason: 'sl' });
    if (liq !== null && high >= liq) adverse.push({ level: liq, reason: 'liquidation' });
    if (adverse.length) return adverse.sort((a, b) => a.level - b.level)[0];
    if (p.takeProfit !== null && low <= p.takeProfit) return { level: p.takeProfit, reason: 'tp' };
  }
  return null;
}

export interface OpenParams {
  symbol: string;
  side: Side;
  price: number;
  margin: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  fromSignal: boolean;
}

export function useDemoAccount() {
  const [account, setAccount] = useLocalStorage<DemoAccount>(STORAGE_KEY, newAccount());
  const ref = useRef(account);
  ref.current = account;
  const initialLastSeen = useRef(account.lastSeen); // когда сайт был открыт в прошлый раз

  const open = useCallback((o: OpenParams): string | null => {
    if (!(o.price > 0)) return 'Нет актуальной цены — дождитесь подключения к потоку.';
    if (!(o.margin > 0)) return 'Укажите сумму больше нуля.';
    if (!(o.leverage >= 1 && o.leverage <= 20)) return 'Плечо от 1× до 20×.';
    const notional = o.margin * o.leverage;
    const fee = notional * DEMO_FEE;
    if (o.margin + fee > ref.current.balance + 1e-9) return 'Недостаточно свободных средств с учётом комиссии.';
    const d = dir(o.side);
    if (o.stopLoss !== null && (o.stopLoss - o.price) * d >= 0) return `Стоп-лосс для ${o.side} должен быть ${o.side === 'LONG' ? 'ниже' : 'выше'} цены.`;
    if (o.takeProfit !== null && (o.takeProfit - o.price) * d <= 0) return `Тейк-профит для ${o.side} должен быть ${o.side === 'LONG' ? 'выше' : 'ниже'} цены.`;
    const pos: DemoPosition = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      symbol: o.symbol, side: o.side, entry: o.price, qty: notional / o.price, margin: o.margin,
      leverage: o.leverage, stopLoss: o.stopLoss, takeProfit: o.takeProfit, feeOpen: fee,
      openedAt: Date.now(), fromSignal: o.fromSignal,
    };
    setAccount((a) => ({ ...a, balance: a.balance - o.margin - fee, positions: [pos, ...a.positions] }));
    return null;
  }, [setAccount]);

  const close = useCallback((id: string, price: number): DemoTrade | null => {
    if (!(price > 0)) return null;
    const [next, trade] = closeInAccount(ref.current, id, price, 'manual');
    if (trade) { ref.current = next; setAccount(next); }
    return trade;
  }, [setAccount]);

  const updateLevels = useCallback((id: string, stopLoss: number | null, takeProfit: number | null) => {
    setAccount((a) => ({ ...a, positions: a.positions.map((p) => (p.id === id ? { ...p, stopLoss, takeProfit } : p)) }));
  }, [setAccount]);

  const reset = useCallback((start: number) => {
    const acc = newAccount(start > 0 ? start : DEMO_DEFAULT_BALANCE);
    ref.current = acc;
    setAccount(acc);
  }, [setAccount]);

  /** Проверка стопов/целей по живым ценам. Возвращает закрытые сделки (для уведомлений). */
  const lastSeenWrite = useRef(0);
  const checkPrices = useCallback((prices: Record<string, number>): DemoEvent[] => {
    let acc = ref.current;
    const events: DemoEvent[] = [];
    for (const p of acc.positions) {
      const price = prices[p.symbol];
      if (!(price > 0)) continue;
      const hit = triggered(p, price, price);
      if (hit) {
        const [next, trade] = closeInAccount(acc, p.id, hit.level, hit.reason);
        acc = next;
        if (trade) events.push({ trade, offline: false });
      }
    }
    const now = Date.now();
    if (events.length || now - lastSeenWrite.current > 30_000) {
      lastSeenWrite.current = now;
      acc = { ...acc, lastSeen: now };
      ref.current = acc;
      setAccount(acc);
    }
    return events;
  }, [setAccount]);

  /** Пока сайт был закрыт, цена могла задеть стоп или цель. Проверяем по минутным свечам. */
  const reconcileOffline = useCallback(async (loadCandles: (symbol: string) => Promise<Candle[]>): Promise<DemoEvent[]> => {
    const start = ref.current;
    const lastSeen = initialLastSeen.current;
    if (!start.positions.length || Date.now() - lastSeen < 90_000) return [];
    const events: DemoEvent[] = [];
    const symbols = [...new Set(start.positions.map((p) => p.symbol))];
    const candlesBySymbol: Record<string, Candle[]> = {};
    await Promise.all(symbols.map(async (s) => {
      try { candlesBySymbol[s] = await loadCandles(s); } catch { candlesBySymbol[s] = []; }
    }));
    let acc = ref.current;
    for (const p of start.positions) {
      const from = Math.max(p.openedAt, lastSeen) - 60_000;
      for (const c of candlesBySymbol[p.symbol] ?? []) {
        if (c.time * 1000 < from) continue;
        const hit = triggered(p, c.low, c.high);
        if (hit) {
          const [next, trade] = closeInAccount(acc, p.id, hit.level, hit.reason);
          acc = next;
          if (trade) events.push({ trade: { ...trade, closedAt: Math.max(c.time * 1000, p.openedAt) }, offline: true });
          break;
        }
      }
    }
    // время закрытия у офлайн-сделок — время свечи
    if (events.length) {
      const map = new Map(events.map((e) => [e.trade.id, e.trade.closedAt]));
      acc = { ...acc, history: acc.history.map((t) => (map.has(t.id) ? { ...t, closedAt: map.get(t.id)! } : t)) };
    }
    acc = { ...acc, lastSeen: Date.now() };
    ref.current = acc;
    setAccount(acc);
    return events;
  }, [setAccount]);

  // защита от повреждённых данных в хранилище
  useEffect(() => {
    if (account.version !== 1 || !Array.isArray(account.positions) || !Array.isArray(account.history) || !Number.isFinite(account.balance)) {
      reset(DEMO_DEFAULT_BALANCE);
    }
  }, [account, reset]);

  return { account, open, close, updateLevels, reset, checkPrices, reconcileOffline };
}

export function demoStats(acc: DemoAccount, prices: Record<string, number>) {
  const unrealized = acc.positions.reduce((s, p) => s + (prices[p.symbol] ? unrealizedPnl(p, prices[p.symbol]) : 0), 0);
  const inPositions = acc.positions.reduce((s, p) => s + p.margin, 0);
  const equity = acc.balance + inPositions + unrealized;
  const closed = acc.history;
  const wins = closed.filter((t) => t.pnl > 0);
  const losses = closed.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = -losses.reduce((s, t) => s + t.pnl, 0);
  return {
    equity,
    unrealized,
    inPositions,
    realized: closed.reduce((s, t) => s + t.pnl, 0),
    totalPct: ((equity - acc.startBalance) / acc.startBalance) * 100,
    trades: closed.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
  };
}
